import { Inject, Injectable } from '@nestjs/common';

import { appConfig, type AppConfig } from '../config/app.config.js';
import {
  type AiContext,
  type AiMessageResult,
  AiUnavailableError,
  type FilterResult,
  type HardConstraints,
  type SearchQuery,
} from './assistant.types.js';

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const orNull = <T>(v: unknown, ok: (x: unknown) => x is T): T | null => (ok(v) ? v : null);
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isString = (v: unknown): v is string => typeof v === 'string';

/** Reads the service's `search_query`; any shape problem makes the whole answer unusable (fail closed). */
export function parseSearchQuery(raw: unknown): SearchQuery | null {
  if (!isObject(raw)) return null;
  const pprice = raw.pprice === 'cheap' || raw.pprice === 'cheaper' ? raw.pprice : null;
  return {
    intent: strings(raw.intent),
    food: strings(raw.food),
    meal: strings(raw.meal),
    diet: strings(raw.diet),
    avoid: strings(raw.avoid),
    excl: strings(raw.excl),
    price: orNull(raw.price, isNumber),
    minprice: orNull(raw.minprice, isNumber),
    pprice,
    loc: orNull(raw.loc, isString),
    focus: orNull(raw.focus, isString),
  };
}

export function parseHardConstraints(raw: unknown): HardConstraints | null {
  if (!isObject(raw) || !Array.isArray(raw.avoid) || !isObject(raw.kinds)) return null;
  return {
    avoid: strings(raw.avoid),
    kinds: Object.fromEntries(Object.entries(raw.kinds).filter(([, v]) => typeof v === 'string')) as Record<string, string>,
    diet: strings(raw.diet),
    block_all: raw.block_all === true,
  };
}

/** Validates a `/ai/message` answer. Returns `null` when it is not safe to act on. */
export function parseAiMessage(raw: unknown): AiMessageResult | null {
  if (!isObject(raw) || !isString(raw.response_type) || typeof raw.needs_backend !== 'boolean' || !isObject(raw.context)) return null;
  const searchQuery = parseSearchQuery(raw.search_query);
  const productQuery = isObject(raw.product_query)
    ? {
        topic: raw.product_query.topic === 'allergens' ? ('allergens' as const) : ('ingredients' as const),
        message: isString(raw.product_query.message) ? raw.product_query.message : '',
        focus: orNull(raw.product_query.focus, isString),
      }
    : null;
  const hardConstraints = parseHardConstraints(raw.hard_constraints);
  // A search without readable constraints could show an unsafe bag: unusable.
  if (raw.needs_backend && !productQuery && (!searchQuery || !hardConstraints)) return null;
  return {
    responseType: raw.response_type,
    responseAction: orNull(raw.response_action, isString),
    responseText: orNull(raw.response_text, isString),
    warningText: orNull(raw.warning_text, isString),
    notices: strings(raw.notices),
    needsBackend: raw.needs_backend,
    searchQuery,
    productQuery,
    hardConstraints,
    noMatchText: isString(raw.no_match_text) && raw.no_match_text ? raw.no_match_text : 'Mình chưa tìm thấy túi đồ ăn phù hợp.',
    context: raw.context,
  };
}

/** Calls the AI service. Every failure (not configured, network, timeout, HTTP error, malformed body) is an `AiUnavailableError`. */
@Injectable()
export class AiServiceClient {
  constructor(@Inject(appConfig.KEY) private readonly config: AppConfig) {}

  async message(message: string, context: AiContext | null): Promise<AiMessageResult> {
    const raw = await this.post('/ai/message', { message, context });
    // The service's own fail-safe answer (timeout, model error, invalid input): report its code, never its text.
    if (isObject(raw) && raw.response_type === 'ERROR') {
      const code = isObject(raw.error) && typeof raw.error.code === 'string' ? raw.error.code : 'unknown';
      throw new AiUnavailableError(`ai_error:${code}`);
    }
    const parsed = parseAiMessage(raw);
    if (!parsed) throw new AiUnavailableError('malformed_response');
    return parsed;
  }

  /** The final safety filter. `candidates` are the backend's own bag documents; the answer lists the ids that may be shown. */
  async filter(constraints: HardConstraints, candidates: object[]): Promise<FilterResult> {
    const raw = await this.post('/filter', { constraints, candidates });
    if (!isObject(raw) || !Array.isArray(raw.kept)) throw new AiUnavailableError('malformed_filter_response');
    const unverified: Record<string, string[]> = {};
    if (isObject(raw.unverified)) for (const [id, items] of Object.entries(raw.unverified)) unverified[id] = strings(items);
    return { kept: strings(raw.kept), unverified };
  }

  private async post(path: string, body: object): Promise<unknown> {
    const { serviceUrl, serviceKey, timeoutMs } = this.config.ai;
    if (!serviceUrl) throw new AiUnavailableError('not_configured');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(`${serviceUrl}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(serviceKey ? { 'X-AI-Key': serviceKey } : {}) },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (!response.ok) throw new AiUnavailableError(`http_${response.status}`);
      return (await response.json()) as unknown;
    } catch (error) {
      if (error instanceof AiUnavailableError) throw error;
      throw new AiUnavailableError(controller.signal.aborted ? 'timeout' : 'network');
    } finally {
      clearTimeout(timer);
    }
  }
}
