import type { ShownReceipt } from '@/services/personalization';

/** A card that is on screen right now, with the signed receipt that proves it came from the feed. */
export interface SeenCard {
  bagId: string;
  token: string;
}

export interface ReporterOptions {
  send: (tokens: string[]) => Promise<ShownReceipt[]>;
  /** A card must stay on screen this long before it counts (a fast scroll-by is not a sighting). */
  dwellMs?: number;
  /** The backend does not store the same bag twice for one customer inside its dedupe window; asking again before then is wasted. */
  recheckAfterMs?: number;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

/**
 * Turns "these cards are on screen" into "tell the backend once". It sends only cards that stayed visible, never the same receipt
 * twice, never a bag it already confirmed recently (re-render, coming back from a bag, expanding the list), and nothing at all when
 * nothing is visible. A failed send is forgotten so the card can be reported on the next sighting. It remembers which impression id
 * the backend stored for a bag, so a tap carries an id that really exists.
 */
export function createImpressionReporter(options: ReporterOptions) {
  const dwellMs = options.dwellMs ?? 600;
  const recheckAfterMs = options.recheckAfterMs ?? 30 * 60_000;
  const now = options.now ?? (() => Date.now());
  const setTimer = options.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer = options.clearTimer ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>));

  const sentTokens = new Set<string>();
  const confirmed = new Map<string, { impressionId: string; at: number }>();
  let visible: SeenCard[] = [];
  let timer: unknown = null;
  let generation = 0;

  const key = (cards: SeenCard[]) => cards.map((c) => c.token).sort().join('|');

  function due(): SeenCard[] {
    return visible.filter((c) => {
      if (sentTokens.has(c.token)) return false;
      const known = confirmed.get(c.bagId);
      return !known || now() - known.at >= recheckAfterMs;
    });
  }

  async function flush(): Promise<void> {
    timer = null;
    const cards = due();
    if (cards.length === 0) return;
    const mine = generation;
    for (const c of cards) sentTokens.add(c.token);
    try {
      const receipts = await options.send(cards.map((c) => c.token));
      if (mine !== generation) return; // account changed meanwhile
      for (const r of receipts) confirmed.set(r.bagId, { impressionId: r.impressionId, at: now() });
    } catch {
      if (mine === generation) for (const c of cards) sentTokens.delete(c.token);
    }
  }

  return {
    /** Call with EVERYTHING currently on screen (an empty list when nothing is). */
    observe(cards: SeenCard[]): void {
      if (key(cards) === key(visible)) return;
      visible = cards;
      if (timer !== null) {
        clearTimer(timer);
        timer = null;
      }
      if (due().length > 0) timer = setTimer(() => void flush(), dwellMs);
    },
    /** The impression id the backend stored for this bag, or undefined (not reported / not stored): then the tap carries none. */
    impressionIdFor: (bagId: string): string | undefined => confirmed.get(bagId)?.impressionId,
    /** A different customer (or logout): forget everything. */
    reset(): void {
      generation += 1;
      if (timer !== null) clearTimer(timer);
      timer = null;
      visible = [];
      sentTokens.clear();
      confirmed.clear();
    },
  };
}
export type ImpressionReporter = ReturnType<typeof createImpressionReporter>;
