/**
 * Loads SYNTHETIC notification data into `ecobite_notification_dev` and checks it by running the rule engine on what
 * was read back. Reads only NOTIFICATION_MONGODB_URI (guarded: exactly `ecobite_notification_dev`). Idempotent: every
 * document has a fixed `_id` and is upserted. Writes only `device_tokens`, `notification_preferences`, `notifications`.
 * No index is created, nothing is deleted, and no real user data is used. Never prints the URI or any token.
 */
import { createHash } from 'node:crypto';

import { decideBagAvailable } from '../rules/bag-available.rules.js';
import type { BagAvailableInput, PriorNotification } from '../rules/bag-available.types.js';
import { runBagAvailableSimulation } from '../rules/simulation/simulate.js';
import {
  SIMULATION_RUNS,
  SYNTHETIC_BAGS,
  SYNTHETIC_RESTAURANTS,
  SYNTHETIC_USERS,
} from '../rules/simulation/synthetic-fixtures.js';
import { NotificationDbError } from './notification-db.config.js';
import { connectNotificationDb } from './notification-db.connection.js';

const userId = (index: number) => `syn_user_${String(index + 1).padStart(2, '0')}`;
const RULE_VERSION = 'bag-available-rules-0.1';
const businessDate = (d: Date) => new Date(d.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);

const buildDocuments = () => {
  const tokens: Record<string, unknown>[] = [];
  const preferences: Record<string, unknown>[] = [];
  const notifications: Record<string, unknown>[] = [];
  const stamp = new Date('2026-10-09T09:00:00+07:00');

  SYNTHETIC_USERS.forEach((user, i) => {
    const id = userId(i);
    if (user.preferences) {
      preferences.push({ _id: id, bagAlerts: user.preferences.bagAlerts, pickupReminders: true, updatedAt: stamp, synthetic: true });
    }
    user.tokens.forEach((t, k) => {
      const fake = `FAKE-TOKEN-${id}-${k + 1}`;
      tokens.push({
        _id: `dvt_${id}_${k + 1}`,
        userId: id,
        token: fake,
        tokenHash: createHash('sha256').update(fake).digest('hex'),
        platform: 'android',
        status: t.status,
        // A corrupted timestamp is stored as text on purpose (user 12): the engine must answer INVALID_INPUT.
        lastSeenAt: Number.isNaN(t.lastSeenAt.getTime()) ? 'not-a-date' : t.lastSeenAt,
        createdAt: stamp,
        updatedAt: stamp,
        synthetic: true,
      });
    });
    user.history.forEach((h, k) => {
      notifications.push({
        _id: `ntf_${id}_${k + 1}`,
        userId: id,
        kind: h.kind,
        dedupeKey: `${h.kind}:${id}:${h.bagId ?? 'none'}:${businessDate(h.decidedAt)}`,
        status: h.outcome === 'sent' ? 'provider_accepted' : 'suppressed',
        ruleVersion: RULE_VERSION,
        bagId: h.bagId,
        restaurantId: h.restaurantId,
        decidedAt: h.decidedAt,
        synthetic: true,
      });
    });
  });
  return { device_tokens: tokens, notification_preferences: preferences, notifications };
};

const report: Record<string, unknown> = { synthetic: true };
let exitCode = 0;
try {
  const connection = await connectNotificationDb();
  try {
    const db = connection.db!;
    const docs = buildDocuments();

    // ---- write (upsert by fixed _id, synthetic data only)
    const written: Record<string, number> = {};
    for (const [name, list] of Object.entries(docs)) {
      for (const doc of list) await db.collection(name).replaceOne({ _id: doc._id as never }, doc, { upsert: true });
      written[name] = list.length;
    }
    report.upserted = written;

    // ---- read back
    const counts: Record<string, number> = {};
    for (const name of Object.keys(docs)) counts[name] = await db.collection(name).countDocuments({ synthetic: true });
    report.syntheticDocumentsInDb = counts;
    report.collections = (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name).sort();

    // ---- run the engine on the data read back from the database
    const dbTokens = await db.collection('device_tokens').find({ synthetic: true }).toArray();
    const dbPrefs = await db.collection('notification_preferences').find({ synthetic: true }).toArray();
    const dbHistory = await db.collection('notifications').find({ synthetic: true }).toArray();

    const run = SIMULATION_RUNS[0];
    const totals = { candidates: 0, SEND: 0, SUPPRESS: 0, INVALID_INPUT: 0 };
    SYNTHETIC_USERS.forEach((user, i) => {
      const id = userId(i);
      const pref = dbPrefs.find((p) => String(p._id) === id);
      for (const { bag } of SYNTHETIC_BAGS) {
        const input: BagAvailableInput = {
          now: run.now,
          user: { selectedAreaId: user.selectedAreaId },
          bag,
          restaurant: SYNTHETIC_RESTAURANTS.find((r) => r.id === bag.restaurantId) ?? null,
          preferences: pref ? { bagAlerts: pref.bagAlerts as boolean } : null,
          tokens: dbTokens.filter((t) => t.userId === id).map((t) => ({ status: t.status, lastSeenAt: new Date(t.lastSeenAt) })),
          history: dbHistory
            .filter((n) => n.userId === id)
            .map<PriorNotification>((n) => ({
              kind: n.kind,
              outcome: n.status === 'suppressed' ? 'suppressed' : 'sent',
              decidedAt: new Date(n.decidedAt),
              bagId: n.bagId,
              restaurantId: n.restaurantId,
            })),
        };
        totals.candidates += 1;
        totals[decideBagAvailable(input).status] += 1;
      }
    });
    const expected = runBagAvailableSimulation().runs[0].totals;
    report.engineOnDatabaseData = { run: run.label, totals, expectedFromSimulation: expected, matches: JSON.stringify(totals) === JSON.stringify(expected) };
  } finally {
    await connection.close();
  }
} catch (error) {
  exitCode = 1;
  report.error =
    error instanceof NotificationDbError ? { code: error.code, message: error.message } : { code: 'unexpected', message: 'Unexpected error (details withheld).' };
}
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
process.exitCode = exitCode;
