// READ-ONLY check of the AI data written by one integration test run. It never writes, and it never reads users, health profiles or chat.
//
//   node scripts/ai-data-check.mjs --event evt_itest_001 [--conversation cnv_xxx] [--order ord_xxx] [--since 2026-10-15T00:00:00Z] [--funnel http://localhost:3000]
//
//   --event         an event id YOU sent (expects exactly 1 row in user_events)
//   --conversation  the conversationId an assistant reply returned (lists the impressions of that chat)
//   --order         a TEST order id (shows its status and which impression / notification it was credited to)
//   --since         only count impressions shown after this time (default: the last 2 hours)
//   --funnel        base URL of a LOCAL backend: compares /api/dev/ai-data/funnel with the counts read directly from the database
//
// The database is whatever backend/.env's MONGODB_URI names (never printed). Output has ids, counts and flags only: no user ids, no text.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { MongoClient } = createRequire(join(root, 'package.json'))('mongodb');
const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const env = Object.fromEntries(
  readFileSync(join(root, '.env'), 'utf8').split(/\r?\n/).filter((l) => /^\w+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]),
);
if (!env.MONGODB_URI) throw new Error('MONGODB_URI is not set in backend/.env');

let failures = 0;
const check = (ok, text) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${text}`);
  if (!ok) failures += 1;
};

const client = new MongoClient(env.MONGODB_URI, { serverSelectionTimeoutMS: 15000 });
await client.connect();
try {
  const db = client.db();
  console.log(`database=${db.databaseName}`);
  const since = new Date(arg('since') ?? Date.now() - 2 * 3_600_000);

  const eventId = arg('event');
  if (eventId) {
    const rows = await db.collection('user_events').find({ eventId }, { projection: { _id: 0, userId: 0 } }).toArray();
    check(rows.length === 1, `user_events has exactly ONE row for eventId ${eventId} (found ${rows.length})`);
    if (rows[0]) console.log('      ', JSON.stringify({ type: rows[0].type, bagId: rows[0].bagId, restaurantId: rows[0].restaurantId, surface: rows[0].surface, props: rows[0].props, receivedAt: rows[0].receivedAt }));
  }

  const conversation = arg('conversation');
  if (conversation) {
    const rows = await db.collection('recommendation_impressions').find({ requestId: { $regex: `^${conversation}:` } }, { projection: { userId: 0 } }).sort({ requestId: 1, position: 1 }).toArray();
    check(rows.length > 0, `the assistant chat ${conversation} has ${rows.length} impression row(s)`);
    check(rows.every((r) => r.surface === 'ai_assistant'), 'every impression has surface ai_assistant');
    const bags = await db.collection('foodbags').find({ _id: { $in: rows.map((r) => r.bagId) } }, { projection: { restaurantId: 1, testData: 1, left: 1 } }).toArray();
    const byId = new Map(bags.map((b) => [b._id, b]));
    check(rows.every((r) => byId.has(r.bagId)), 'every impression points to a real foodbag');
    check(rows.every((r) => byId.get(r.bagId)?.restaurantId === r.restaurantId), 'restaurantId of each impression matches its bag');
    for (const r of rows) console.log('      ', JSON.stringify({ request: r.requestId, bag: r.bagId, test: byId.get(r.bagId)?.testData === true, position: r.position, codes: r.reasonCodes, clicked: !!r.clickedAt, carted: !!r.addedToCartAt, orderId: r.orderId }));
  }

  const orderId = arg('order');
  if (orderId) {
    const order = await db.collection('orders').findOne({ _id: orderId }, { projection: { status: 1, paymentStatus: 1, 'statusHistory.paid': 1, 'items.foodBagId': 1 } });
    check(!!order, `order ${orderId} exists`);
    if (order) {
      const paid = !!order.statusHistory?.paid;
      console.log('      ', JSON.stringify({ status: order.status, paymentStatus: order.paymentStatus, paid, bags: (order.items ?? []).map((i) => i.foodBagId) }));
      const credited = await db.collection('recommendation_impressions').find({ orderId }, { projection: { surface: 1, bagId: 1, shownAt: 1, orderedAt: 1, attributionRule: 1 } }).toArray();
      const notif = await db.collection('notifications').find({ attributedOrderId: orderId }, { projection: { kind: 1, bagId: 1 } }).toArray();
      console.log('       credited impressions:', JSON.stringify(credited.map((c) => ({ surface: c.surface, bag: c.bagId, rule: c.attributionRule }))), 'notifications:', notif.length);
      if (!paid) check(credited.length === 0 && notif.length === 0, 'an UNPAID order is not credited to anything');
      else {
        const paidAt = new Date(order.statusHistory.paid);
        check(credited.every((c) => c.shownAt <= paidAt && paidAt - c.shownAt <= 24 * 3_600_000), 'every credited impression was shown within 24h BEFORE the payment');
        check(credited.every((c) => (order.items ?? []).some((i) => i.foodBagId === c.bagId)), 'every credited impression is for a bag that is in the order');
      }
    }
  }

  const funnelBase = arg('funnel');
  if (funnelBase) {
    const res = await fetch(`${funnelBase.replace(/\/+$/, '')}/api/dev/ai-data/funnel?days=1`);
    const report = await res.json();
    for (const surface of ['ai_assistant', 'personalized_feed', 'notification']) {
      const rows = await db.collection('recommendation_impressions').find({ surface, shownAt: { $gte: new Date(report.since) } }, { projection: { clickedAt: 1, addedToCartAt: 1, orderId: 1 } }).toArray();
      const direct = { shown: rows.length, viewed: rows.filter((r) => r.clickedAt).length, addedToCart: rows.filter((r) => r.addedToCartAt).length, ordered: rows.filter((r) => r.orderId).length };
      const served = report.surfaces.find((s) => s.surface === surface) ?? {};
      check(['shown', 'viewed', 'addedToCart', 'ordered'].every((k) => served[k] === direct[k]), `funnel ${surface}: endpoint ${JSON.stringify({ shown: served.shown, viewed: served.viewed, addedToCart: served.addedToCart, ordered: served.ordered })} vs database ${JSON.stringify(direct)}`);
    }
  }
  if (!eventId && !conversation && !orderId && !funnelBase) console.log(`nothing to check; ${await db.collection('user_events').countDocuments({ occurredAt: { $gte: since } })} event(s) and ${await db.collection('recommendation_impressions').countDocuments({ shownAt: { $gte: since } })} impression(s) since ${since.toISOString()}`);
} finally {
  await client.close();
}
process.exitCode = failures ? 1 : 0;
