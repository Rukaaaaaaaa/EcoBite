import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { INestApplication } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import type { Model } from 'mongoose';
import request from 'supertest';
import type { App } from 'supertest/types.js';

import { AiModels } from '../src/ai-data/ai-data.constants.js';
import type { ImpressionDoc } from '../src/ai-data/ai-data.schemas.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { AssistantClock } from '../src/assistant/assistant.clock.js';
import { EmailCodeSender } from '../src/auth/email-code-sender.js';

/**
 * The assistant through the whole backend: HTTP + JWT + the real catalog (demo seed, in-memory MongoDB) + a fake AI service reached over real HTTP.
 * The fake only plays the AI's part of the contract (what to search, which constraints); the bags, prices, stock and the stored context are the backend's.
 * The real Python service is exercised separately (ai-assistant/tests/test_service.py) and by hand with PhoBERT.
 */
const KEY = 'e2e-ai-key';
const NOW = new Date(`${new Date().toISOString().slice(0, 10)}T11:00:00Z`); // 18:00 Vietnam: every seed bag window ends after this, except none

interface FakeCall { path: string; key: string | undefined; body: Record<string, unknown> }

const NO_MATCH = 'Mình chưa tìm thấy túi đồ ăn phù hợp với nhu cầu này trên EcoBite.';
const answer = (patch: Record<string, unknown>) => ({
  response_type: 'FOOD_MATCH', response_action: 'RECOMMEND', response_text: null, needs_backend: true, notices: [], warning_text: null,
  no_match_text: NO_MATCH, product_query: null, ...patch,
});
const query = (patch: Record<string, unknown>) => ({
  intent: [], food: [], meal: [], diet: [], avoid: [], excl: [], price: null, minprice: null, pprice: null, loc: null, focus: null, ...patch,
});

/** What the real AI service would answer for the sentences these tests use. */
function script(message: string, context: Record<string, unknown> | null) {
  const turn = Number(context?.turn ?? 0) + 1;
  const m = message.toLowerCase();
  const allergy = m.includes('đậu phộng');
  const avoid = allergy ? ['PEANUT'] : ((context?.persistent_avoid as string[] | undefined) ?? []);
  const hard = { avoid, kinds: Object.fromEntries(avoid.map((a) => [a, 'allergy'])), diet: [], block_all: false };
  const base = { turn, persistent_avoid: avoid };
  if (m.includes('chào')) return answer({ response_type: 'GREETING', response_text: 'Xin chào! Hôm nay bạn muốn ăn gì?', needs_backend: false, search_query: null, hard_constraints: null, context: base });
  if (m.includes('thành phần'))
    return answer({ response_type: 'PRODUCT_INFO', needs_backend: true, search_query: null, hard_constraints: null, product_query: { topic: 'ingredients', message, focus: '1' }, context: base });
  const search = m.includes('sushi') ? query({ food: ['sushi'] }) : m.includes('bún') ? query({ intent: ['NOODLES'], avoid }) : query({ intent: ['RICE'], price: m.includes('50k') ? 50000 : null, avoid });
  return answer({ search_query: search, hard_constraints: hard, context: { ...base, results_shown: true } });
}

/** The fake filter: like the real one, only a flag that is explicitly `false` verifies an allergen; `true`, "maybe" or missing never passes. */
function filter(constraints: { avoid: string[] }, candidates: { id: string; allergens?: Record<string, unknown> }[]) {
  const flag: Record<string, string> = { PEANUT: 'peanut' };
  const kept = candidates.filter((c) => constraints.avoid.every((a) => c.allergens?.[flag[a]] === false)).map((c) => c.id);
  return { kept, removed: [], unverified: {} };
}

describe('AI Assistant (e2e)', () => {
  let app: INestApplication<App>;
  let ai: Server;
  let token: string;
  const calls: FakeCall[] = [];
  /** Emails the app "sent": registration is two steps (details, then the emailed code). */
  const outbox: { email: string; code: string }[] = [];
  let aiDown = false;

  const http = () => request(app.getHttpServer());
  const send = (body: object, as = token) => http().post('/api/assistant/message').set('Authorization', `Bearer ${as}`).send(body);

  beforeAll(async () => {
    ai = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as Record<string, unknown>;
        calls.push({ path: req.url ?? '', key: req.headers['x-ai-key'] as string | undefined, body });
        if (aiDown || req.headers['x-ai-key'] !== KEY) {
          res.writeHead(aiDown ? 500 : 401).end('{}');
          return;
        }
        const out = req.url === '/filter'
          ? filter(body.constraints as { avoid: string[] }, body.candidates as { id: string }[])
          : script(String(body.message), body.context as Record<string, unknown> | null);
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(out));
      });
    });
    await new Promise<void>((resolve) => ai.listen(0, '127.0.0.1', resolve));
    process.env.AI_SERVICE_URL = `http://127.0.0.1:${(ai.address() as AddressInfo).port}`;
    process.env.AI_SERVICE_KEY = KEY;

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(EmailCodeSender).useValue({ send: async (email: string, code: string) => void outbox.push({ email, code }) })
      .overrideProvider(AssistantClock).useValue({ now: () => NOW })
      .compile();
    app = configureApp(moduleRef.createNestApplication()) as INestApplication<App>;
    await app.init();
    await http().post('/api/dev/seed/reset').expect(204);
    token = (await http().post('/api/auth/login').send({ identifier: 'duong.nguyen@email.com', password: 'EcoBite123' }).expect(200)).body.accessToken as string;
  });

  afterAll(async () => {
    await app?.close();
    await new Promise<void>((resolve) => ai?.close(() => resolve()));
    delete process.env.AI_SERVICE_URL;
    delete process.env.AI_SERVICE_KEY;
  });

  beforeEach(() => {
    calls.length = 0;
    aiDown = false;
  });

  it('needs a token', async () => {
    await http().post('/api/assistant/message').send({ message: 'chào' }).expect(401);
  });

  it('validates the message (1 to 500 characters, trimmed)', async () => {
    await send({ message: '' }).expect(400);
    await send({ message: '   ' }).expect(400);
    await send({ message: 'a'.repeat(501) }).expect(400);
    await send({}).expect(400);
    expect(calls).toHaveLength(0);
  });

  it('answers a non-search turn with the AI text and no search', async () => {
    const res = await send({ message: 'Chào bạn' }).expect(200);
    expect(res.body).toMatchObject({ action: 'RECOMMEND', text: 'Xin chào! Hôm nay bạn muốn ăn gì?', recommendations: [] });
    expect(res.body.conversationId).toMatch(/^cnv_/);
    expect(calls.map((c) => c.path)).toEqual(['/ai/message']);
    expect(calls[0].key).toBe(KEY);
  });

  it('recommends REAL bags from the catalog (name, restaurant, price, stock) and links them by id', async () => {
    const res = await send({ message: 'tìm cơm dưới 50k' }).expect(200);
    const recs = res.body.recommendations as { bagId: string; name: string; restaurantName: string; price: number; left: number }[];
    expect(recs.map((r) => r.bagId)).toEqual(['bag_01', 'bag_02', 'bag_08']);
    const detail = (await http().get('/api/food-bags/bag_01').expect(200)).body;
    expect(recs[0]).toMatchObject({ name: detail.name, price: detail.price, left: detail.left, restaurantName: 'Bếp Nhà Lá' });
    expect(recs.every((r) => r.price <= 50000)).toBe(true);
  });

  it('never recommends a sold-out bag, and says so honestly instead of inventing one', async () => {
    const res = await send({ message: 'tìm sushi' }).expect(200); // bag_07 is a sushi bag with left = 0
    expect(res.body.recommendations).toEqual([]);
    expect(res.body.text).toBe(NO_MATCH);
  });

  it('SAFETY: with a peanut allergy only bags whose data says "no peanut" are shown; "maybe" and "contains" never are', async () => {
    const res = await send({ message: 'Mình dị ứng đậu phộng, tìm cơm' }).expect(200);
    expect(res.body.recommendations).toEqual([]); // bag_01 and bag_02 contain peanut, bag_08 is "maybe"
    expect(res.body.text).toContain('chưa xác minh được an toàn');
    const filtered = calls.find((c) => c.path === '/filter')!;
    expect((filtered.body.constraints as { avoid: string[] }).avoid).toEqual(['PEANUT']);
    expect((filtered.body.candidates as { id: string }[]).length).toBeGreaterThan(0);

    const noodles = await send({ message: 'Mình dị ứng đậu phộng, tìm bún' }).expect(200);
    expect(noodles.body.recommendations.map((r: { bagId: string }) => r.bagId)).toEqual(['bag_04']);
    expect(noodles.body.recommendations[0].safety).toEqual({ verified: ['PEANUT'], unverified: [] });
  });

  it('keeps the allergy across turns of one conversation: the context goes back to the AI unmodified', async () => {
    const first = await send({ message: 'Mình dị ứng đậu phộng, tìm bún' }).expect(200);
    calls.length = 0;
    const second = await send({ conversationId: first.body.conversationId, message: 'tìm bún nữa' }).expect(200);
    expect(calls[0].body.context).toMatchObject({ turn: 1, persistent_avoid: ['PEANUT'] });
    expect(second.body.recommendations.map((r: { bagId: string }) => r.bagId)).toEqual(['bag_04']); // still filtered by the remembered allergy
  });

  it('IMPRESSIONS: only bags that passed the safety filter and were shown are recorded (ids and codes, never the user text)', async () => {
    const impressions = app.get<Model<ImpressionDoc>>(getModelToken(AiModels.Impression));
    await impressions.deleteMany({});
    await send({ message: 'Mình dị ứng đậu phộng, tìm cơm' }).expect(200); // the filter removes every rice bag: nothing is shown
    expect(await impressions.countDocuments()).toBe(0);

    const noodles = await send({ message: 'Mình dị ứng đậu phộng, tìm bún' }).expect(200);
    const shown = noodles.body.recommendations.map((r: { bagId: string }) => r.bagId);
    expect(shown).toEqual(['bag_04']);
    const rows = await impressions.find().lean();
    expect(rows.map((r) => r.bagId)).toEqual(shown);
    expect(rows[0]).toMatchObject({ surface: 'ai_assistant', requestId: `${noodles.body.conversationId}:1`, reasonCodes: ['ai_match', 'allergen_verified'], orderId: null });
    expect(JSON.stringify(rows)).not.toMatch(/đậu phộng|tìm bún/);

    // the same request recorded again (a replay) creates nothing new, and a failing AI service records nothing
    aiDown = true;
    await send({ message: 'tìm bún nữa' }).expect(502);
    expect(await impressions.countDocuments()).toBe(1);
  });

  it('answers a product question only from the catalog record', async () => {
    const first = await send({ message: 'tìm cơm dưới 50k' }).expect(200);
    const res = await send({ conversationId: first.body.conversationId, message: 'Trong túi đầu tiên có thành phần gì?' }).expect(200);
    const detail = (await http().get('/api/food-bags/bag_01').expect(200)).body as { contents: string[] };
    expect(res.body.text).toContain(detail.contents.join(', '));
    expect(res.body.recommendations).toEqual([]);
  });

  it('a conversation id belongs to its user (404 for anyone else) and can be discarded', async () => {
    const first = await send({ message: 'chào' }).expect(200);
    const registered = await http().post('/api/auth/register').send({ phone: '0987000111', email: 'other.assistant@email.com', password: 'Secret123' }).expect(201);
    const code = outbox.filter((m) => m.email === registered.body.email).at(-1)?.code;
    expect(code).toBeTruthy();
    const other = (await http().post('/api/auth/register/verify').send({ email: registered.body.email, code }).expect(200)).body.accessToken as string;
    expect(other).toBeTruthy(); // an undefined token would silently fall back to the default user inside `send`
    await send({ conversationId: first.body.conversationId, message: 'chào' }, other).expect(404);
    await http().delete(`/api/assistant/conversations/${first.body.conversationId}`).set('Authorization', `Bearer ${other}`).expect(204);
    await send({ conversationId: first.body.conversationId, message: 'chào' }).expect(200); // the stranger's delete did nothing
    await http().delete(`/api/assistant/conversations/${first.body.conversationId}`).set('Authorization', `Bearer ${token}`).expect(204);
    const gone = await send({ conversationId: first.body.conversationId, message: 'chào' }).expect(404);
    expect(gone.body.code).toBe('conversation_not_found');
  });

  it('fails closed with a generic 502 when the AI service is down, and shows nothing', async () => {
    aiDown = true;
    const res = await send({ message: 'tìm cơm' }).expect(502);
    expect(res.body).toMatchObject({ code: 'assistant_unavailable' });
    expect(JSON.stringify(res.body)).not.toContain('cơm'); // no user text in the error
  });
});
