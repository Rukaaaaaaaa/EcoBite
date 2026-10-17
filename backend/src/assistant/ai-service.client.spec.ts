import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AppConfig } from '../config/app.config.js';
import { AiServiceClient, parseAiMessage } from './ai-service.client.js';
import { AiUnavailableError } from './assistant.types.js';

const config = (ai: Partial<AppConfig['ai']> = {}) => ({ ai: { serviceUrl: 'http://ai.test', serviceKey: 'k', timeoutMs: 200, ...ai } }) as AppConfig;

const searchAnswer = (patch: Record<string, unknown> = {}) => ({
  response_type: 'FOOD_MATCH', response_action: 'RECOMMEND', response_text: null, needs_backend: true,
  search_query: { intent: ['RICE'], avoid: [], price: 50000 }, hard_constraints: { avoid: [], kinds: {}, diet: [], block_all: false },
  no_match_text: 'Không có', context: { state: {} }, ...patch,
});

const respond = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status }));

afterEach(() => vi.unstubAllGlobals());

describe('parseAiMessage', () => {
  it('reads a search answer', () => {
    const r = parseAiMessage(searchAnswer())!;
    expect(r.needsBackend).toBe(true);
    expect(r.searchQuery?.price).toBe(50000);
    expect(r.hardConstraints?.block_all).toBe(false);
  });
  it('refuses a search without readable constraints: it could show an unsafe bag', () => {
    expect(parseAiMessage(searchAnswer({ hard_constraints: null }))).toBeNull();
    expect(parseAiMessage(searchAnswer({ search_query: null }))).toBeNull();
    expect(parseAiMessage(searchAnswer({ hard_constraints: { avoid: 'PEANUT' } }))).toBeNull();
  });
  it('refuses a body that is not an object with a context', () => {
    expect(parseAiMessage(null)).toBeNull();
    expect(parseAiMessage('x')).toBeNull();
    expect(parseAiMessage(searchAnswer({ context: null }))).toBeNull();
    expect(parseAiMessage(searchAnswer({ needs_backend: 'yes' }))).toBeNull();
  });
  it('accepts a product question without a search', () => {
    const r = parseAiMessage(searchAnswer({ search_query: null, hard_constraints: null, product_query: { topic: 'allergens', message: 'm', focus: '1' } }))!;
    expect(r.productQuery?.focus).toBe('1');
  });
});

describe('AiServiceClient', () => {
  it('is unavailable when no URL is configured (no canned fallback)', async () => {
    await expect(new AiServiceClient(config({ serviceUrl: '' })).message('hi', null)).rejects.toMatchObject({ reason: 'not_configured' });
  });
  it('sends the key and the context, and returns the parsed answer', async () => {
    const fetchMock = respond(searchAnswer());
    vi.stubGlobal('fetch', fetchMock);
    await new AiServiceClient(config()).message('cơm', { turn: 1 });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://ai.test/ai/message');
    expect((init.headers as Record<string, string>)['X-AI-Key']).toBe('k');
    expect(JSON.parse(init.body as string)).toEqual({ message: 'cơm', context: { turn: 1 } });
  });
  it('maps HTTP errors, network errors and malformed bodies to AiUnavailableError', async () => {
    vi.stubGlobal('fetch', respond({}, 500));
    await expect(new AiServiceClient(config()).message('x', null)).rejects.toMatchObject({ reason: 'http_500' });
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('ECONNREFUSED'); }));
    await expect(new AiServiceClient(config()).message('x', null)).rejects.toMatchObject({ reason: 'network' });
    vi.stubGlobal('fetch', respond({ nonsense: true }));
    await expect(new AiServiceClient(config()).message('x', null)).rejects.toMatchObject({ reason: 'malformed_response' });
  });
  it('treats the AI "ERROR" response as unavailable and reports only its error code', async () => {
    vi.stubGlobal('fetch', respond(searchAnswer({ response_type: 'ERROR', needs_backend: false, search_query: null, hard_constraints: null, error: { code: 'AI_TIMEOUT', detail: 'x' } })));
    await expect(new AiServiceClient(config()).message('x', null)).rejects.toMatchObject({ reason: 'ai_error:AI_TIMEOUT' });
    // the service's ERROR answer may carry no usable context at all (INVALID_CONTEXT): still its code, not "malformed"
    vi.stubGlobal('fetch', respond({ response_type: 'ERROR', needs_backend: false, context: null, error: { code: 'INVALID_CONTEXT' } }));
    await expect(new AiServiceClient(config()).message('x', null)).rejects.toMatchObject({ reason: 'ai_error:INVALID_CONTEXT' });
    await expect(new AiServiceClient(config()).message('x', null)).rejects.toBeInstanceOf(AiUnavailableError);
  });
  it('times out', async () => {
    vi.stubGlobal('fetch', vi.fn((_u: string, init: RequestInit) => new Promise((_res, rej) => init.signal?.addEventListener('abort', () => rej(new Error('aborted'))))));
    await expect(new AiServiceClient(config({ timeoutMs: 30 })).message('x', null)).rejects.toMatchObject({ reason: 'timeout' });
  });
  it('filter returns the kept ids and the unverified map, and rejects a malformed answer', async () => {
    vi.stubGlobal('fetch', respond({ kept: ['a'], removed: [], unverified: { a: ['PEANUT'] } }));
    expect(await new AiServiceClient(config()).filter({ avoid: [], kinds: {}, diet: [], block_all: false }, [])).toEqual({ kept: ['a'], unverified: { a: ['PEANUT'] } });
    vi.stubGlobal('fetch', respond({ kept: 'a' }));
    await expect(new AiServiceClient(config()).filter({ avoid: [], kinds: {}, diet: [], block_all: false }, [])).rejects.toMatchObject({ reason: 'malformed_filter_response' });
  });
});
