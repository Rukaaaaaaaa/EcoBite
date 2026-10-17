import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { INestApplication } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import type { Model } from 'mongoose';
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
    const owners = await impressions().distinct('userId');
    expect(owners).toEqual([ids.b]);
  });

  it('PERSONALIZED: two users with different histories get different lists', async () => {
    await giveHistories();
    const a = await feed('a').expect(200);
    const b = await feed('b').expect(200);
    expect(a.body.mode).toBe('personalized');
    expect(b.body.mode).toBe('personalized');
    expect(a.body.taste.signalCount).toBe(3);
    expect(order(a).slice(0, 4).sort()).toEqual(['bag_01', 'bag_02', 'bag_03', 'bag_08']); // the rice lover's four rice bags come first
    expect(['bag_06', 'bag_04', 'bag_05']).toContain(order(b)[0]);
    expect(order(a)).not.toEqual(order(b));
    expect(a.body.items[0].reasons).toContain('taste_match');
    expect(a.body.items.every((i: { rank: number }, idx: number) => i.rank === idx + 1)).toBe(true);
    expect(a.body.safety).toEqual({ applied: false, avoid: [] }); // no safety claim without a request for it
    expect(aiCalls.filter((c) => c.path === '/filter' && (c.body.constraints?.avoid ?? []).length > 0)).toHaveLength(0);
  });

  it('API response shape (sample)', async () => {
    await giveHistories();
    const res = await feed('a', '?limit=2').expect(200);
    expect(res.body).toMatchObject({ algoVersion: 'feed-rules-0.1', mode: 'personalized', considered: 7, safety: { applied: false, avoid: [] } });
    expect(res.body.requestId).toMatch(/^rec_/);
    expect(res.body.items).toHaveLength(2);
    expect(res.body.items[0]).toEqual({
      rank: 1, bagId: expect.any(String), restaurantId: expect.any(String), restaurantName: expect.any(String), name: expect.any(String),
      price: expect.any(Number), originalPrice: expect.any(Number), discountPercent: expect.any(Number), left: expect.any(Number), pickupLabel: expect.any(String),
      art: expect.any(String), score: expect.any(Number), reasons: expect.any(Array), impressionId: expect.stringMatching(/^personalized_feed:rec_/),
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

  it('IMPRESSIONS: exactly the returned bags are recorded as personalized_feed, linked to this response', async () => {
    await giveHistories();
    const res = await feed('a', '?limit=4').expect(200);
    const rows = await impressions().find().sort({ position: 1 }).lean();
    expect(rows.map((r) => r.bagId)).toEqual(order(res));
    for (const [i, row] of rows.entries()) {
      expect(row).toMatchObject({ userId: ids.a, surface: 'personalized_feed', requestId: res.body.requestId, algoVersion: 'feed-rules-0.1', orderId: null, clickedAt: null });
      expect(row._id).toBe(res.body.items[i].impressionId);
      expect(row.reasonCodes).toEqual(res.body.items[i].reasons);
    }
    // the card the user taps reports back with that id: the impression is credited
    const tapped = res.body.items[0];
    const sent = await track('a', [ev('BAG_VIEWED', tapped.bagId, { ref: { impressionId: tapped.impressionId } })]).expect(200);
    expect(sent.body.accepted).toBe(1);
    expect((await impressions().findById(tapped.impressionId).lean())!.clickedAt).toBeInstanceOf(Date);
    expect(JSON.stringify(rows)).not.toMatch(/dị ứng|PEANUT/); // no allergen or text from the request is stored
  });

  it('IMPRESSIONS: a failure while recording never breaks the response', async () => {
    await giveHistories();
    vi.spyOn(impressions(), 'bulkWrite').mockRejectedValueOnce(new Error('write failed'));
    const res = await feed('a').expect(200);
    expect(res.body.items.length).toBeGreaterThan(0);
    expect(await impressions().countDocuments()).toBe(0);
  });

  it('REPETITION and EXPLORATION: a bag just shown scores lower next time, and one slot is kept for a bag outside the top', async () => {
    await giveHistories();
    const first = await feed('a', '?limit=4').expect(200);
    const explored = first.body.items.filter((i: { reasons: string[] }) => i.reasons.includes('explore'));
    expect(explored).toHaveLength(1);
    expect(explored[0].rank).toBe(4);
    const plain = await feed('a', '?limit=20').expect(200); // a longer list: where the explored bag would have ranked without exploration
    const second = new Map<string, number>(plain.body.items.map((i: { bagId: string; score: number }) => [i.bagId, i.score]));
    const top = first.body.items[0];
    expect(second.get(top.bagId)!).toBeLessThan(top.score); // shown 0 minutes ago: penalised
  });

  it('CONSENT (open decision): when the switch is on and the user has not consented, the list is not personalized and no history is read', async () => {
    await giveHistories();
    process.env.AI_EVENTS_REQUIRE_CONSENT = 'true';
    const res = await feed('a').expect(200);
    expect(res.body).toMatchObject({ mode: 'cold_start', taste: null });
  });
});
