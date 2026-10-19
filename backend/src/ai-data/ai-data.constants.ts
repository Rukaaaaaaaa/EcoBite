/**
 * Shared data of the three AI systems (Assistant, Personalization, Notification). One module, one database (the backend's own
 * connection, i.e. the team's Atlas database `user`), four collections. Everything about an order is read from `orders`, never copied.
 */

/** Interactions only the app can know. Order events are NOT here: `orders.statusHistory` is their source. */
export const EVENT_TYPES = ['BAG_VIEWED', 'ADDED_TO_CART', 'RESTAURANT_VIEWED', 'NOTIFICATION_OPENED'] as const;
export type EventType = (typeof EVENT_TYPES)[number];

/** Where in the app the interaction happened (a closed list: never free text). */
export const EVENT_SURFACES = ['home', 'search', 'ai_chat', 'notification', 'restaurant', 'cart', 'saved'] as const;
export type EventSurface = (typeof EVENT_SURFACES)[number];

/** Who showed a bag to the user. */
export const IMPRESSION_SURFACES = ['ai_assistant', 'personalized_feed', 'notification'] as const;
export type ImpressionSurface = (typeof IMPRESSION_SURFACES)[number];

/** `user_events`, `recommendation_impressions` and `notifications` rows are deleted by a TTL index this long after they were written. */
export const RETENTION_DAYS = 180;

/** An order is credited to the last impression / notification of the same bag shown at most this long before it was paid. */
export const ATTRIBUTION_WINDOW_HOURS = 24;
export const ATTRIBUTION_RULE = 'last_touch_24h';

export const MAX_BATCH = 50;
export const MAX_SHOWN_TOKENS = 20;
/** The same bag is not recorded as shown again to the same user on the feed within this long (a re-render or a return to Home is not a new sighting). */
export const IMPRESSION_DEDUPE_MINUTES = 30;
/** A client clock may be wrong: events older than this or further in the future are rejected, not trusted. */
export const MAX_EVENT_AGE_DAYS = 7;
export const MAX_FUTURE_SKEW_MINUTES = 5;
export const MAX_CART_QUANTITY = 20;

/** Taste is computed from the last N days of signals. */
export const TASTE_WINDOW_DAYS = 30;
export const TASTE_HALF_LIFE_DAYS = 14;
export const TASTE_ALGO_VERSION = 'taste-rules-0.1';

export const ASSISTANT_ALGO_VERSION = 'ai-assistant-1.0';

export const COLLECTIONS = {
  events: 'user_events',
  impressions: 'recommendation_impressions',
  preferences: 'user_preferences',
  notifications: 'notifications',
} as const;

export const AiModels = {
  UserEvent: 'UserEvent',
  Impression: 'RecommendationImpression',
  Preference: 'UserPreference',
  Notification: 'AiNotification',
} as const;

export const addDays = (from: Date, days: number): Date => new Date(from.getTime() + days * 86_400_000);
