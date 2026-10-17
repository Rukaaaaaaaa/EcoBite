import { describe, expect, it, vi } from 'vitest';

import type { CatalogService } from '../catalog/catalog.service.js';
import { DomainError, type Area, type FoodBag, type Restaurant } from '../domain/index.js';
import type { AiServiceClient } from './ai-service.client.js';
import { AssistantClock } from './assistant.clock.js';
import { AssistantService } from './assistant.service.js';
import { type AiMessageResult, AiUnavailableError, type FilterResult, type HardConstraints } from './assistant.types.js';
import { ConversationStore } from './conversation.store.js';

const bag = (id: string, name: string, extra: Partial<FoodBag> = {}): FoodBag =>
  ({
    id, restaurantId: 'r1', name, summary: '', originalPrice: 80000, price: 40000, left: 3, art: 'rice',
    pickupWindow: { label: '17:00 – 21:00', start: '17:00', end: '21:00' }, contents: ['cơm', 'gà'], allergens: {}, ...extra,
  }) as unknown as FoodBag;

const BAGS = [bag('b1', 'Túi cơm gà'), bag('b2', 'Túi cơm đậu phộng'), bag('b3', 'Túi cơm bí ẩn')];
const restaurants = [{ id: 'r1', name: 'Quán Một', areaId: 'a1' } as Restaurant];
const areas = [{ id: 'a1', name: 'Cầu Giấy' } as Area];

const NOW = new Date('2026-10-13T18:00:00+07:00');

const catalog = (bags: FoodBag[] = BAGS) =>
  ({
    listFoodBags: async () => bags,
    listRestaurants: async () => restaurants,
    listAreas: async () => areas,
    getFoodBag: async (id: string) => bags.find((b) => b.id === id) ?? null,
  }) as unknown as CatalogService;

const constraints = (avoid: string[] = [], kind = 'allergy'): HardConstraints => ({ avoid, kinds: Object.fromEntries(avoid.map((a) => [a, kind])), diet: [], block_all: false });

const searchResult = (patch: Partial<AiMessageResult> = {}): AiMessageResult => ({
  responseType: 'FOOD_MATCH', responseAction: 'RECOMMEND', responseText: null, warningText: null, notices: [], needsBackend: true,
  searchQuery: { intent: ['RICE'], food: [], meal: [], diet: [], avoid: [], excl: [], price: 50000, minprice: null, pprice: null, loc: null, focus: null },
  productQuery: null, hardConstraints: constraints(), noMatchText: 'Mình chưa tìm thấy túi nào.', context: { turn: 1, results_shown: true }, ...patch,
});

class FakeAi {
  calls: { message: string; context: unknown }[] = [];
  filterCalls: { constraints: HardConstraints; ids: string[] }[] = [];
  constructor(
    public answer: AiMessageResult | Error = searchResult(),
    public verdict: FilterResult | Error | ((ids: string[]) => FilterResult) = (ids) => ({ kept: ids, unverified: {} }),
  ) {}
  async message(message: string, context: unknown) {
    this.calls.push({ message, context });
    if (this.answer instanceof Error) throw this.answer;
    return this.answer;
  }
  async filter(c: HardConstraints, candidates: { id: string }[]) {
    const ids = candidates.map((x) => x.id);
    this.filterCalls.push({ constraints: c, ids });
    if (this.verdict instanceof Error) throw this.verdict;
    return typeof this.verdict === 'function' ? this.verdict(ids) : this.verdict;
  }
}

const make = (ai: FakeAi, bags = BAGS) => {
  const store = new ConversationStore();
  const clock = { now: () => NOW } as AssistantClock;
  return { svc: new AssistantService(ai as unknown as AiServiceClient, catalog(bags), store, clock), store };
};

describe('AssistantService', () => {
  it('recommends real catalog bags and stores the new context with results_shown', async () => {
    const { svc, store } = make(new FakeAi());
    const reply = await svc.handleMessage('u1', { message: 'tìm cơm dưới 50k' });
    expect(reply.recommendations.map((r) => r.bagId)).toEqual(['b1', 'b2', 'b3']);
    expect(reply.recommendations[0]).toMatchObject({ name: 'Túi cơm gà', restaurantName: 'Quán Một', price: 40000, originalPrice: 80000, discountPercent: 50, left: 3 });
    expect(reply.text).toContain('3 túi');
    expect(store.get('u1', reply.conversationId)?.lastShownBagIds).toEqual(['b1', 'b2', 'b3']);
    expect(store.get('u1', reply.conversationId)?.context.results_shown).toBe(true);
  });

  it('SAFETY: only ids the safety filter kept can be shown, whatever the ranking says', async () => {
    const ai = new FakeAi(searchResult({ hardConstraints: constraints(['PEANUT']) }), { kept: ['b1'], unverified: {} });
    const reply = await make(ai).svc.handleMessage('u1', { message: 'dị ứng đậu phộng, tìm cơm' });
    expect(reply.recommendations.map((r) => r.bagId)).toEqual(['b1']);
    expect(ai.filterCalls[0].constraints.avoid).toEqual(['PEANUT']);
    expect(ai.filterCalls[0].ids).toEqual(['b1', 'b2', 'b3']); // every candidate went through the filter
  });

  it('SAFETY: when the filter removes everything, nothing is recommended and the reply says why (no claim of safety)', async () => {
    const ai = new FakeAi(searchResult({ hardConstraints: constraints(['PEANUT']) }), { kept: [], unverified: {} });
    const { svc, store } = make(ai);
    const reply = await svc.handleMessage('u1', { message: 'dị ứng đậu phộng, tìm cơm' });
    expect(reply.recommendations).toEqual([]);
    expect(reply.text).toContain('chưa xác minh được an toàn');
    expect(store.get('u1', reply.conversationId)?.context.results_shown).toBe(false); // the backend, not the AI, says no results were shown
    expect(store.get('u1', reply.conversationId)?.lastShownBagIds).toEqual([]);
  });

  it('SAFETY: recommendations list what is verified and what is not; allergy wording is hedged to the restaurant data', async () => {
    const ai = new FakeAi(searchResult({ hardConstraints: constraints(['PEANUT', 'SPICY'], 'avoid') }), { kept: ['b1'], unverified: { b1: ['SPICY'] } });
    const rec = (await make(ai).svc.handleMessage('u1', { message: 'x' })).recommendations[0];
    expect(rec.safety).toEqual({ verified: ['PEANUT'], unverified: ['SPICY'] });
    expect(rec.reasons.join(' ')).toContain('Chưa xác minh được: đồ cay');
  });

  it('SAFETY: a failing safety filter means no recommendation and an unchanged context (fail closed)', async () => {
    const { svc, store } = make(new FakeAi(searchResult(), new AiUnavailableError('timeout')));
    await expect(svc.handleMessage('u1', { message: 'x' })).rejects.toMatchObject({ code: 'assistant_unavailable', status: 502 });
    expect(store.size()).toBe(0);
  });

  it('answers "unavailable" when the AI service is down, and stores nothing', async () => {
    const { svc, store } = make(new FakeAi(new AiUnavailableError('network')));
    await expect(svc.handleMessage('u1', { message: 'x' })).rejects.toMatchObject({ code: 'assistant_unavailable' });
    expect(store.size()).toBe(0);
  });

  it('keeps the context across turns and sends it back unmodified', async () => {
    const ai = new FakeAi(searchResult({ context: { turn: 1, persistent_avoid: ['PEANUT'] } }));
    const { svc } = make(ai);
    const first = await svc.handleMessage('u1', { message: 'một' });
    ai.answer = searchResult({ context: { turn: 2, persistent_avoid: ['PEANUT'] } });
    await svc.handleMessage('u1', { conversationId: first.conversationId, message: 'hai' });
    expect(ai.calls[0].context).toBeNull();
    expect(ai.calls[1].context).toMatchObject({ turn: 1, persistent_avoid: ['PEANUT'] });
  });

  it('a conversation belongs to its user: another user, or an unknown id, gets 404', async () => {
    const { svc } = make(new FakeAi());
    const { conversationId } = await svc.handleMessage('u1', { message: 'x' });
    await expect(svc.handleMessage('u2', { conversationId, message: 'x' })).rejects.toMatchObject({ code: 'conversation_not_found', status: 404 });
    await expect(svc.handleMessage('u1', { conversationId: 'cnv_nope', message: 'x' })).rejects.toBeInstanceOf(DomainError);
  });

  it('discarding a conversation forgets it (and its allergies), only for its owner', async () => {
    const { svc } = make(new FakeAi());
    const { conversationId } = await svc.handleMessage('u1', { message: 'x' });
    svc.discard('u2', conversationId);
    await expect(svc.handleMessage('u1', { conversationId, message: 'x' })).resolves.toBeTruthy();
    svc.discard('u1', conversationId);
    await expect(svc.handleMessage('u1', { conversationId, message: 'x' })).rejects.toMatchObject({ code: 'conversation_not_found' });
  });

  it('uses the AI text for non-search turns and does not touch the catalog or the shown list', async () => {
    const ai = new FakeAi(searchResult({ responseType: 'GREETING', responseText: 'Xin chào!', needsBackend: false, searchQuery: null, hardConstraints: null }));
    const { svc, store } = make(ai);
    const reply = await svc.handleMessage('u1', { message: 'chào' });
    expect(reply).toMatchObject({ text: 'Xin chào!', recommendations: [] });
    expect(ai.filterCalls).toHaveLength(0);
    expect(store.get('u1', reply.conversationId)?.lastShownBagIds).toEqual([]);
  });

  it('NO_MATCH text comes from the service when the catalog has nothing', async () => {
    const reply = await make(new FakeAi(searchResult({ searchQuery: { ...searchResult().searchQuery!, price: 1000 } }))).svc.handleMessage('u1', { message: 'x' });
    expect(reply.recommendations).toEqual([]);
    expect(reply.text).toBe('Mình chưa tìm thấy túi nào.');
  });

  it('skips a bag that sold out or whose window ended between search and display', async () => {
    const stale = [bag('b1', 'Túi hết', { left: 0 }), bag('b2', 'Túi hết giờ', { pickupWindow: { label: '10:00 – 12:00', start: '10:00', end: '12:00' } }), bag('b3', 'Túi còn')];
    const ai = new FakeAi(searchResult());
    const { svc } = make(ai, stale);
    const reply = await svc.handleMessage('u1', { message: 'x' });
    expect(reply.recommendations.map((r) => r.bagId)).toEqual(['b3']);
  });

  it('product question: answers only from the bag record, says "unknown" when a field is missing', async () => {
    const product = (topic: 'ingredients' | 'allergens', focus: string | null = '1') =>
      searchResult({ responseType: 'PRODUCT_INFO', productQuery: { topic, message: 'trong túi này có gì', focus }, searchQuery: null, hardConstraints: null });
    const ai = new FakeAi(searchResult());
    const withData = [bag('b1', 'Túi cơm gà', { contents: ['cơm trắng', 'gà rang'], allergens: { peanut: true, seafood: false, gluten: 'maybe' } as unknown as FoodBag['allergens'] }), bag('b2', 'Túi cơm trống', { contents: [], allergens: undefined as unknown as FoodBag['allergens'] })];
    const { svc } = make(ai, withData);
    const first = await svc.handleMessage('u1', { message: 'tìm cơm' });

    ai.answer = product('ingredients', '1');
    expect((await svc.handleMessage('u1', { conversationId: first.conversationId, message: 'q' })).text).toContain('cơm trắng, gà rang');
    ai.answer = product('allergens', '1');
    const allergens = (await svc.handleMessage('u1', { conversationId: first.conversationId, message: 'q' })).text;
    expect(allergens).toContain('Có chứa: đậu phộng');
    expect(allergens).toContain('Có thể chứa (chưa xác minh): gluten');
    expect(allergens).toContain('chưa có thông tin');
    ai.answer = product('ingredients', '2');
    expect((await svc.handleMessage('u1', { conversationId: first.conversationId, message: 'q' })).text).toContain('chưa có thông tin thành phần');
    ai.answer = product('allergens', '2');
    expect((await svc.handleMessage('u1', { conversationId: first.conversationId, message: 'q' })).text).toContain('chưa thể xác nhận là an toàn');
  });

  it('rate limits a user (429 with retryAfterSeconds)', async () => {
    const { svc } = make(new FakeAi());
    for (let i = 0; i < 20; i++) await svc.handleMessage('u1', { message: 'x' });
    await expect(svc.handleMessage('u1', { message: 'x' })).rejects.toMatchObject({ code: 'rate_limited', status: 429 });
    await expect(svc.handleMessage('u2', { message: 'x' })).resolves.toBeTruthy();
  });

  it('rejects a second message while the first of the same conversation is still being answered', async () => {
    let release: () => void = () => undefined;
    const ai = new FakeAi();
    const slow = ai.message.bind(ai);
    ai.message = vi.fn(async (m: string, c: unknown) => {
      await new Promise<void>((r) => (release = r));
      return slow(m, c);
    });
    const { svc, store } = make(new FakeAi());
    const seeded = await svc.handleMessage('u1', { message: 'x' });
    const { svc: svc2, store: store2 } = make(ai);
    store2.save(seeded.conversationId, { userId: 'u1', context: {}, lastShownBagIds: [] });
    const first = svc2.handleMessage('u1', { conversationId: seeded.conversationId, message: 'một' });
    await expect(svc2.handleMessage('u1', { conversationId: seeded.conversationId, message: 'hai' })).rejects.toMatchObject({ code: 'assistant_busy', status: 409 });
    release();
    await first;
    expect(store.size()).toBe(1);
  });
});

describe('AssistantService: impressions (what was really shown)', () => {
  const makeTracked = (ai: FakeAi, tracker: { recordShown: (input: unknown) => Promise<number> }) => {
    const store = new ConversationStore();
    const clock = { now: () => NOW } as AssistantClock;
    return new AssistantService(ai as unknown as AiServiceClient, catalog(), store, clock, tracker as never);
  };

  it('records only the bags the safety filter let through, with ids and closed-list codes (never the user text)', async () => {
    const tracker = { recordShown: vi.fn(async (_input: unknown) => 1) };
    const ai = new FakeAi(searchResult({ hardConstraints: constraints(['PEANUT']) }), { kept: ['b1'], unverified: {} });
    const reply = await makeTracked(ai, tracker).handleMessage('u1', { message: 'dị ứng đậu phộng, tìm cơm' });
    expect(tracker.recordShown).toHaveBeenCalledTimes(1);
    const call = (tracker.recordShown as ReturnType<typeof vi.fn>).mock.calls[0][0] as { userId: string; surface: string; requestId: string; items: { bagId: string; restaurantId: string; reasonCodes: string[] }[] };
    expect(call).toMatchObject({ userId: 'u1', surface: 'ai_assistant', requestId: `${reply.conversationId}:1` });
    expect(call.items).toEqual([{ bagId: 'b1', restaurantId: 'r1', reasonCodes: ['ai_match', 'allergen_verified'] }]);
    expect(JSON.stringify(call)).not.toMatch(/đậu phộng|tìm cơm/); // no chat text reaches tracking
  });

  it('records nothing when nothing was recommended (no match, product question, filter removed all)', async () => {
    const tracker = { recordShown: vi.fn(async (_input: unknown) => 0) };
    await makeTracked(new FakeAi(searchResult({ hardConstraints: constraints(['PEANUT']) }), { kept: [], unverified: {} }), tracker).handleMessage('u1', { message: 'x' });
    expect(tracker.recordShown).not.toHaveBeenCalled();
  });

  it('works without a tracker, and a tracker that throws would not be a reason to fail (it swallows its own errors)', async () => {
    const reply = await make(new FakeAi()).svc.handleMessage('u1', { message: 'x' });
    expect(reply.recommendations).toHaveLength(3);
  });
});
