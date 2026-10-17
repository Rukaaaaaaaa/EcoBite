import { describe, expect, it } from 'vitest';

import { validateEvent } from './event-validation.js';

const NOW = new Date('2026-10-14T10:00:00.000Z');
const base = { eventId: 'evt_0123456789', type: 'BAG_VIEWED', occurredAt: '2026-10-14T09:59:00.000Z', bagId: 'bag_01' };
const reason = (raw: unknown) => {
  const r = validateEvent(raw, NOW);
  return r.ok ? 'ok' : r.reason;
};

describe('validateEvent', () => {
  it('accepts a bag view and an add-to-cart with a quantity', () => {
    expect(validateEvent(base, NOW)).toMatchObject({ ok: true, event: { type: 'BAG_VIEWED', bagId: 'bag_01', surface: null, ref: {}, props: {} } });
    const cart = validateEvent({ ...base, type: 'ADDED_TO_CART', surface: 'ai_chat', props: { quantity: 2 } }, NOW);
    expect(cart).toMatchObject({ ok: true, event: { surface: 'ai_chat', props: { quantity: 2 } } });
  });

  it('PRIVACY: any field outside the allow-list is rejected, so raw text can never be stored', () => {
    for (const key of ['query', 'message', 'text', 'searchText', 'allergy', 'health', 'userId', 'email']) {
      expect(reason({ ...base, [key]: 'tôi dị ứng đậu phộng' })).toBe('unexpected_field');
    }
  });

  it('PRIVACY: props accept only a small integer quantity on ADDED_TO_CART', () => {
    expect(reason({ ...base, props: { query: 'cơm' } })).toBe('invalid_props');
    expect(reason({ ...base, props: { quantity: 2 } })).toBe('invalid_props'); // not a cart event
    expect(reason({ ...base, type: 'ADDED_TO_CART', props: { quantity: '2' } })).toBe('invalid_props');
    expect(reason({ ...base, type: 'ADDED_TO_CART', props: { quantity: 0 } })).toBe('invalid_props');
    expect(reason({ ...base, type: 'ADDED_TO_CART', props: { quantity: 21 } })).toBe('invalid_props');
    expect(reason({ ...base, type: 'ADDED_TO_CART', props: { quantity: 1.5 } })).toBe('invalid_props');
  });

  it('rejects unknown types and order events (those come from `orders`, not the client)', () => {
    expect(reason({ ...base, type: 'ORDER_PAID' })).toBe('invalid_type');
    expect(reason({ ...base, type: 'SEARCH_SUBMITTED' })).toBe('invalid_type');
    expect(reason({ ...base, type: 5 })).toBe('invalid_type');
  });

  it('needs a well-formed event id (it is the idempotency key)', () => {
    expect(reason({ ...base, eventId: undefined })).toBe('invalid_event_id');
    expect(reason({ ...base, eventId: 'short' })).toBe('invalid_event_id');
    expect(reason({ ...base, eventId: 'has space in it!' })).toBe('invalid_event_id');
  });

  it('rejects times that are missing, malformed, too old or in the future', () => {
    expect(reason({ ...base, occurredAt: undefined })).toBe('invalid_time');
    expect(reason({ ...base, occurredAt: 'yesterday' })).toBe('invalid_time');
    expect(reason({ ...base, occurredAt: '2026-10-01T00:00:00.000Z' })).toBe('too_old');
    expect(reason({ ...base, occurredAt: '2026-10-14T10:30:00.000Z' })).toBe('in_future');
    expect(reason({ ...base, occurredAt: '2026-10-14T10:04:00.000Z' })).toBe('ok'); // small clock skew is fine
  });

  it('requires the entity each type is about', () => {
    expect(reason({ ...base, bagId: undefined })).toBe('missing_bag');
    expect(reason({ ...base, type: 'RESTAURANT_VIEWED', bagId: undefined })).toBe('missing_restaurant');
    expect(reason({ ...base, type: 'NOTIFICATION_OPENED', bagId: undefined })).toBe('missing_notification');
    expect(reason({ ...base, type: 'NOTIFICATION_OPENED', bagId: undefined, ref: { notificationId: 'bag_available:bag_01:u1:2026-10-14' } })).toBe('ok');
  });

  it('rejects malformed ids, surfaces and refs', () => {
    expect(reason({ ...base, bagId: 'bag 01; drop' })).toBe('invalid_id');
    expect(reason({ ...base, bagId: { $ne: null } })).toBe('invalid_id');
    expect(reason({ ...base, surface: 'the secret page' })).toBe('invalid_surface');
    expect(reason({ ...base, ref: { other: 'x' } })).toBe('invalid_ref');
    expect(reason({ ...base, ref: { impressionId: { $gt: '' } } })).toBe('invalid_ref');
    expect(reason(null)).toBe('invalid_event');
    expect(reason([base])).toBe('invalid_event');
  });
});
