import { Schema } from 'mongoose';

import { AI_DATA_COLLECTIONS } from './ai-data.collections.js';
import { COLLECTIONS } from './ai-data.constants.js';

/**
 * Plain documents of the AI collections. They live in the team's shared database, so the models never build indexes or create
 * collections by themselves (`autoIndex` / `autoCreate` off): `scripts/ai-data-setup.mjs` does that on purpose. Every write is
 * keyed by `_id`, so deduplication works with or without the secondary indexes.
 */
const options = (collection: string) => ({ versionKey: false, minimize: false, autoIndex: false, autoCreate: false, collection }) as const;
const mixed = { type: Schema.Types.Mixed };

const withIndexes = <T>(schema: Schema<T>, collection: string): Schema<T> => {
  const spec = AI_DATA_COLLECTIONS.find((c) => c.name === collection)!;
  for (const { key, name, ...rest } of spec.indexes) schema.index(key, { name, ...rest });
  return schema;
};

// ---------------------------------------------------------------- user_events

/** `_id` = `<userId>:<eventId>`: the client's id is unique per user, so a retry can never create a second row. */
export interface UserEventDoc {
  _id: string;
  userId: string;
  eventId: string;
  type: string;
  /** From the client clock (validated against the server clock). */
  occurredAt: Date;
  receivedAt: Date;
  surface: string | null;
  bagId: string | null;
  restaurantId: string | null;
  ref: { notificationId?: string; impressionId?: string };
  /** Allow-listed small fields only (e.g. `quantity`). Never text. */
  props: Record<string, number>;
  purgeAt: Date;
}
export const UserEventSchema = withIndexes(
  new Schema<UserEventDoc>(
    {
      _id: String,
      userId: { type: String, required: true },
      eventId: { type: String, required: true },
      type: { type: String, required: true },
      occurredAt: { type: Date, required: true },
      receivedAt: { type: Date, required: true },
      surface: { type: String, default: null },
      bagId: { type: String, default: null },
      restaurantId: { type: String, default: null },
      ref: { ...mixed, default: {} },
      props: { ...mixed, default: {} },
      purgeAt: { type: Date, required: true },
    },
    options(COLLECTIONS.events),
  ),
  COLLECTIONS.events,
);

// ---------------------------------------------------------------- recommendation_impressions

/** `_id` = `<surface>:<requestId>:<bagId>`: showing the same bag for the same request twice is one impression. */
export interface ImpressionDoc {
  _id: string;
  userId: string;
  bagId: string;
  restaurantId: string;
  surface: string;
  /** A chat turn (`conversationId:turn`) or a batch id. */
  requestId: string;
  position: number;
  algoVersion: string;
  /** Closed list of codes (`ai_match`, `allergen_verified`, ...). Never the user's words. */
  reasonCodes: string[];
  shownAt: Date;
  clickedAt: Date | null;
  addedToCartAt: Date | null;
  orderedAt: Date | null;
  orderId: string | null;
  attributionRule: string | null;
  purgeAt: Date;
}
export const ImpressionSchema = withIndexes(
  new Schema<ImpressionDoc>(
    {
      _id: String,
      userId: { type: String, required: true },
      bagId: { type: String, required: true },
      restaurantId: { type: String, required: true },
      surface: { type: String, required: true },
      requestId: { type: String, required: true },
      position: { type: Number, default: 0 },
      algoVersion: { type: String, default: '' },
      reasonCodes: { type: [String], default: [] },
      shownAt: { type: Date, required: true },
      clickedAt: { type: Date, default: null },
      addedToCartAt: { type: Date, default: null },
      orderedAt: { type: Date, default: null },
      orderId: { type: String, default: null },
      attributionRule: { type: String, default: null },
      purgeAt: { type: Date, required: true },
    },
    options(COLLECTIONS.impressions),
  ),
  COLLECTIONS.impressions,
);

// ---------------------------------------------------------------- user_preferences

export interface TasteDoc {
  /** Category tag -> share of the user's weighted signals (sums to ~1). */
  categoryScores: Record<string, number>;
  priceBand: { min: number; max: number } | null;
  areaIds: string[];
  topRestaurantIds: string[];
  /** How many signals it was computed from, and over how many days: so a thin profile is visible as thin. */
  signalCount: number;
  windowDays: number;
  computedAt: Date;
  algoVersion: string;
}

/** `_id` = the user id. Holds opt-ins and the derived taste. Health / allergy data is NEVER stored here (it stays in `health_profiles`). */
export interface PreferenceDoc {
  _id: string;
  /** `null` = the user was never asked. Whether consent is required to track is an open decision (see docs/AI-DATA.md). */
  consent: { personalization: boolean | null; notifications: boolean | null; version: string; at: Date | null };
  notif: { bagAlerts: boolean; pickupReminders: boolean };
  taste: TasteDoc | null;
  updatedAt: Date;
}
export const PreferenceSchema = withIndexes(
  new Schema<PreferenceDoc>(
    { _id: String, consent: { ...mixed, default: null }, notif: { ...mixed, default: null }, taste: { ...mixed, default: null }, updatedAt: { type: Date, required: true } },
    options(COLLECTIONS.preferences),
  ),
  COLLECTIONS.preferences,
);

// ---------------------------------------------------------------- notifications

export type NotificationStatus = 'planned' | 'suppressed' | 'provider_accepted' | 'provider_rejected' | 'opened';

/** `_id` = `dedupeKey` (e.g. `bag_available:<bagId>:<userId>:<YYYY-MM-DD>`): the same decision is never written twice. */
export interface NotificationDoc {
  _id: string;
  userId: string;
  kind: string;
  dedupeKey: string;
  status: NotificationStatus;
  /** First failing rule (`eligible` when planned). */
  reasonCode: string;
  reasons: string[];
  ruleVersion: string;
  bagId: string | null;
  restaurantId: string | null;
  decidedAt: Date;
  /** True while there is no `device_tokens` collection: the plan says "would be sent if the user had a token". Nothing was sent. */
  tokenAssumed: boolean;
  providerAcceptedAt: Date | null;
  openedAt: Date | null;
  attributedOrderId: string | null;
  attributedAt: Date | null;
  purgeAt: Date;
}
export const NotificationSchema = withIndexes(
  new Schema<NotificationDoc>(
    {
      _id: String,
      userId: { type: String, required: true },
      kind: { type: String, required: true },
      dedupeKey: { type: String, required: true },
      status: { type: String, required: true },
      reasonCode: { type: String, default: '' },
      reasons: { type: [String], default: [] },
      ruleVersion: { type: String, default: '' },
      bagId: { type: String, default: null },
      restaurantId: { type: String, default: null },
      decidedAt: { type: Date, required: true },
      tokenAssumed: { type: Boolean, default: false },
      providerAcceptedAt: { type: Date, default: null },
      openedAt: { type: Date, default: null },
      attributedOrderId: { type: String, default: null },
      attributedAt: { type: Date, default: null },
      purgeAt: { type: Date, required: true },
    },
    options(COLLECTIONS.notifications),
  ),
  COLLECTIONS.notifications,
);
