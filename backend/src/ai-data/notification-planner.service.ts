import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';

import { type FoodBagDoc, type RestaurantDoc, type UserDoc, Models as DbModels, userIdFilter } from '../database/schemas.js';
import {
  BAG_AVAILABLE_RULE_VERSION,
  decideBagAvailable,
  type PriorNotification,
} from '../notifications/rules/index.js';
import { addDays, AiModels, RETENTION_DAYS } from './ai-data.constants.js';
import type { NotificationDoc, PreferenceDoc } from './ai-data.schemas.js';
import { categoryTagsOf, tasteFit } from './taste.js';

/** A bag must fit the taste at least this well to be worth a notification (provisional, not approved). */
export const MIN_TASTE_FIT = 0.3;

export interface PlanSummary {
  bagId: string;
  considered: number;
  planned: number;
  suppressed: number;
  /** How many rows were new in this run (a second run writes none). */
  written: number;
  byReason: Record<string, number>;
}

/**
 * Prepares the "new bag available" notifications: who WOULD get one, and why the others would not. It reuses the tested rule engine
 * (`decideBagAvailable`) and adds one rule of its own, "does the bag fit this user's taste". It SENDS NOTHING: there is no device
 * token store and no provider yet, so a row is `planned` with `tokenAssumed: true`, never `provider_accepted`.
 * Only users who opted in (`notif.bagAlerts`) are considered.
 */
@Injectable()
export class NotificationPlannerService {
  constructor(
    @InjectModel(AiModels.Notification) private readonly notifications: Model<NotificationDoc>,
    @InjectModel(AiModels.Preference) private readonly preferences: Model<PreferenceDoc>,
    @InjectModel(DbModels.FoodBag) private readonly bags: Model<FoodBagDoc>,
    @InjectModel(DbModels.Restaurant) private readonly restaurants: Model<RestaurantDoc>,
    @InjectModel(DbModels.User) private readonly users: Model<UserDoc>,
  ) {}

  async planForBag(bagId: string, now = new Date()): Promise<PlanSummary> {
    const summary: PlanSummary = { bagId, considered: 0, planned: 0, suppressed: 0, written: 0, byReason: {} };
    const bag = await this.bags.findById(bagId).lean();
    const restaurant = bag ? await this.restaurants.findById(bag.restaurantId).lean() : null;
    const categoryTags = categoryTagsOf(bag);

    const optedIn = await this.preferences.find({ 'notif.bagAlerts': true }).lean();
    const dayAgo = addDays(now, -1);

    for (const prefs of optedIn) {
      summary.considered += 1;
      const userId = prefs._id;
      const user = await this.users.findOne(userIdFilter(userId)).select('selectedAreaId').lean();
      const history = await this.notifications.find({ userId, decidedAt: { $gte: dayAgo } }).lean();
      const prior: PriorNotification[] = history.map((n) => ({
        kind: n.kind as PriorNotification['kind'],
        // A planned row stands for a notification that would have been sent, so it counts against the daily cap and the cooldowns.
        outcome: n.status === 'suppressed' ? 'suppressed' : 'sent',
        decidedAt: n.decidedAt,
        ...(n.bagId ? { bagId: n.bagId } : {}),
        ...(n.restaurantId ? { restaurantId: n.restaurantId } : {}),
      }));

      const decision = decideBagAvailable({
        now,
        user: { selectedAreaId: user?.selectedAreaId ?? null },
        bag: bag ? { id: bag._id, restaurantId: bag.restaurantId, left: bag.left, pickupWindow: { end: windowEnd(bag.pickupWindow) } } : null,
        restaurant: restaurant ? { id: restaurant._id, areaId: restaurant.areaId ?? null } : null,
        preferences: { bagAlerts: prefs.notif?.bagAlerts === true },
        tokens: [{ status: 'active', lastSeenAt: now }], // assumed: there is no token store yet (see tokenAssumed)
        history: prior,
      });

      let status: 'planned' | 'suppressed' = decision.status === 'SEND' ? 'planned' : 'suppressed';
      let reasonCode: string = decision.reasonCode;
      const reasons: string[] = [...decision.reasons];
      if (status === 'planned') {
        const taste = prefs.taste;
        const fit = taste && bag ? tasteFit(taste, { categoryTags, price: bag.price }) : 0;
        if (fit < MIN_TASTE_FIT) {
          status = 'suppressed';
          reasonCode = taste ? 'taste_mismatch' : 'no_taste_yet';
          reasons.push(reasonCode);
        }
      }

      const businessDate = decision.metadata.businessDate ?? now.toISOString().slice(0, 10);
      const dedupeKey = `bag_available:${bagId}:${userId}:${businessDate}`;
      const write = await this.notifications.updateOne(
        { _id: dedupeKey },
        {
          $setOnInsert: {
            userId,
            kind: 'bag_available',
            dedupeKey,
            status,
            reasonCode,
            reasons,
            ruleVersion: BAG_AVAILABLE_RULE_VERSION,
            bagId,
            restaurantId: bag?.restaurantId ?? null,
            decidedAt: now,
            tokenAssumed: true,
            providerAcceptedAt: null,
            openedAt: null,
            attributedOrderId: null,
            attributedAt: null,
            purgeAt: addDays(now, RETENTION_DAYS),
          },
        },
        { upsert: true },
      );
      summary.written += write.upsertedCount;
      summary[status] += 1;
      summary.byReason[reasonCode] = (summary.byReason[reasonCode] ?? 0) + 1;
    }
    return summary;
  }
}

const windowEnd = (window: unknown): string => {
  const end = (window as { end?: unknown } | null)?.end;
  return typeof end === 'string' ? end : '23:59';
};
