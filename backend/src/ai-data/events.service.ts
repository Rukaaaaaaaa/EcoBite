import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';

import { type FoodBagDoc, type RestaurantDoc, Models as DbModels } from '../database/schemas.js';
import { requireConsent } from './ai-data.config.js';
import { addDays, AiModels, ATTRIBUTION_WINDOW_HOURS, MAX_BATCH, RETENTION_DAYS } from './ai-data.constants.js';
import type { ImpressionDoc, NotificationDoc, PreferenceDoc, UserEventDoc } from './ai-data.schemas.js';
import { AttributionService } from './attribution.service.js';
import { type RejectReason, type ValidEvent, validateEvent } from './event-validation.js';

export interface IngestResult {
  accepted: number;
  duplicates: number;
  rejected: { eventId?: string; reason: RejectReason }[];
}

/**
 * Stores the interactions only the app can know (bag / restaurant viewed, added to cart, notification opened). The user id comes from
 * the JWT, never from the body. Each event is checked on its own (one bad event does not lose the batch), against the real catalog.
 * `_id` = `<userId>:<eventId>`, so a retried request cannot create a second row.
 */
@Injectable()
export class EventsService {
  private readonly logger = new Logger(EventsService.name);

  constructor(
    @InjectModel(AiModels.UserEvent) private readonly events: Model<UserEventDoc>,
    @InjectModel(AiModels.Impression) private readonly impressions: Model<ImpressionDoc>,
    @InjectModel(AiModels.Notification) private readonly notifications: Model<NotificationDoc>,
    @InjectModel(AiModels.Preference) private readonly preferences: Model<PreferenceDoc>,
    @InjectModel(DbModels.FoodBag) private readonly bags: Model<FoodBagDoc>,
    @InjectModel(DbModels.Restaurant) private readonly restaurants: Model<RestaurantDoc>,
    private readonly attribution: AttributionService,
  ) {}

  async ingest(userId: string, raw: unknown[], now = new Date()): Promise<IngestResult> {
    const result: IngestResult = { accepted: 0, duplicates: 0, rejected: [] };
    if (raw.length > MAX_BATCH) {
      // The DTO already limits this; kept so the service is safe when called from elsewhere.
      raw = raw.slice(0, MAX_BATCH);
    }

    // 1. shape, allow-list, time window (pure), and duplicates inside the batch
    const seen = new Set<string>();
    let valid: ValidEvent[] = [];
    for (const item of raw) {
      const checked = validateEvent(item, now);
      if (!checked.ok) {
        result.rejected.push({ ...(checked.eventId ? { eventId: checked.eventId } : {}), reason: checked.reason });
      } else if (seen.has(checked.event.eventId)) {
        result.duplicates += 1;
      } else {
        seen.add(checked.event.eventId);
        valid.push(checked.event);
      }
    }
    if (valid.length === 0) return result;

    // 2. consent, when the team turns the rule on
    if (requireConsent()) {
      const prefs = await this.preferences.findById(userId).select('consent').lean();
      if (prefs?.consent?.personalization !== true) {
        for (const e of valid) result.rejected.push({ eventId: e.eventId, reason: 'consent_required' });
        return result;
      }
    }

    // 3. the ids must exist (and belong together): an event about an unknown bag is not stored
    valid = await this.checkReferences(userId, valid, result);
    if (valid.length === 0) return result;

    // 4. idempotent insert
    const write = await this.events.bulkWrite(
      valid.map((e) => ({
        updateOne: {
          filter: { _id: `${userId}:${e.eventId}` },
          update: {
            $setOnInsert: {
              userId,
              eventId: e.eventId,
              type: e.type,
              occurredAt: e.occurredAt,
              receivedAt: now,
              surface: e.surface,
              bagId: e.bagId,
              restaurantId: e.restaurantId,
              ref: e.ref,
              props: e.props,
              purgeAt: addDays(now, RETENTION_DAYS),
            },
          },
          upsert: true,
        },
      })),
      { ordered: false },
    );
    result.accepted += write.upsertedCount;
    result.duplicates += valid.length - write.upsertedCount;

    // 5. outcomes of what was shown, then orders. Both only fill empty fields (idempotent) and never fail the request.
    try {
      for (const event of valid) await this.recordOutcome(userId, event);
      await this.attribution.sweepUser(userId);
    } catch (error) {
      this.logger.warn(`Outcome linking skipped: ${error instanceof Error ? error.name : 'error'}`);
    }
    return result;
  }

  private async checkReferences(userId: string, events: ValidEvent[], result: IngestResult): Promise<ValidEvent[]> {
    const bagIds = [...new Set(events.map((e) => e.bagId).filter((id): id is string => !!id))];
    const restaurantIds = [...new Set(events.map((e) => e.restaurantId).filter((id): id is string => !!id))];
    const notificationIds = [...new Set(events.map((e) => e.ref.notificationId).filter((id): id is string => !!id))];
    const impressionIds = [...new Set(events.map((e) => e.ref.impressionId).filter((id): id is string => !!id))];

    const [bags, restaurants, notifications, impressions] = await Promise.all([
      bagIds.length ? this.bags.find({ _id: { $in: bagIds } }).select('restaurantId').lean() : [],
      restaurantIds.length ? this.restaurants.find({ _id: { $in: restaurantIds } }).select('_id').lean() : [],
      notificationIds.length ? this.notifications.find({ _id: { $in: notificationIds }, userId }).select('_id').lean() : [],
      impressionIds.length ? this.impressions.find({ _id: { $in: impressionIds }, userId }).select('_id').lean() : [],
    ]);
    const bagRestaurant = new Map(bags.map((b) => [b._id, b.restaurantId]));
    const restaurantSet = new Set(restaurants.map((r) => r._id));
    const notificationSet = new Set(notifications.map((n) => n._id));
    const impressionSet = new Set(impressions.map((i) => i._id));

    const ok: ValidEvent[] = [];
    for (const e of events) {
      const reject = (reason: RejectReason) => result.rejected.push({ eventId: e.eventId, reason });
      if (e.bagId && !bagRestaurant.has(e.bagId)) reject('unknown_bag');
      else if (e.restaurantId && !restaurantSet.has(e.restaurantId)) reject('unknown_restaurant');
      else if (e.bagId && e.restaurantId && bagRestaurant.get(e.bagId) !== e.restaurantId) reject('bag_restaurant_mismatch');
      else if (e.ref.notificationId && !notificationSet.has(e.ref.notificationId)) reject('unknown_notification');
      else if (e.ref.impressionId && !impressionSet.has(e.ref.impressionId)) reject('unknown_impression');
      else ok.push({ ...e, restaurantId: e.restaurantId ?? (e.bagId ? (bagRestaurant.get(e.bagId) ?? null) : null) });
    }
    return ok;
  }

  /** Marks the matching impression (explicit ref, else the user's latest impression of that bag in the window) and the opened notification. */
  private async recordOutcome(userId: string, event: ValidEvent): Promise<void> {
    if (event.type === 'NOTIFICATION_OPENED' && event.ref.notificationId) {
      await this.notifications.updateOne({ _id: event.ref.notificationId, userId, openedAt: null }, { $set: { openedAt: event.occurredAt } });
      await this.notifications.updateOne({ _id: event.ref.notificationId, userId, status: 'provider_accepted' }, { $set: { status: 'opened' } });
      return;
    }
    if ((event.type !== 'BAG_VIEWED' && event.type !== 'ADDED_TO_CART') || !event.bagId) return;

    let id = event.ref.impressionId ?? null;
    if (!id) {
      const from = new Date(event.occurredAt.getTime() - ATTRIBUTION_WINDOW_HOURS * 3_600_000);
      const latest = await this.impressions.findOne({ userId, bagId: event.bagId, shownAt: { $gte: from, $lte: event.occurredAt } }).sort({ shownAt: -1 }).select('_id').lean();
      id = latest?._id ?? null;
    }
    if (!id) return;
    await this.impressions.updateOne({ _id: id, userId, clickedAt: null }, { $set: { clickedAt: event.occurredAt } });
    if (event.type === 'ADDED_TO_CART') await this.impressions.updateOne({ _id: id, userId, addedToCartAt: null }, { $set: { addedToCartAt: event.occurredAt } });
  }
}
