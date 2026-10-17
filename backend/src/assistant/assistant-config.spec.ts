import { describe, expect, it } from 'vitest';

import type { AppConfig } from '../config/app.config.js';
import { isLoopbackHost, validateAiConfig } from './assistant-config.js';

const SECRET = 'a-secret-value-that-must-never-be-echoed-9876';
const ai = (patch: Partial<AppConfig['ai']> = {}): AppConfig['ai'] => ({ serviceUrl: 'http://127.0.0.1:8770', serviceKey: SECRET, timeoutMs: 6000, ...patch });

describe('isLoopbackHost', () => {
  it('knows loopback names and addresses, and nothing else', () => {
    for (const h of ['localhost', 'LOCALHOST', '127.0.0.1', '127.8.9.10', '::1', '[::1]']) expect(isLoopbackHost(h), h).toBe(true);
    for (const h of ['0.0.0.0', '192.168.1.5', '10.0.0.2', 'ai.example.com', '1270.0.0.1', '127.0.0.1.evil.com']) expect(isLoopbackHost(h), h).toBe(false);
  });
});

describe('validateAiConfig', () => {
  it('no URL: the assistant is off, which is a warning (not an error) that says how to turn it on', () => {
    const r = validateAiConfig(ai({ serviceUrl: '', serviceKey: '' }), false);
    expect(r).toMatchObject({ enabled: false, errors: [] });
    expect(r.warnings.join(' ')).toContain('AI_SERVICE_URL is empty');
  });

  it('a key without a URL is reported as unused', () => {
    expect(validateAiConfig(ai({ serviceUrl: '' }), false).warnings.join(' ')).toContain('key is unused');
  });

  it('loopback URL + a long key is clean', () => {
    expect(validateAiConfig(ai(), false)).toEqual({ enabled: true, errors: [], warnings: [] });
    expect(validateAiConfig(ai(), true)).toEqual({ enabled: true, errors: [], warnings: [] });
  });

  it('rejects an unparsable URL, a non-http scheme and credentials inside the URL', () => {
    expect(validateAiConfig(ai({ serviceUrl: 'not a url' }), false).errors.join(' ')).toContain('not a valid URL');
    expect(validateAiConfig(ai({ serviceUrl: 'ftp://127.0.0.1:21' }), false).errors.join(' ')).toContain('http:// or https://');
    const withCreds = validateAiConfig(ai({ serviceUrl: 'http://user:pw@127.0.0.1:8770' }), false);
    expect(withCreds.errors.join(' ')).toContain('must not contain credentials');
    expect(withCreds.enabled).toBe(false);
  });

  it('SECURITY: a service off loopback must be authenticated', () => {
    for (const url of ['http://0.0.0.0:8770', 'http://192.168.1.5:8770', 'https://ai.example.com']) {
      const r = validateAiConfig(ai({ serviceUrl: url, serviceKey: '' }), false);
      expect(r.errors.join(' '), url).toContain('AI_SERVICE_KEY is required');
      expect(r.enabled).toBe(false);
    }
    expect(validateAiConfig(ai({ serviceUrl: 'https://ai.example.com' }), false).errors).toEqual([]);
  });

  it('loopback without a key: a warning in development, an error in production', () => {
    const dev = validateAiConfig(ai({ serviceKey: '' }), false);
    expect(dev.errors).toEqual([]);
    expect(dev.warnings.join(' ')).toContain('without authentication');
    expect(validateAiConfig(ai({ serviceKey: '' }), true).errors.join(' ')).toContain('required in production');
  });

  it('plain http to another machine warns that the key and messages travel unencrypted', () => {
    expect(validateAiConfig(ai({ serviceUrl: 'http://10.0.0.7:8770' }), false).warnings.join(' ')).toContain('unencrypted');
    expect(validateAiConfig(ai({ serviceUrl: 'https://10.0.0.7:8770' }), false).warnings).toEqual([]);
  });

  it('a short key warns', () => {
    expect(validateAiConfig(ai({ serviceKey: 'short' }), false).warnings.join(' ')).toContain('shorter than');
  });

  it('the timeout must be a sensible number', () => {
    for (const timeoutMs of [Number.NaN, 0, 100, 31_000]) expect(validateAiConfig(ai({ timeoutMs }), false).errors.join(' '), String(timeoutMs)).toContain('AI_SERVICE_TIMEOUT_MS');
    expect(validateAiConfig(ai({ timeoutMs: 500 }), false).errors).toEqual([]);
  });

  it('SECURITY: no message ever contains the key', () => {
    const reports = [
      validateAiConfig(ai({ serviceUrl: 'ftp://x', timeoutMs: 1 }), true),
      validateAiConfig(ai({ serviceUrl: 'http://10.0.0.7:8770', serviceKey: SECRET.slice(0, 5) }), false),
      validateAiConfig(ai({ serviceUrl: 'http://user:pw@127.0.0.1' }), false),
    ];
    for (const r of reports) for (const m of [...r.errors, ...r.warnings]) expect(m).not.toContain(SECRET);
  });
});
