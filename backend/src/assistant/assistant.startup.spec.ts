import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppConfig } from '../config/app.config.js';
import { AssistantStartupCheck } from './assistant.startup.js';

const SECRET = 'a-secret-value-that-must-never-be-logged-4321';
const config = (ai: Partial<AppConfig['ai']> = {}, isProduction = false) =>
  ({ isProduction, ai: { serviceUrl: 'http://127.0.0.1:8770', serviceKey: SECRET, timeoutMs: 6000, ...ai } }) as AppConfig;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const HEALTH_OK = { status: 'ok', contract_version: '1.0', understander: 'phobert', model_dir: 'ecobite-intent-v0.4', model_version: 'v0.4', auth: true };

/** A fetch that answers per path; a missing entry rejects like an unreachable service. */
const service = (routes: Record<string, () => Response>) =>
  vi.fn(async (url: string) => {
    const route = routes[new URL(url).pathname];
    if (!route) throw new Error('ECONNREFUSED');
    return route();
  });

let log: ReturnType<typeof vi.spyOn>;
let warn: ReturnType<typeof vi.spyOn>;
let error: ReturnType<typeof vi.spyOn>;
const lines = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.map((c) => String(c[0])).join('\n');

beforeEach(() => {
  log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('AssistantStartupCheck', () => {
  it('not configured: warns once, calls nothing, does not stop the backend', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(new AssistantStartupCheck(config({ serviceUrl: '', serviceKey: '' })).onApplicationBootstrap()).resolves.toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(lines(warn)).toContain('AI_SERVICE_URL is empty');
  });

  it('an invalid or unsafe configuration stops the start and lists every problem, without calling the service', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const check = new AssistantStartupCheck(config({ serviceUrl: 'http://192.168.1.5:8770', serviceKey: '', timeoutMs: 5 }));
    const failure = await check.onApplicationBootstrap().catch((e: Error) => e);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toContain('AI_SERVICE_KEY is required');
    expect((failure as Error).message).toContain('AI_SERVICE_TIMEOUT_MS');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('production without a key stops the start even on loopback', async () => {
    await expect(new AssistantStartupCheck(config({ serviceKey: '' }, true)).onApplicationBootstrap()).rejects.toThrow('required in production');
  });

  it('an unreachable AI service only warns (it may start after the backend)', async () => {
    vi.stubGlobal('fetch', service({}));
    await expect(new AssistantStartupCheck(config()).onApplicationBootstrap()).resolves.toBeUndefined();
    expect(lines(warn)).toContain('not reachable');
    expect(lines(warn)).toContain('run_service.bat');
  });

  it('a reachable service: logs WHICH model is loaded and that the key is accepted', async () => {
    const fetchMock = service({ '/health': () => json(HEALTH_OK), '/filter': () => json({ kept: [], removed: [], unverified: {} }) });
    vi.stubGlobal('fetch', fetchMock);
    await new AssistantStartupCheck(config()).onApplicationBootstrap();
    expect(lines(log)).toContain('understander=phobert model=ecobite-intent-v0.4 version=v0.4 auth=on');
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    // the key goes only with the authentication probe, which carries no user data
    const filterCall = fetchMock.mock.calls.find((c) => String(c[0]).endsWith('/filter')) as unknown as [string, RequestInit];
    expect((filterCall[1].headers as Record<string, string>)['X-AI-Key']).toBe(SECRET);
    expect(JSON.parse(filterCall[1].body as string).candidates).toEqual([]);
    const healthCall = fetchMock.mock.calls.find((c) => String(c[0]).endsWith('/health')) as unknown as [string, RequestInit];
    expect(healthCall[1].headers).toBeUndefined();
  });

  it('warns when the service runs the keyword baseline or an unversioned (old v0) model', async () => {
    vi.stubGlobal('fetch', service({ '/health': () => json({ ...HEALTH_OK, understander: 'keyword-baseline', model_dir: null, model_version: null }), '/filter': () => json({ kept: [] }) }));
    await new AssistantStartupCheck(config()).onApplicationBootstrap();
    expect(lines(warn)).toContain('keyword baseline');

    warn.mockClear();
    vi.stubGlobal('fetch', service({ '/health': () => json({ ...HEALTH_OK, model_dir: 'ecobite-intent-v0', model_version: 'unknown' }), '/filter': () => json({ kept: [] }) }));
    await new AssistantStartupCheck(config()).onApplicationBootstrap();
    expect(lines(warn)).toContain('unversioned model');
  });

  it('an old service that reports no version at all is treated as unversioned', async () => {
    const { model_version: _omitted, ...withoutVersion } = HEALTH_OK;
    vi.stubGlobal('fetch', service({ '/health': () => json(withoutVersion), '/filter': () => json({ kept: [] }) }));
    await new AssistantStartupCheck(config()).onApplicationBootstrap();
    expect(lines(warn)).toContain('unversioned model');
  });

  it('SECURITY: a rejected key is logged as an error (never the key) and does not stop the start', async () => {
    vi.stubGlobal('fetch', service({ '/health': () => json(HEALTH_OK), '/filter': () => json({ error: 'unauthorised' }, 401) }));
    await expect(new AssistantStartupCheck(config()).onApplicationBootstrap()).resolves.toBeUndefined();
    expect(lines(error)).toContain('rejected AI_SERVICE_KEY');
    for (const spy of [log, warn, error]) expect(lines(spy)).not.toContain(SECRET);
  });

  it('warns when the backend has a key but the service has authentication off', async () => {
    vi.stubGlobal('fetch', service({ '/health': () => json({ ...HEALTH_OK, auth: false }), '/filter': () => json({ kept: [] }) }));
    await new AssistantStartupCheck(config()).onApplicationBootstrap();
    expect(lines(warn)).toContain('authentication OFF');
  });

  it('a URL that answers something that is not the AI service is called out', async () => {
    vi.stubGlobal('fetch', service({ '/health': () => json({ hello: 'world' }, 404), '/filter': () => json({}, 404) }));
    await new AssistantStartupCheck(config()).onApplicationBootstrap();
    expect(lines(warn)).toContain('unexpected body');
  });
});
