import { ForbiddenException, Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import type { Connection, Model } from 'mongoose';

import {
  type FoodBagDoc,
  type OrderDoc,
  type RestaurantDoc,
  type UserDoc,
  Models as DbModels,
  userIdFilter,
} from '../database/schemas.js';
import { toBusinessIso } from '../domain/index.js';
import { AiModels, TASTE_WINDOW_DAYS } from './ai-data.constants.js';
import type { PreferenceDoc, TasteDoc, UserEventDoc } from './ai-data.schemas.js';
import { requireConsent } from './ai-data.config.js';
import { categoryTagsOf, computeTaste, type TasteBag, type TasteSignal } from './taste.js';

/** A stored taste older than this is recomputed when the feed needs it. */
export const TASTE_MAX_AGE_HOURS = 6;

export interface PreferencesPatch {
  bagAlerts?: boolean;
  pickupReminders?: boolean;
  personalizationConsent?: boolean;
  notificationsConsent?: boolean;
}

/** Version of the consent wording the user agreed to. No wording exists yet: this stays a placeholder until the team decides. */
export const CONSENT_VERSION = 'unreviewed-0';

/** Restaurants the user saved / ordered from, as read from the source data (see `getHistoryFacts`). */
export interface HistoryFacts {
  favoriteRestaurantIds: Set<string>;
  orderedRestaurantIds: Set<string>;
  /** Bag id -> number of distinct paid orders containing it. */
  orderedBagCounts: Map<string, number>;
}

/** Facts about "what I already bought" are all-time, but never read more than this many of the newest paid orders (one indexed query on `{ userId, createdAt }`). */
export const HISTORY_FACTS_MAX_ORDERS = 200;

export const defaultPreferences =(userId: string, now = new Date()): PreferenceDoc => ({
  _id: userId,
  consent: { personalization: null, notifications: null, version: CONSENT_VERSION, at: null },
  // Opt-in for marketing alerts (decision D-N3 is still open), on for reminders about an order the user placed.
  notif: { bagAlerts: false, pickupReminders: true },
  taste: null,
  updatedAt: now,
});

/** One document per user in `user_preferences`: opt-ins and the taste derived by simple rules. Never holds health or allergy data. */
@Injectable()
export class PreferencesService {
  constructor(
    @InjectModel(AiModels.Preference) private readonly preferences: Model<PreferenceDoc>,
    @InjectModel(AiModels.UserEvent) private readonly events: Model<UserEventDoc>,
    @InjectModel(DbModels.Order) private readonly orders: Model<OrderDoc>,
    @InjectModel(DbModels.FoodBag) private readonly bags: Model<FoodBagDoc>,
    @InjectModel(DbModels.Restaurant) private readonly restaurants: Model<RestaurantDoc>,
    @InjectModel(DbModels.User) private readonly users: Model<UserDoc>,
    @InjectConnection() private readonly connection: Connection,
  ) {}

  async get(userId: string): Promise<PreferenceDoc> {
    const doc = await this.preferences.findById(userId).lean();
    return doc ? { ...defaultPreferences(userId, doc.updatedAt), ...doc } : defaultPreferences(userId);
  }

  /** Only the owner's own flags; each one is written exactly as given. */
  async patch(userId: string, patch: PreferencesPatch, now = new Date()): Promise<PreferenceDoc> {
    const current = await this.get(userId);
    const consent = { ...current.consent };
    if (patch.personalizationConsent !== undefined) consent.personalization = patch.personalizationConsent;
    if (patch.notificationsConsent !== undefined) consent.notifications = patch.notificationsConsent;
    if (patch.personalizationConsent !== undefined || patch.notificationsConsent !== undefined) {
      consent.version = CONSENT_VERSION;
      consent.at = now;
    }
    const notif = {
      bagAlerts: patch.bagAlerts ?? current.notif.bagAlerts,
      pickupReminders: patch.pickupReminders ?? current.notif.pickupReminders,
    };
    await this.preferences.updateOne({ _id: userId }, { $set: { consent, notif, updatedAt: now }, $setOnInsert: { taste: current.taste } }, { upsert: true });
    return this.get(userId);
  }

  /** Paid orders (cancelled / expired excluded) of the window, newest first, at most 50: the one reading of order history, for taste AND for the feed's labels. */
  private async paidOrdersSince(userId: string, since: Date): Promise<{ paidAt: Date; items: { foodBagId: string; quantity?: number }[] }[]> {
    const orders = await this.orders.find({ userId, 'statusHistory.paid': { $exists: true }, status: { $nin: ['cancelled', 'expired'] } }).sort({ createdAt: -1 }).limit(50).lean();
    return orders.flatMap((order) => {
      const paidAt = new Date((order.statusHistory as { paid?: string } | undefined)?.paid ?? '');
      if (Number.isNaN(paidAt.getTime()) || paidAt < since) return [];
      return [{ paidAt, items: (order.items ?? []) as { foodBagId: string; quantity?: number }[] }];
    });
  }

  /** Favourites live in `accountstates` (written by the app's account sync). Only the `favorites` list is read: that document also
   * holds the chat history in `extras`, which must never be touched here. Missing collection / document = no favourites. */
  private async favoriteKeys(userId: string): Promise<string[]> {
    const state = await this.connection.collection('accountstates').findOne({ _id: userId as never }, { projection: { favorites: 1 } }).catch(() => null);
    return Array.isArray(state?.favorites) ? (state!.favorites as unknown[]).filter((f): f is string => typeof f === 'string') : [];
  }

  /**
   * What the user ACTUALLY did, read at request time and never stored: the restaurants they saved, and the restaurants / bags of their
   * paid orders (all time, newest HISTORY_FACTS_MAX_ORDERS; cancelled and expired orders do not count). A recommendation may only
   * claim a reason its source data supports (a "top" restaurant of the taste is not necessarily a favourite). Empty when consent is
   * required and not given. The taste keeps its own 30-day window: recency is its job, "bought before" is not.
   */
  async getHistoryFacts(userId: string): Promise<HistoryFacts> {
    const facts: HistoryFacts = { favoriteRestaurantIds: new Set(), orderedRestaurantIds: new Set(), orderedBagCounts: new Map() };
    if (requireConsent() && (await this.get(userId)).consent.personalization !== true) return facts;
    for (const key of await this.favoriteKeys(userId)) if (key.startsWith('restaurant:')) facts.favoriteRestaurantIds.add(key.slice('restaurant:'.length));
    const orders = await this.orders
      .find({ userId, 'statusHistory.paid': { $exists: true }, status: { $nin: ['cancelled', 'expired'] } })
      .sort({ createdAt: -1 })
      .limit(HISTORY_FACTS_MAX_ORDERS)
      .select('restaurantId items.foodBagId')
      .lean();
    for (const order of orders) {
      if (order.restaurantId) facts.orderedRestaurantIds.add(order.restaurantId);
      for (const id of new Set(((order.items ?? []) as { foodBagId: string }[]).map((i) => i.foodBagId))) facts.orderedBagCounts.set(id, (facts.orderedBagCounts.get(id) ?? 0) + 1);
    }
    return facts;
  }

  /** A view / cart event or a newly paid order after the stored taste was computed: the taste must not keep ignoring what the customer just did. Any failure means "no" (the age rule still applies). */
  private async hasSignalsSince(userId: string, since: Date): Promise<boolean> {
    try {
      const [event, order] = await Promise.all([
        this.events.exists({ userId, type: { $in: ['BAG_VIEWED', 'ADDED_TO_CART'] }, receivedAt: { $gt: since } }),
        // Payment times are stored as Vietnam-time ISO strings, so the bound must be in the same format to compare as text.
        this.orders.exists({ userId, 'statusHistory.paid': { $gt: toBusinessIso(since) }, status: { $nin: ['cancelled', 'expired'] } }),
      ]);
      return !!event || !!order;
    } catch {
      return false;
    }
  }

  /**
   * The stored taste when it is recent enough and nothing newer exists, otherwise a fresh computation (which also stores it). `null` when there is nothing to
   * learn from, or when consent is required and not given: the caller then ranks without personal history.
   */
  async getFreshTaste(userId: string, now: Date, maxAgeHours = TASTE_MAX_AGE_HOURS): Promise<TasteDoc | null> {
    const stored = await this.preferences.findById(userId).lean();
    const age = stored?.taste ? now.getTime() - new Date(stored.taste.computedAt).getTime() : Infinity;
    if (stored?.taste && age >= 0 && age < maxAgeHours * 3_600_000 && !(await this.hasSignalsSince(userId, new Date(stored.taste.computedAt)))) return stored.taste;
    try {
      return (await this.refreshTaste(userId, now)).taste;
    } catch (error) {
      if (error instanceof ForbiddenException) return null;
      throw error;
    }
  }

  /** Recomputes the taste from the last TASTE_WINDOW_DAYS of events, paid orders and favourites. Idempotent for the same data and time. */
  async refreshTaste(userId: string, now = new Date()): Promise<PreferenceDoc> {
    const current = await this.get(userId);
    if (requireConsent() && current.consent.personalization !== true) throw new ForbiddenException({ code: 'consent_required', message: 'Personalization consent is required' });

    const since = new Date(now.getTime() - TASTE_WINDOW_DAYS * 86_400_000);
    const signals: TasteSignal[] = [];

    const events = await this.events.find({ userId, type: { $in: ['BAG_VIEWED', 'ADDED_TO_CART'] }, occurredAt: { $gte: since } }).select('type bagId occurredAt props').lean();
    for (const e of events) signals.push({ kind: e.type === 'ADDED_TO_CART' ? 'cart' : 'view', bagId: e.bagId ?? undefined, at: e.occurredAt, quantity: e.props?.quantity });

    for (const order of await this.paidOrdersSince(userId, since)) {
      for (const item of order.items) signals.push({ kind: 'order', bagId: item.foodBagId, quantity: item.quantity, at: order.paidAt });
    }

    for (const key of await this.favoriteKeys(userId)) {
      if (key.startsWith('food-bag:')) signals.push({ kind: 'favoriteBag', bagId: key.slice('food-bag:'.length), at: now });
      else if (key.startsWith('restaurant:')) signals.push({ kind: 'favoriteRestaurant', restaurantId: key.slice('restaurant:'.length), at: now });
    }

    const bagIds = [...new Set(signals.map((s) => s.bagId).filter((id): id is string => !!id))];
    const bagDocs = bagIds.length ? await this.bags.find({ _id: { $in: bagIds } }).lean() : [];
    const bags = new Map<string, TasteBag>(
      bagDocs.map((b) => [b._id, { id: b._id, restaurantId: b.restaurantId, price: b.price, categoryTags: categoryTagsOf(b) }]),
    );
    const restaurantIds = [...new Set([...bagDocs.map((b) => b.restaurantId), ...signals.map((s) => s.restaurantId).filter((id): id is string => !!id)])];
    const restaurantDocs = restaurantIds.length ? await this.restaurants.find({ _id: { $in: restaurantIds } }).select('areaId').lean() : [];
    const restaurantAreas = new Map(restaurantDocs.map((r) => [r._id, r.areaId ?? null]));
    const user = await this.users.findOne(userIdFilter(userId)).select('selectedAreaId').lean();

    const taste = computeTaste({ signals, bags, restaurantAreas, selectedAreaId: user?.selectedAreaId ?? null, now });
    await this.preferences.updateOne({ _id: userId }, { $set: { taste, updatedAt: now }, $setOnInsert: { consent: current.consent, notif: current.notif } }, { upsert: true });
    return this.get(userId);
  }
}
