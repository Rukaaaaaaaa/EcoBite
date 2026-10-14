/**
 * Shapes exchanged with the AI service (`ai-assistant/service/server.py`, contract `ai-assistant/docs/model-contract.md` 1.0).
 * Only the fields this backend reads are typed; `context` is opaque and is never edited here.
 */

/** The dialogue state the AI wants searched (`search_query`, contract section 4). Missing = `null` / `[]`. */
export interface SearchQuery {
  intent: string[];
  food: string[];
  meal: string[];
  diet: string[];
  avoid: string[];
  excl: string[];
  price: number | null;
  minprice: number | null;
  pprice: 'cheap' | 'cheaper' | null;
  loc: string | null;
  focus: string | null;
}

/** `hard_constraints` of the service = what the final safety filter enforces (built by rules from the user's text). */
export interface HardConstraints {
  avoid: string[];
  kinds: Record<string, string>;
  diet: string[];
  block_all: boolean;
}

export interface ProductQuery {
  topic: 'ingredients' | 'allergens';
  message: string;
  focus: string | null;
}

export type AiContext = Record<string, unknown>;

export interface AiMessageResult {
  responseType: string;
  responseAction: string | null;
  responseText: string | null;
  warningText: string | null;
  notices: string[];
  needsBackend: boolean;
  searchQuery: SearchQuery | null;
  productQuery: ProductQuery | null;
  hardConstraints: HardConstraints | null;
  noMatchText: string;
  context: AiContext;
}

export interface FilterResult {
  kept: string[];
  /** bag id -> avoided items the bag's composition does not settle (kept only for a taste avoidance). */
  unverified: Record<string, string[]>;
}

export class AiUnavailableError extends Error {
  constructor(readonly reason: string) {
    super(`AI service unavailable: ${reason}`);
    this.name = 'AiUnavailableError';
  }
}
