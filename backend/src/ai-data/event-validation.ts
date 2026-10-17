import {
  EVENT_SURFACES,
  EVENT_TYPES,
  type EventSurface,
  type EventType,
  MAX_CART_QUANTITY,
  MAX_EVENT_AGE_DAYS,
  MAX_FUTURE_SKEW_MINUTES,
} from './ai-data.constants.js';

/**
 * Pure validation of ONE client-reported event. Anything outside the allow-list is rejected, never stored: this is what keeps raw
 * search text, chat text and health data out of event tracking (a field named `query` or `message` is `unexpected_field`).
 */
export interface ValidEvent {
  eventId: string;
  type: EventType;
  occurredAt: Date;
  surface: EventSurface | null;
  bagId: string | null;
  restaurantId: string | null;
  ref: { notificationId?: string; impressionId?: string };
  props: Record<string, number>;
}

export type RejectReason =
  | 'invalid_event'
  | 'unexpected_field'
  | 'invalid_event_id'
  | 'invalid_type'
  | 'invalid_time'
  | 'too_old'
  | 'in_future'
  | 'invalid_surface'
  | 'invalid_id'
  | 'invalid_ref'
  | 'invalid_props'
  | 'missing_bag'
  | 'missing_restaurant'
  | 'missing_notification'
  | 'unknown_bag'
  | 'unknown_restaurant'
  | 'bag_restaurant_mismatch'
  | 'unknown_notification'
  | 'unknown_impression'
  | 'consent_required';

export type Validation = { ok: true; event: ValidEvent } | { ok: false; reason: RejectReason; eventId?: string };

const ALLOWED_KEYS = new Set(['eventId', 'type', 'occurredAt', 'surface', 'bagId', 'restaurantId', 'ref', 'props']);
const EVENT_ID = /^[A-Za-z0-9_-]{8,64}$/;
const ENTITY_ID = /^[A-Za-z0-9_.-]{1,64}$/;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const fail = (reason: RejectReason, eventId?: string): Validation => ({ ok: false, reason, ...(eventId ? { eventId } : {}) });

function optionalId(value: unknown): string | null | 'bad' {
  if (value === undefined || value === null) return null;
  return typeof value === 'string' && ENTITY_ID.test(value) ? value : 'bad';
}

export function validateEvent(raw: unknown, now: Date): Validation {
  if (!isRecord(raw)) return fail('invalid_event');
  const eventId = typeof raw.eventId === 'string' && EVENT_ID.test(raw.eventId) ? raw.eventId : undefined;
  if (Object.keys(raw).some((key) => !ALLOWED_KEYS.has(key))) return fail('unexpected_field', eventId);
  if (!eventId) return fail('invalid_event_id');

  const type = raw.type as EventType;
  if (typeof raw.type !== 'string' || !EVENT_TYPES.includes(type)) return fail('invalid_type', eventId);

  const occurredAt = typeof raw.occurredAt === 'string' ? new Date(raw.occurredAt) : null;
  if (!occurredAt || Number.isNaN(occurredAt.getTime())) return fail('invalid_time', eventId);
  if (occurredAt.getTime() < now.getTime() - MAX_EVENT_AGE_DAYS * 86_400_000) return fail('too_old', eventId);
  if (occurredAt.getTime() > now.getTime() + MAX_FUTURE_SKEW_MINUTES * 60_000) return fail('in_future', eventId);

  let surface: EventSurface | null = null;
  if (raw.surface !== undefined && raw.surface !== null) {
    if (typeof raw.surface !== 'string' || !EVENT_SURFACES.includes(raw.surface as EventSurface)) return fail('invalid_surface', eventId);
    surface = raw.surface as EventSurface;
  }

  const bagId = optionalId(raw.bagId);
  const restaurantId = optionalId(raw.restaurantId);
  if (bagId === 'bad' || restaurantId === 'bad') return fail('invalid_id', eventId);

  const ref: ValidEvent['ref'] = {};
  if (raw.ref !== undefined && raw.ref !== null) {
    if (!isRecord(raw.ref) || Object.keys(raw.ref).some((k) => k !== 'notificationId' && k !== 'impressionId')) return fail('invalid_ref', eventId);
    for (const key of ['notificationId', 'impressionId'] as const) {
      const value = raw.ref[key];
      if (value === undefined || value === null) continue;
      if (typeof value !== 'string' || value.length > 200 || !/^[A-Za-z0-9_.:-]+$/.test(value)) return fail('invalid_ref', eventId);
      ref[key] = value;
    }
  }

  const props: Record<string, number> = {};
  if (raw.props !== undefined && raw.props !== null) {
    if (!isRecord(raw.props)) return fail('invalid_props', eventId);
    for (const [key, value] of Object.entries(raw.props)) {
      const allowed = type === 'ADDED_TO_CART' && key === 'quantity';
      if (!allowed || typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > MAX_CART_QUANTITY) return fail('invalid_props', eventId);
      props[key] = value;
    }
  }

  if ((type === 'BAG_VIEWED' || type === 'ADDED_TO_CART') && !bagId) return fail('missing_bag', eventId);
  if (type === 'RESTAURANT_VIEWED' && !restaurantId) return fail('missing_restaurant', eventId);
  if (type === 'NOTIFICATION_OPENED' && !ref.notificationId) return fail('missing_notification', eventId);

  return { ok: true, event: { eventId, type, occurredAt, surface, bagId, restaurantId, ref, props } };
}
