/**
 * Contracts of the "new bag available" rule engine (spec UC-1, §C.4).
 * Plain data in, plain decision out: no database, network, clock or provider.
 * Field names that do not exist in the repo yet (preferences, tokens, prior
 * notifications) are PROPOSED in docs/ai-notification/*.
 */

export type DecisionStatus = 'SEND' | 'SUPPRESS' | 'INVALID_INPUT';

/** Spec §C.4 codes (lower snake case, as in the data dictionary). */
export type SuppressionReason =
  | 'bag_not_found'
  | 'bag_sold_out'
  | 'bag_window_over'
  | 'restaurant_no_area'
  | 'duplicate'
  | 'user_no_area'
  | 'area_mismatch'
  | 'opted_out'
  | 'no_active_token'
  | 'quiet_hours'
  | 'daily_cap_reached'
  | 'cooldown_active';

export type InvalidInputReason = 'invalid_config' | 'invalid_reference_time' | 'invalid_input';

export type DecisionReason = 'eligible' | SuppressionReason | InvalidInputReason;

export type NotificationKind = 'bag_available' | 'recommendation' | 'pickup_reminder';

/** `HH:mm`, local time of the configured time zone. */
export type TimeOfDay = string;

export interface BagAvailableUser {
  /** `users.selectedAreaId`; `null` = never chose one. `undefined` = missing data. */
  selectedAreaId: string | null;
}

export interface BagAvailableBag {
  id: string;
  restaurantId: string;
  /** Remaining stock (`foodbags.left`). */
  left: number;
  /** Daily pickup window; only `end` is used (exclusive). */
  pickupWindow: { end: TimeOfDay };
}

export interface BagAvailableRestaurant {
  id: string;
  /** `restaurants.areaId`; `null` = restaurant has no area. */
  areaId: string | null;
}

/** PROPOSED `notification_preferences` document; `null` = the user has none. */
export interface BagAlertPreferences {
  bagAlerts: boolean;
}

/** PROPOSED `device_tokens` row, reduced to what the rules need. The token itself is never an input. */
export interface DeviceTokenInfo {
  status: 'active' | 'invalid' | 'revoked';
  lastSeenAt: Date;
}

/** A previous notification decision of this user (PROPOSED `notifications` row, reduced). */
export interface PriorNotification {
  kind: NotificationKind;
  /** Only `sent` rows count towards the daily cap and the cooldowns; every row counts for duplicates. */
  outcome: 'sent' | 'suppressed';
  decidedAt: Date;
  bagId?: string;
  restaurantId?: string;
}

export interface BagAvailableInput {
  /** Reference time, injected. The engine never reads the system clock. */
  now: Date;
  user: BagAvailableUser;
  /** `null` = the caller looked the bag up and it does not exist. */
  bag: BagAvailableBag | null;
  restaurant: BagAvailableRestaurant | null;
  /** `null` = no preference document. */
  preferences: BagAlertPreferences | null;
  tokens: DeviceTokenInfo[];
  /** The user's earlier notifications (any kind); the engine filters. */
  history: PriorNotification[];
}

export interface BagAvailableConfig {
  /** IANA zone used for quiet hours, "today" and the bag window. Provisional: Asia/Ho_Chi_Minh (BUSINESS_TIME_ZONE). */
  timeZone: string;
  /** Max sent marketing notifications per user per local day. 0 blocks all. Provisional: 2 (spec C.3, unapproved). */
  dailyCapPerUser: number;
  /** Min minutes between two sent marketing notifications. Provisional: 120. */
  cooldownMinutes: number;
  /** Min minutes before another alert about the same restaurant. Provisional: 360. */
  perRestaurantCooldownMinutes: number;
  /** `null` disables quiet hours. May cross midnight (21:00 → 07:00). Start inclusive, end exclusive. Provisional. */
  quietHours: { start: TimeOfDay; end: TimeOfDay } | null;
  /** A token not seen for longer than this is stale. Provisional: 60. */
  tokenStaleAfterDays: number;
  /** Used when the user has no preference document. Provisional: false (opt-in, decision D-N3 open). */
  bagAlertsDefault: boolean;
}

export interface DecisionMetadata {
  /** Local calendar day used for the cap and duplicates, `YYYY-MM-DD`. */
  businessDate?: string;
  /** Local time used for quiet hours, `HH:mm`. */
  localTime?: string;
  bagId?: string;
  restaurantId?: string;
  /** Sent marketing notifications already counted today. */
  sentToday?: number;
  /** Names of the invalid/missing fields (never their values). */
  invalidFields?: string[];
}

/** The decision. No tokens, names, contact data or free text from the input. */
export interface BagAvailableDecision {
  status: DecisionStatus;
  /** Primary reason: the first failing rule in spec order, or `eligible`. */
  reasonCode: DecisionReason;
  /** Every failing rule that could be evaluated, primary first (empty for SEND / INVALID_INPUT). */
  reasons: SuppressionReason[];
  explanation: string;
  notificationType: 'bag_available';
  ruleVersion: string;
  /** ISO of the reference time, `null` when it was invalid. */
  evaluatedAt: string | null;
  metadata: DecisionMetadata;
}
