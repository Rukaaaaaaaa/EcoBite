import { COLLECTIONS } from './ai-data.constants.js';

/**
 * The single description of the four collections: indexes and the (soft) validators. The Mongoose schemas read the indexes from here
 * and `scripts/ai-data-setup.mjs` applies both to the real database, so the two can never disagree.
 */
export interface IndexSpec {
  name: string;
  key: Record<string, 1 | -1>;
  unique?: boolean;
  sparse?: boolean;
  expireAfterSeconds?: number;
}

export interface CollectionSpec {
  name: string;
  indexes: IndexSpec[];
  /** `$jsonSchema`, applied with `validationLevel: moderate` + `validationAction: error` on new documents only. */
  validator: Record<string, unknown>;
}

const str = { bsonType: 'string' };
const date = { bsonType: 'date' };
const strOrNull = { bsonType: ['string', 'null'] };
const dateOrNull = { bsonType: ['date', 'null'] };

export const AI_DATA_COLLECTIONS: CollectionSpec[] = [
  {
    name: COLLECTIONS.events,
    indexes: [
      { name: 'userId_1_occurredAt_-1', key: { userId: 1, occurredAt: -1 } },
      { name: 'bagId_1_type_1_occurredAt_-1', key: { bagId: 1, type: 1, occurredAt: -1 } },
      { name: 'type_1_occurredAt_-1', key: { type: 1, occurredAt: -1 } },
      { name: 'ref.notificationId_1', key: { 'ref.notificationId': 1 }, sparse: true },
      { name: 'purgeAt_1', key: { purgeAt: 1 }, expireAfterSeconds: 0 },
    ],
    validator: {
      bsonType: 'object',
      required: ['userId', 'eventId', 'type', 'occurredAt', 'receivedAt', 'purgeAt'],
      properties: { userId: str, eventId: str, type: str, surface: strOrNull, bagId: strOrNull, restaurantId: strOrNull, occurredAt: date, receivedAt: date, purgeAt: date },
    },
  },
  {
    name: COLLECTIONS.impressions,
    indexes: [
      { name: 'userId_1_bagId_1_shownAt_-1', key: { userId: 1, bagId: 1, shownAt: -1 } },
      { name: 'surface_1_shownAt_-1', key: { surface: 1, shownAt: -1 } },
      { name: 'requestId_1', key: { requestId: 1 } },
      { name: 'purgeAt_1', key: { purgeAt: 1 }, expireAfterSeconds: 0 },
    ],
    validator: {
      bsonType: 'object',
      required: ['userId', 'bagId', 'restaurantId', 'surface', 'requestId', 'shownAt', 'purgeAt'],
      properties: { userId: str, bagId: str, restaurantId: str, surface: str, requestId: str, shownAt: date, clickedAt: dateOrNull, addedToCartAt: dateOrNull, orderedAt: dateOrNull, orderId: strOrNull, purgeAt: date },
    },
  },
  {
    name: COLLECTIONS.preferences,
    // `_id` is the user id: no secondary index needed.
    indexes: [],
    validator: { bsonType: 'object', required: ['updatedAt'], properties: { updatedAt: date } },
  },
  {
    name: COLLECTIONS.notifications,
    indexes: [
      { name: 'dedupeKey_1', key: { dedupeKey: 1 }, unique: true },
      { name: 'userId_1_decidedAt_-1', key: { userId: 1, decidedAt: -1 } },
      { name: 'kind_1_status_1_decidedAt_-1', key: { kind: 1, status: 1, decidedAt: -1 } },
      { name: 'userId_1_bagId_1_decidedAt_-1', key: { userId: 1, bagId: 1, decidedAt: -1 } },
      { name: 'purgeAt_1', key: { purgeAt: 1 }, expireAfterSeconds: 0 },
    ],
    validator: {
      bsonType: 'object',
      required: ['userId', 'kind', 'dedupeKey', 'status', 'decidedAt', 'purgeAt'],
      properties: { userId: str, kind: str, dedupeKey: str, status: str, decidedAt: date, purgeAt: date },
    },
  },
];
