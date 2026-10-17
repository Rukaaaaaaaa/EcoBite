import { describe, expect, it } from 'vitest';

import { AI_DATA_COLLECTIONS } from './ai-data.collections.js';
import { COLLECTIONS } from './ai-data.constants.js';
import { ImpressionSchema, NotificationSchema, PreferenceSchema, UserEventSchema } from './ai-data.schemas.js';

/** What already exists in the team database (read from Atlas on 2026-10-14): none of these may be created or re-indexed here. */
const EXISTING = [
  'accountstates', 'areas', 'assistant_conversations', 'banktransactions', 'categories', 'counters', 'emailverifications', 'foodbags',
  'health_profile_audit', 'health_profiles', 'orders', 'otpchallenges', 'payments', 'pickuplocations', 'promos', 'restaurants', 'users',
];

describe('AI data collections', () => {
  it('are exactly the four planned ones and do not collide with an existing collection', () => {
    expect(AI_DATA_COLLECTIONS.map((c) => c.name).sort()).toEqual(['notifications', 'recommendation_impressions', 'user_events', 'user_preferences']);
    for (const c of AI_DATA_COLLECTIONS) expect(EXISTING).not.toContain(c.name);
    expect(Object.values(COLLECTIONS).sort()).toEqual(AI_DATA_COLLECTIONS.map((c) => c.name).sort());
  });

  it('each Mongoose schema targets its own collection and never builds indexes or collections by itself (shared database)', () => {
    const schemas = { user_events: UserEventSchema, recommendation_impressions: ImpressionSchema, user_preferences: PreferenceSchema, notifications: NotificationSchema };
    for (const [name, schema] of Object.entries(schemas)) {
      expect(schema.get('collection')).toBe(name);
      expect(schema.get('autoIndex')).toBe(false);
      expect(schema.get('autoCreate')).toBe(false);
    }
  });

  it('the schema indexes are exactly the ones the setup script applies', () => {
    const schemas = { user_events: UserEventSchema, recommendation_impressions: ImpressionSchema, user_preferences: PreferenceSchema, notifications: NotificationSchema };
    for (const spec of AI_DATA_COLLECTIONS) {
      const declared = schemas[spec.name as keyof typeof schemas].indexes().map(([key, opts]) => ({ key, name: opts?.name }));
      expect(declared).toEqual(spec.indexes.map((i) => ({ key: i.key, name: i.name })));
    }
  });

  it('every event, impression and notification expires (TTL) and the notification dedupe key is unique', () => {
    for (const name of ['user_events', 'recommendation_impressions', 'notifications']) {
      const spec = AI_DATA_COLLECTIONS.find((c) => c.name === name)!;
      expect(spec.indexes.find((i) => i.key.purgeAt === 1)?.expireAfterSeconds).toBe(0);
    }
    expect(AI_DATA_COLLECTIONS.find((c) => c.name === 'notifications')!.indexes.find((i) => i.name === 'dedupeKey_1')?.unique).toBe(true);
  });

  it('PRIVACY: no schema has a place for message text, a search query or health data', () => {
    const forbidden = /message|query|text|chat|allerg|health|diet|medical|phone|email|token/i;
    for (const schema of [UserEventSchema, ImpressionSchema, PreferenceSchema, NotificationSchema]) {
      for (const path of Object.keys(schema.paths).filter((p) => p !== 'tokenAssumed')) expect(path, `field ${path}`).not.toMatch(forbidden); // tokenAssumed is a boolean flag, not a token
    }
  });
});
