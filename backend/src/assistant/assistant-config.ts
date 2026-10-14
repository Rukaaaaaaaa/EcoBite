import type { AppConfig } from '../config/app.config.js';

export interface AiConfigReport {
  /** True when an AI service URL is set and valid: the assistant can be asked. */
  enabled: boolean;
  /** Problems that must stop the backend from starting (the assistant would be misconfigured or unsafe). */
  errors: string[];
  /** Things worth saying at startup that do not stop it. Never contains the key. */
  warnings: string[];
}

const MIN_KEY_LENGTH = 16;
const MIN_TIMEOUT_MS = 500;
const MAX_TIMEOUT_MS = 30_000;

/** `localhost`, 127.0.0.0/8 and ::1 (a URL keeps IPv6 hosts in brackets). */
export const isLoopbackHost = (hostname: string): boolean => {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return h === 'localhost' || h === '::1' || /^127(\.\d{1,3}){3}$/.test(h);
};

/**
 * Checks the `AI_SERVICE_*` settings once, at startup, instead of discovering a bad value on a customer's request.
 * Pure: the caller decides what to do with the report. Secrets are never put in a message.
 *
 *  - no URL: the assistant is simply off (every chat answers "unavailable"); that is a warning, not an error.
 *  - a URL must be http(s), without credentials in it, and point at a service that is authenticated unless it is on loopback
 *    (and in production even loopback needs the key).
 */
export function validateAiConfig(ai: AppConfig['ai'], isProduction: boolean): AiConfigReport {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!Number.isFinite(ai.timeoutMs) || ai.timeoutMs < MIN_TIMEOUT_MS || ai.timeoutMs > MAX_TIMEOUT_MS) {
    errors.push(`AI_SERVICE_TIMEOUT_MS must be a number from ${MIN_TIMEOUT_MS} to ${MAX_TIMEOUT_MS} (milliseconds).`);
  }

  if (!ai.serviceUrl) {
    warnings.push('AI assistant is not configured (AI_SERVICE_URL is empty): POST /api/assistant/message answers 502 "assistant_unavailable". Set AI_SERVICE_URL and AI_SERVICE_KEY to turn it on.');
    if (ai.serviceKey) warnings.push('AI_SERVICE_KEY is set but AI_SERVICE_URL is empty: the key is unused.');
    return { enabled: false, errors, warnings };
  }

  let url: URL | null = null;
  try {
    url = new URL(ai.serviceUrl);
  } catch {
    errors.push('AI_SERVICE_URL is not a valid URL (expected e.g. http://127.0.0.1:8770).');
  }
  if (!url) return { enabled: false, errors, warnings };

  if (url.protocol !== 'http:' && url.protocol !== 'https:') errors.push(`AI_SERVICE_URL must start with http:// or https:// (got ${url.protocol}//).`);
  if (url.username || url.password) errors.push('AI_SERVICE_URL must not contain credentials; put the secret in AI_SERVICE_KEY.');

  const loopback = isLoopbackHost(url.hostname);
  if (!ai.serviceKey) {
    if (!loopback) errors.push(`AI_SERVICE_KEY is required: AI_SERVICE_URL points at ${url.host}, which is not a loopback address, so the service must be authenticated.`);
    else if (isProduction) errors.push('AI_SERVICE_KEY is required in production, even for a loopback AI service.');
    else warnings.push('AI_SERVICE_KEY is empty: the AI service is called without authentication (acceptable only on loopback in development).');
  } else if (ai.serviceKey.length < MIN_KEY_LENGTH) {
    warnings.push(`AI_SERVICE_KEY is shorter than ${MIN_KEY_LENGTH} characters; use a long random value outside local development.`);
  }
  if (!loopback && url.protocol === 'http:') warnings.push(`AI_SERVICE_URL uses plain http to ${url.host}: the key and the users' messages cross the network unencrypted. Use https or a private network.`);

  return { enabled: errors.length === 0, errors, warnings };
}
