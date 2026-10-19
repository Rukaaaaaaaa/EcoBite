import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { INestApplication } from '@nestjs/common';
import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import type { Connection, Model } from 'mongoose';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { vi } from 'vitest';

import { AiDataClock } from '../src/ai-data/ai-data.clock.js';
import { AiModels } from '../src/ai-data/ai-data.constants.js';
import type { ImpressionDoc, NotificationDoc, PreferenceDoc, UserEventDoc } from '../src/ai-data/ai-data.schemas.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { EmailCodeSender } from '../src/auth/email-code-sender.js';
import { Models as DbModels } from '../src/database/schemas.js';
import { toBusinessIso } from '../src/domain/index.js';

/**
 * The personalized feed (`GET /api/ai-data/recommendations`) through the whole backend: HTTP + JWT + the demo catalog in an in-memory
 * MongoDB + a fake AI service (only its safety filter) reached over real HTTP. Nothing here touches Atlas.
 * Seed catalog used: bag_01..03 res_01 (peanut), bag_04 noodles (no peanut), bag_05 salad (peanut), bag_06 dessert (no peanut),
 * bag_07 sold out, bag_08 rice ("maybe" peanut). Rice bags are tagged RICE, so a rice lover and a dessert lover can be told apart.
 */
const KEY = 'e2e-feed-key';
const NOW = new Date(`${new Date().toISOString().slice(0, 10)}T11:00:00Z`); // 18:00 Vietnam: every seed window ends later

const TAGS: Record<string, string[]> = {
  bag_01: ['RICE'], bag_02: ['RICE'], bag_03: ['RICE'], bag_04: ['NOODLES'], bag_05: ['HEALTHY'], bag_06: ['DESSERT'], bag_08: ['RICE'],
};
const PEANUT_FLAG = ['bag_01', 'bag_02', 'bag_03', 'bag_05', 'bag_08']; // peanut: true or "maybe" in the seed

describe('Personalized feed (e2e)', () => {
  let app: INestApplication<App>;
  let ai: Server;
  let aiDown = false;
  const aiCalls: { path: string; key: string | undefined; body: { constraints?: { avoid: string[]; kinds: Record<string, string> } } }[] = [];
  const outbox: { email: string; code: string }[] = [];
  const tokens: Record<string, string> = {};
  const ids: Record<string, string> = {};

  const http = () => request(app.getHttpServer());
  const model = <T>(name: string) => app.get<Model<T>>(getModelToken(name));
  const impressions = () => model<ImpressionDoc>(AiModels.Impression);
  const bags = () => model<Record<string, unknown>>(DbModels.FoodBag).collection;
  const feed = (who: 'a' | 'b' | 'c', query = '') => http().get(`/api/ai-data/recommendations${query}`).set('Authorization', `Bearer ${tokens[who]}`);
  const report = (who: 'a' | 'b' | 'c', shown: unknown[]) => http().post('/api/ai-data/recommendations/impressions').set('Authorization', `Bearer ${tokens[who]}`).send({ tokens: shown });
  const track = (who: 'a' | 'b' | 'c', events: unknown[]) => http().post('/api/ai-data/events').set('Authorization', `Bearer ${tokens[who]}`).send({ events });

  let seq = 0;
  const ev = (type: string, bagId: string, extra: Record<string, unknown> = {}) => ({
    eventId: `evt_feed_${Date.now().toString(36)}_${(seq++).toString(36).padStart(4, '0')}`, type, bagId, occurredAt: new Date().toISOString(), ...extra,
  });
  const order = (r: { body: { items: { bagId: string }[] } }) => r.body.items.map((i) => i.bagId);

  async function register(phone: string, email: string): Promise<{ token: string; id: string }> {
    const created = await http().post('/api/auth/register').send({ phone, email, password: 'Secret123' }).expect(201);
    const done = created.body.accessToken
      ? created
      : await http().post('/api/auth/register/verify').send({ email, code: outbox.filter((m) => m.email === email).at(-1)!.code }).expect(200);
    return { token: done.body.accessToken as string, id: done.body.account.id as string };
  }

  beforeAll(async () => {
    ai = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        aiCalls.push({ path: req.url ?? '', key: req.headers['x-ai-key'] as string | undefined, body });
        if (aiDown || req.headers['x-ai-key'] !== KEY) return void res.writeHead(aiDown ? 500 : 401).end('{}');
        // Like the real filter: only a flag that is explicitly false verifies an allergen; true, "maybe" or missing never passes.
        const flag: Record<string, string> = { PEANUT: 'peanut', SHRIMP: 'seafood', SEAFOOD: 'seafood', EGG: 'egg', DAIRY: 'dairy', GLUTEN: 'gluten' };
        const avoid: string[] = body.constraints?.avoid ?? [];
        const kept = (body.candidates ?? []).filter((c: { allergens?: Record<string, unknown> }) => avoid.every((a) => c.allergens?.[flag[a]] === false)).map((c: { id: string }) => c.id);
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ kept, removed: [], unverified: {} }));
      });
    });
    await new Promise<void>((resolve) => ai.listen(0, '127.0.0.1', resolve));
    process.env.AI_SERVICE_URL = `http://127.0.0.1:${(ai.address() as AddressInfo).port}`;
    process.env.AI_SERVICE_KEY = KEY;

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(EmailCodeSender).useValue({ send: async (email: string, code: string) => void outbox.push({ email, code }) })
      .overrideProvider(AiDataClock).useValue({ now: () => NOW })
      .compile();
    app = configureApp(moduleRef.createNestApplication()) as INestApplication<App>;
    await app.init();

    const login = await http().post('/api/auth/login').send({ identifier: 'duong.nguyen@email.com', password: 'EcoBite123' }).expect(200);
    tokens.a = login.body.accessToken as string;
    ids.a = login.body.account.id as string;
    const b = await register('0377660001', 'feed.b@email.com');
    const c = await register('0377660002', 'feed.c@email.com');
    Object.assign(tokens, { b: b.token, c: c.token });
    Object.assign(ids, { b: b.id, c: c.id });
  });

  afterAll(async () => {
    delete process.env.AI_EVENTS_REQUIRE_CONSENT;
    await app?.close();
    await new Promise<void>((resolve) => ai?.close(() => resolve()));
    delete process.env.AI_SERVICE_URL;
    delete process.env.AI_SERVICE_KEY;
  });

  beforeEach(async () => {
    vi.restoreAllMocks();
    delete process.env.AI_EVENTS_REQUIRE_CONSENT;
    aiDown = false;
    await http().post('/api/dev/seed/reset').expect(204);
    await Promise.all([impressions().deleteMany({}), model<UserEventDoc>(AiModels.UserEvent).deleteMany({}), model<PreferenceDoc>(AiModels.Preference).deleteMany({}), model<NotificationDoc>(AiModels.Notification).deleteMany({})]);
    for (const [id, categoryTags] of Object.entries(TAGS)) await bags().updateOne({ _id: id as never }, { $set: { categoryTags } });
    aiCalls.length = 0;
  });

  /** A loves rice (views two rice bags, adds a third); B loves dessert / noodles / salad. */
  const giveHistories = async () => {
    await track('a', [ev('BAG_VIEWED', 'bag_01'), ev('BAG_VIEWED', 'bag_08'), ev('ADDED_TO_CART', 'bag_03', { props: { quantity: 1 } })]).expect(200);
    await track('b', [ev('BAG_VIEWED', 'bag_06'), ev('BAG_VIEWED', 'bag_06'), ev('BAG_VIEWED', 'bag_04'), ev('BAG_VIEWED', 'bag_05')].map((e, i) => ({ ...e, eventId: `${e.eventId}_${i}` }))).expect(200);
  };

  it('needs a token, and never takes the user from the query', async () => {
    await http().get('/api/ai-data/recommendations').expect(401);
    await giveHistories();
    const res = await feed('b', `?userId=${ids.a}`).expect(200); // a stranger's id in the query is dropped: this is B's feed
    expect(res.body.items.length).toBeGreaterThan(0);
    expect(await impressions().countDocuments()).toBe(0); // fetching records nothing, so nothing could be attributed to anyone
  });

  it('PERSONALIZED: two users with different histories get different lists', async () => {
    await giveHistories();
    // enough evidence for a full profile (a taste built on three signals is deliberately a weak pull, see the THIN test)
    await track('a', [ev('BAG_VIEWED', 'bag_02'), ev('BAG_VIEWED', 'bag_01'), ev('ADDED_TO_CART', 'bag_01', { props: { quantity: 1 } }), ev('BAG_VIEWED', 'bag_03'), ev('ADDED_TO_CART', 'bag_08', { props: { quantity: 1 } })]).expect(200);
    await track('b', [ev('BAG_VIEWED', 'bag_06'), ev('ADDED_TO_CART', 'bag_04', { props: { quantity: 1 } }), ev('BAG_VIEWED', 'bag_05'), ev('BAG_VIEWED', 'bag_04')]).expect(200);
    const a = await feed('a').expect(200);
    const b = await feed('b').expect(200);
    expect(a.body.mode).toBe('personalized');
    expect(b.body.mode).toBe('personalized');
    expect(a.body.taste.signalCount).toBe(8);
    expect(order(a).slice(0, 4).sort()).toEqual(['bag_01', 'bag_02', 'bag_03', 'bag_08']); // the rice lover's four rice bags come first
    expect(['bag_06', 'bag_04', 'bag_05']).toContain(order(b)[0]);
    expect(order(a)).not.toEqual(order(b));
    expect(a.body.items[0].reasons).toContain('taste_match');
    expect(a.body.items.every((i: { rank: number }, idx: number) => i.rank === idx + 1)).toBe(true);
    expect(a.body.safety).toEqual({ applied: false, avoid: [] }); // no safety claim without a request for it
    expect(aiCalls.filter((c) => c.path === '/filter' && (c.body.constraints?.avoid ?? []).length > 0)).toHaveLength(0);
  });

  it('LABELS: favourite = a saved restaurant, ordered = a paid order; taste history alone claims neither', async () => {
    await giveHistories(); // B only viewed bags of res_06 / res_03 / res_05: they become "top" restaurants of the taste without being saved or ordered
    const claims = (res: { body: { items: { restaurantId: string; reasons: string[] }[] } }, code: string) => res.body.items.filter((i) => i.reasons.includes(code)).map((i) => i.restaurantId);
    const plain = await feed('b', '?limit=20').expect(200);
    expect(plain.body.items.length).toBeGreaterThan(0);
    expect(claims(plain, 'favorite_restaurant')).toEqual([]);
    expect(claims(plain, 'ordered_restaurant')).toEqual([]);

    // res_06 is saved (and has only an expired order), res_03 has a paid order
    const db = app.get<Connection>(getConnectionToken());
    await db.collection('accountstates').updateOne({ _id: ids.b as never }, { $set: { favorites: ['restaurant:res_06'] } }, { upsert: true });
    const at = new Date().toISOString();
    const orders = model<Record<string, unknown>>(DbModels.Order).collection;
    await orders.insertOne({ _id: 'EB-LABEL-1', orderCode: 'EB-LABEL-1', userId: ids.b, status: 'paid', restaurantId: 'res_03', statusHistory: { placed: at, paid: at }, createdAt: at, items: [{ foodBagId: 'bag_04', quantity: 1 }] } as never);
    await orders.insertOne({ _id: 'EB-LABEL-2', orderCode: 'EB-LABEL-2', userId: ids.b, status: 'expired', restaurantId: 'res_06', statusHistory: { placed: at }, createdAt: at, items: [{ foodBagId: 'bag_06', quantity: 1 }] } as never);

    const res = await feed('b', '?limit=20').expect(200);
    expect([...new Set(claims(res, 'favorite_restaurant'))]).toEqual(['res_06']);
    expect([...new Set(claims(res, 'ordered_restaurant'))]).toEqual(['res_03']);
    // every bag of those restaurants carries the label, and no other bag does
    for (const item of res.body.items as { restaurantId: string; reasons: string[] }[]) {
      expect(item.reasons.includes('favorite_restaurant')).toBe(item.restaurantId === 'res_06');
      expect(item.reasons.includes('ordered_restaurant')).toBe(item.restaurantId === 'res_03');
    }
  });

  /** A paid order straight into the database (the demo checkout path is covered elsewhere). `daysAgo` moves the payment into the past. */
  const paidOrder = async (userId: string, code: string, restaurantId: string, bagIds: string[], daysAgo = 0, status = 'picked_up') => {
    const at = new Date(NOW.getTime() - daysAgo * 86_400_000).toISOString();
    await model<Record<string, unknown>>(DbModels.Order).collection.insertOne({
      _id: code, orderCode: code, userId, status, restaurantId, statusHistory: { placed: at, paid: at }, createdAt: at, items: bagIds.map((foodBagId) => ({ foodBagId, quantity: 2 })),
    } as never);
  };
  const reasonsByBag = (res: { body: { items: { bagId: string; reasons: string[] }[] } }) => new Map(res.body.items.map((i) => [i.bagId, i.reasons]));

  it('LABELS (bag level, all time): repeat_purchase = two distinct paid orders, ordered_bag = one, quantity inside one order never counts twice', async () => {
    await paidOrder(ids.b, 'EB-BAG-1', 'res_01', ['bag_01'], 100); // a 100-day-old order still counts: "bought before" is not a 30-day question
    await paidOrder(ids.b, 'EB-BAG-2', 'res_01', ['bag_01', 'bag_04'], 3);
    await paidOrder(ids.b, 'EB-BAG-3', 'res_03', ['bag_04'], 1, 'cancelled'); // cancelled: not a purchase
    const res = await feed('b', '?limit=20').expect(200);
    const reasons = reasonsByBag(res);
    expect(reasons.get('bag_01')).toContain('repeat_purchase');
    expect(reasons.get('bag_01')).not.toContain('ordered_bag');
    expect(reasons.get('bag_04')).toContain('ordered_bag'); // quantity 2 in one paid order = still ONE order
    expect(reasons.get('bag_04')).not.toContain('repeat_purchase');
    expect(reasons.get('bag_02')).not.toEqual(expect.arrayContaining(['ordered_bag']));
    expect(reasons.get('bag_02')).not.toContain('repeat_purchase');
    expect(res.body.mode).toBe('personalized');
    expect(order(res)[0]).toBe('bag_01'); // bought twice: first
  });

  it('LABELS: an old order alone (no taste in the last 30 days) is still a personalized list that says what it rests on', async () => {
    await paidOrder(ids.c, 'EB-OLD-1', 'res_01', ['bag_01'], 90);
    const res = await feed('c', '?limit=20').expect(200);
    expect(res.body.mode).toBe('personalized');
    expect(res.body.taste).toBeNull(); // the 30-day taste has nothing; the all-time facts do
    const reasons = reasonsByBag(res);
    expect(reasons.get('bag_01')).toEqual(expect.arrayContaining(['ordered_bag', 'ordered_restaurant']));
    expect(reasons.get('bag_01')).not.toContain('cold_start');
    expect(reasons.get('bag_06')).not.toContain('ordered_bag');
  });

  it('LABELS: a user with no history and no favourites claims no personal reason at all (cold start)', async () => {
    const res = await feed('c', '?limit=20').expect(200);
    expect(res.body.mode).toBe('cold_start');
    const personal = ['repeat_purchase', 'ordered_bag', 'ordered_restaurant', 'favorite_restaurant', 'taste_match'];
    for (const item of res.body.items as { reasons: string[] }[]) for (const code of personal) expect(item.reasons).not.toContain(code);
  });

  it('LABELS: missing data is harmless (no favourites document, an order without items, an order of a vanished restaurant)', async () => {
    await model<Record<string, unknown>>(DbModels.Order).collection.insertOne({ _id: 'EB-ODD-1', orderCode: 'EB-ODD-1', userId: ids.c, status: 'paid', statusHistory: { paid: NOW.toISOString() }, createdAt: NOW.toISOString() } as never);
    await paidOrder(ids.c, 'EB-ODD-2', 'res_gone', ['bag_gone'], 2);
    const res = await feed('c', '?limit=20').expect(200);
    expect(res.body.items.length).toBeGreaterThan(0);
    expect(res.body.items.every((i: { bagId: string }) => i.bagId !== 'bag_gone')).toBe(true);
  });

  it('LABELS: two accounts never share a history: each list shows only its own purchases and saves', async () => {
    await paidOrder(ids.b, 'EB-ISO-1', 'res_01', ['bag_01'], 1);
    await paidOrder(ids.c, 'EB-ISO-2', 'res_06', ['bag_06'], 1);
    const db = app.get<Connection>(getConnectionToken());
    await db.collection('accountstates').updateOne({ _id: ids.c as never }, { $set: { favorites: ['restaurant:res_06'] } }, { upsert: true });
    const b = reasonsByBag(await feed('b', '?limit=20').expect(200));
    const c = reasonsByBag(await feed('c', '?limit=20').expect(200));
    expect(b.get('bag_01')).toContain('ordered_bag');
    expect(b.get('bag_06')).not.toContain('ordered_bag');
    expect(b.get('bag_06')).not.toContain('favorite_restaurant');
    expect(c.get('bag_06')).toEqual(expect.arrayContaining(['ordered_bag', 'favorite_restaurant', 'ordered_restaurant']));
    expect(c.get('bag_01')).not.toContain('ordered_bag');
    expect(c.get('bag_01')).not.toContain('ordered_restaurant');
  });

  it('API response shape (sample)', async () => {
    await giveHistories();
    const res = await feed('a', '?limit=2').expect(200);
    expect(res.body).toMatchObject({ algoVersion: 'feed-rules-0.4', mode: 'personalized', considered: 7, safety: { applied: false, avoid: [] } });
    expect(res.body.requestId).toMatch(/^rec_/);
    expect(res.body.items).toHaveLength(2);
    expect(res.body.items[0]).toEqual({
      rank: 1, bagId: expect.any(String), restaurantId: expect.any(String), restaurantName: expect.any(String), name: expect.any(String),
      price: expect.any(Number), originalPrice: expect.any(Number), discountPercent: expect.any(Number), left: expect.any(Number), pickupLabel: expect.any(String),
      art: expect.any(String), score: expect.any(Number), reasons: expect.any(Array), impressionId: expect.stringMatching(/^personalized_feed:rec_/), impressionToken: expect.stringMatching(/^[\w-]+\.[\w-]+$/),
    });
  });

  it('COLD START: a user with no history (or no preferences document) still gets a list, labelled as such', async () => {
    const res = await feed('c').expect(200);
    expect(res.body).toMatchObject({ mode: 'cold_start', taste: null });
    expect(res.body.items.length).toBeGreaterThan(0);
    expect(res.body.items.every((i: { reasons: string[] }) => i.reasons.includes('cold_start') || i.reasons.includes('explore'))).toBe(true);
    expect(await model<PreferenceDoc>(AiModels.Preference).countDocuments({ _id: ids.c as never })).toBe(1); // only the (empty) derived cache is stored
    const cache = await model<PreferenceDoc>(AiModels.Preference).findById(ids.c).lean();
    expect(cache?.taste).toBeNull();
  });

  it('HARD RULES: sold-out, out-of-window and restaurant-less bags are never listed; a rice lover is not shown a bag that has run out', async () => {
    await giveHistories();
    await bags().updateOne({ _id: 'bag_01' as never }, { $set: { left: 0 } }); // the favourite sells out
    await bags().updateOne({ _id: 'bag_02' as never }, { $set: { pickupWindow: { label: '16:00 – 17:00', start: '16:00', end: '17:00' } } }); // window over at 18:00
    await bags().insertOne({ _id: 'bag_orphan' as never, restaurantId: 'res_missing', name: 'Túi mồ côi', price: 10000, originalPrice: 20000, left: 5, contents: [], allergens: {}, categoryTags: ['RICE'] });
    const res = await feed('a', '?limit=20').expect(200);
    const listed = order(res);
    for (const gone of ['bag_01', 'bag_02', 'bag_07', 'bag_orphan']) expect(listed).not.toContain(gone);
    expect(res.body.items.every((i: { left: number }) => i.left > 0)).toBe(true);
    expect(res.body.considered).toBe(res.body.items.length);
  });

  it('SAFETY: the request\'s allergens are enforced by the AI service\'s filter and history cannot override them', async () => {
    await giveHistories();
    const res = await feed('a', '?avoid=PEANUT&limit=20').expect(200);
    for (const unsafe of PEANUT_FLAG) expect(order(res)).not.toContain(unsafe); // A loves rice, yet no rice bag whose data does not settle "no peanut"
    expect(order(res).sort()).toEqual(['bag_04', 'bag_06']);
    expect(res.body.safety).toEqual({ applied: true, avoid: ['PEANUT'] });
    const call = aiCalls.find((c) => c.path === '/filter' && (c.body.constraints?.avoid ?? []).length > 0)!;
    expect(call.key).toBe(KEY);
    expect(call.body.constraints).toMatchObject({ avoid: ['PEANUT'], kinds: { PEANUT: 'allergy' } }); // strict kind: unknown composition is not "safe"
  });

  it('SAFETY: when the safety check cannot answer, nothing is recommended and nothing is recorded (fail closed)', async () => {
    await giveHistories();
    aiDown = true;
    const res = await feed('a', '?avoid=PEANUT').expect(502);
    expect(res.body).toMatchObject({ code: 'recommendations_unavailable' });
    expect(await impressions().countDocuments()).toBe(0);
    await feed('a').expect(200); // a request that names no allergen does not need the service
  });

  it('SAFETY: an unknown avoid item and malformed numbers are refused', async () => {
    await feed('a', '?avoid=PEANUTS').expect(400);
    await feed('a', '?limit=0').expect(400);
    await feed('a', '?maxPrice=abc').expect(400);
    expect(await impressions().countDocuments()).toBe(0);
  });

  it('BUDGET: this request\'s maxPrice is a hard limit that history cannot override', async () => {
    await giveHistories();
    const res = await feed('a', '?maxPrice=40000&limit=20').expect(200);
    expect(res.body.items.length).toBeGreaterThan(0);
    expect(res.body.items.every((i: { price: number }) => i.price <= 40000)).toBe(true);
    expect(order(res)).not.toContain('bag_01'); // 45 000, the rice lover's favourite
  });

  it('IMPRESSIONS: fetching the feed records nothing, however often it is fetched, and never changes a score', async () => {
    await giveHistories();
    const scores = (r: { body: { items: { bagId: string; score: number }[] } }) => r.body.items.map((i) => [i.bagId, i.score]);
    const first = await feed('a', '?limit=6').expect(200);
    const second = await feed('a', '?limit=6').expect(200);
    const third = await feed('a', '?limit=20').expect(200);
    expect(await impressions().countDocuments()).toBe(0);
    expect(scores(second)).toEqual(scores(first));
    const byBag = new Map(third.body.items.map((i: { bagId: string; score: number }) => [i.bagId, i.score]));
    for (const [bagId, score] of scores(first)) expect(byBag.get(bagId)).toBe(score); // unseen bags are never pushed down by being fetched
  });

  it('IMPRESSIONS: only the cards reported as rendered are recorded, linked to user, bag, request and impressionId', async () => {
    await giveHistories();
    const res = await feed('a', '?limit=6').expect(200);
    const shown = res.body.items.slice(0, 3); // the collapsed Home shows three
    const reported = await report('a', shown.map((i: { impressionToken: string }) => i.impressionToken)).expect(200);
    expect(reported.body).toMatchObject({ recorded: 3, rejected: 0 });
    expect(reported.body.items.map((i: { impressionId: string }) => i.impressionId)).toEqual(shown.map((i: { impressionId: string }) => i.impressionId));

    const rows = await impressions().find().sort({ position: 1 }).lean();
    expect(rows.map((r) => r.bagId)).toEqual(shown.map((i: { bagId: string }) => i.bagId)); // the other three were fetched, never shown
    for (const [i, row] of rows.entries()) {
      expect(row).toMatchObject({ userId: ids.a, surface: 'personalized_feed', requestId: res.body.requestId, algoVersion: 'feed-rules-0.4', orderId: null, clickedAt: null, position: shown[i].rank });
      expect(row._id).toBe(shown[i].impressionId);
      expect(row.reasonCodes).toEqual(shown[i].reasons);
    }
    expect(JSON.stringify(rows)).not.toMatch(/dị ứng|PEANUT/);

    // a tap on a reported card is credited; a tap on one that was never shown is refused
    const tapped = shown[0];
    const ok = await track('a', [ev('BAG_VIEWED', tapped.bagId, { ref: { impressionId: tapped.impressionId } })]).expect(200);
    expect(ok.body.accepted).toBe(1);
    expect((await impressions().findById(tapped.impressionId).lean())!.clickedAt).toBeInstanceOf(Date);
    const unseen = res.body.items[4];
    const refused = await track('a', [ev('BAG_VIEWED', unseen.bagId, { ref: { impressionId: unseen.impressionId } })]).expect(200);
    expect(refused.body).toMatchObject({ accepted: 0, rejected: [{ reason: 'unknown_impression' }] });
  });

  it('IMPRESSIONS: re-rendering, coming back from a bag and "Xem tất cả" record each sighting once', async () => {
    await giveHistories();
    const tokens = (r: { body: { items: { impressionToken: string }[] } }, from: number, to: number) => r.body.items.slice(from, to).map((i) => i.impressionToken);
    const first = await feed('a', '?limit=6').expect(200);

    expect((await report('a', tokens(first, 0, 3)).expect(200)).body.recorded).toBe(3); // collapsed
    expect((await report('a', tokens(first, 0, 3)).expect(200)).body.recorded).toBe(0); // re-render: same sighting
    expect(await impressions().countDocuments()).toBe(3);

    const expanded = await report('a', tokens(first, 0, 6)).expect(200); // "Xem tất cả": only the three new cards are new
    expect(expanded.body.recorded).toBe(3);
    expect(expanded.body.items).toHaveLength(6);
    expect(await impressions().countDocuments()).toBe(6);

    // open a bag and come back: Home fetches a NEW feed (new requestId); the bags it already showed are not recorded again
    const back = await feed('a', '?limit=6').expect(200);
    expect(back.body.requestId).not.toBe(first.body.requestId);
    const knownBags = new Set(first.body.items.map((i: { bagId: string }) => i.bagId));
    const brandNew = back.body.items.slice(0, 3).filter((i: { bagId: string }) => !knownBags.has(i.bagId)).length;
    const again = await report('a', tokens(back, 0, 3)).expect(200);
    expect(again.body.recorded).toBe(brandNew);
    expect(await impressions().countDocuments()).toBe(6 + brandNew);
    // every id handed back for a tap exists (the stored one for a bag already shown, not the new request's unstored one)
    expect(again.body.items).toHaveLength(3);
    for (const item of again.body.items as { impressionId: string }[]) expect(await impressions().findById(item.impressionId).lean()).not.toBeNull();

    // much later the same bags on screen ARE a new sighting
    await impressions().updateMany({}, { $set: { shownAt: new Date(NOW.getTime() - 2 * 3_600_000) } });
    const later = await feed('a', '?limit=6').expect(200);
    expect((await report('a', tokens(later, 0, 3)).expect(200)).body.recorded).toBe(3);
    expect(await impressions().countDocuments()).toBe(6 + brandNew + 3);
  });

  it('IMPRESSIONS: forged, foreign, repeated and malformed tokens record nothing', async () => {
    await giveHistories();
    const a = await feed('a', '?limit=3').expect(200);
    const b = await feed('b', '?limit=3').expect(200);
    const [mine] = a.body.items.map((i: { impressionToken: string }) => i.impressionToken);
    const [body, sig] = mine.split('.');
    const forged = `${Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url').toString()), bagId: 'bag_08' })).toString('base64url')}.${sig}`;

    const res = await report('a', [b.body.items[0].impressionToken, forged, 'garbage', 42, null, mine, mine]).expect(200);
    expect(res.body).toMatchObject({ recorded: 1, rejected: 6 });
    expect(await impressions().find().lean().then((rows) => rows.map((r) => [r.userId, r.bagId]))).toEqual([[ids.a, a.body.items[0].bagId]]);
    await http().post('/api/ai-data/recommendations/impressions').send({ tokens: [mine] }).expect(401);
    await report('a', Array.from({ length: 21 }, () => mine)).expect(400);
  });

  it('IMPRESSIONS: a failure while recording never breaks the call and is not claimed as stored', async () => {
    await giveHistories();
    const res = await feed('a').expect(200);
    vi.spyOn(impressions(), 'bulkWrite').mockRejectedValueOnce(new Error('write failed'));
    const reported = await report('a', [res.body.items[0].impressionToken]).expect(200);
    expect(reported.body).toMatchObject({ recorded: 0, items: [] });
    expect(await impressions().countDocuments()).toBe(0);
  });

  it('REPETITION: only cards that were really shown score lower next time; the others keep their score', async () => {
    await giveHistories();
    const first = await feed('a', '?limit=6').expect(200);
    const top = first.body.items[0];
    const untouched = first.body.items[1];
    await report('a', [top.impressionToken]).expect(200);
    const next = await feed('a', '?limit=20').expect(200);
    const score = new Map<string, number>(next.body.items.map((i: { bagId: string; score: number }) => [i.bagId, i.score]));
    expect(score.get(top.bagId)!).toBeLessThan(top.score); // shown: penalised
    expect(score.get(untouched.bagId)).toBe(untouched.score); // only fetched: unchanged
  });

  it('EXPLORATION: one slot is kept for a bag outside the top of the ranking', async () => {
    await giveHistories();
    const first = await feed('a', '?limit=4').expect(200);
    const explored = first.body.items.filter((i: { reasons: string[] }) => i.reasons.includes('explore'));
    expect(explored).toHaveLength(1);
    expect(explored[0].rank).toBe(4);
  });

  it('THIN: a customer with one or two signals gets an honest cold start, not a profile built on a single view', async () => {
    await track('c', [ev('BAG_VIEWED', 'bag_06')]).expect(200); // one view of a dessert
    const res = await feed('c', '?limit=10').expect(200);
    expect(res.body).toMatchObject({ mode: 'cold_start', taste: null });
    for (const item of res.body.items as { reasons: string[] }[]) expect(item.reasons).not.toContain('taste_match');
    const stored = await model<PreferenceDoc>(AiModels.Preference).findById(ids.c).lean();
    expect(Object.keys(stored?.taste?.categoryScores ?? {})).not.toContain('VEGETARIAN'); // a dessert is not a diet
  });

  it('PREFERENCES ARE PER CUSTOMER: two customers\' stored preferences differ, are keyed by their own id and share nothing', async () => {
    await track('b', [ev('BAG_VIEWED', 'bag_01'), ev('BAG_VIEWED', 'bag_02'), ev('ADDED_TO_CART', 'bag_03', { props: { quantity: 1 } })]).expect(200); // rice
    await track('c', [ev('BAG_VIEWED', 'bag_06'), ev('BAG_VIEWED', 'bag_06'), ev('ADDED_TO_CART', 'bag_06', { props: { quantity: 1 } })]).expect(200); // dessert
    const [b, c] = [await feed('b', '?limit=10').expect(200), await feed('c', '?limit=10').expect(200)];
    const prefs = model<PreferenceDoc>(AiModels.Preference);
    const [pb, pc] = [await prefs.findById(ids.b).lean(), await prefs.findById(ids.c).lean()];
    expect(pb?.taste?.categoryScores).toHaveProperty('RICE');
    expect(pb?.taste?.categoryScores).not.toHaveProperty('DESSERT');
    expect(pc?.taste?.categoryScores).toHaveProperty('DESSERT');
    expect(pc?.taste?.categoryScores).not.toHaveProperty('RICE');
    expect(pb?.taste?.topRestaurantIds).not.toEqual(pc?.taste?.topRestaurantIds);
    expect(order(b)).not.toEqual(order(c));
    expect(await prefs.countDocuments({ _id: { $in: [ids.b, ids.c] } })).toBe(2);
  });

  it('FRESHNESS: an event or a paid order that arrives after the taste was computed is used by the next feed (no waiting for the 6 hour cache)', async () => {
    await track('b', [ev('BAG_VIEWED', 'bag_01'), ev('BAG_VIEWED', 'bag_02'), ev('BAG_VIEWED', 'bag_03')]).expect(200);
    const first = await feed('b', '?limit=10').expect(200);
    expect(first.body.taste.signalCount).toBe(3);
    expect((await feed('b', '?limit=10').expect(200)).body.taste.signalCount).toBe(3); // nothing new: the stored taste is reused

    // the new events arrive after the taste was computed (the test clock is fixed, so say so explicitly)
    await track('b', [ev('BAG_VIEWED', 'bag_08'), ev('ADDED_TO_CART', 'bag_03', { props: { quantity: 1 } })]).expect(200);
    await model<UserEventDoc>(AiModels.UserEvent).updateMany({ userId: ids.b }, { $set: { receivedAt: new Date(NOW.getTime() + 60_000) } });
    expect((await feed('b', '?limit=10').expect(200)).body.taste.signalCount).toBe(5);

    // a newly paid order does the same (payment times are stored as Vietnam-time text)
    const at = toBusinessIso(new Date(NOW.getTime() + 120_000));
    await model<Record<string, unknown>>(DbModels.Order).collection.insertOne({
      _id: 'EB-FRESH-1', orderCode: 'EB-FRESH-1', userId: ids.b, status: 'paid', restaurantId: 'res_01', statusHistory: { placed: at, paid: at }, createdAt: at, items: [{ foodBagId: 'bag_01', quantity: 1 }],
    } as never);
    expect((await feed('b', '?limit=10').expect(200)).body.taste.signalCount).toBe(6);
    // and a cancelled one does not
    const later = toBusinessIso(new Date(NOW.getTime() + 180_000));
    await model<Record<string, unknown>>(DbModels.Order).collection.insertOne({
      _id: 'EB-FRESH-2', orderCode: 'EB-FRESH-2', userId: ids.b, status: 'cancelled', restaurantId: 'res_01', statusHistory: { placed: later, paid: later }, createdAt: later, items: [{ foodBagId: 'bag_02', quantity: 1 }],
    } as never);
    expect((await feed('b', '?limit=10').expect(200)).body.taste.signalCount).toBe(6);
  });

  it('CONSTRAINTS ARE NOT TASTES: avoid / budget filter this request only and never become a preference', async () => {
    const before = await feed('c', '?limit=10').expect(200);
    expect(before.body.mode).toBe('cold_start');
    const constrained = await feed('c', '?limit=20&avoid=PEANUT&maxPrice=40000').expect(200);
    expect(constrained.body.items.length).toBeGreaterThan(0);
    for (const item of constrained.body.items as { bagId: string; price: number }[]) {
      expect(PEANUT_FLAG).not.toContain(item.bagId);
      expect(item.price).toBeLessThanOrEqual(40000);
    }
    const stored = await model<PreferenceDoc>(AiModels.Preference).findById(ids.c).lean();
    expect(JSON.stringify(stored ?? {})).not.toMatch(/PEANUT|avoid|maxPrice|40000/);
    expect(stored?.taste ?? null).toBeNull();
    const after = await feed('c', '?limit=10').expect(200);
    expect(order(after)).toEqual(order(before)); // the earlier constrained request left no trace
    expect(after.body.mode).toBe('cold_start');
  });

  it('CONSENT (open decision): when the switch is on and the user has not consented, the list is not personalized and no history is read', async () => {
    await giveHistories();
    process.env.AI_EVENTS_REQUIRE_CONSENT = 'true';
    const res = await feed('a').expect(200);
    expect(res.body).toMatchObject({ mode: 'cold_start', taste: null });
  });
});
