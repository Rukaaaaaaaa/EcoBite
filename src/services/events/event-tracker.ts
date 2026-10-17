/**
 * Sends the few interactions only the app can know (bag viewed, added to cart, restaurant viewed, notification opened) to
 * `POST /ai-data/events`, for the AI Personalization / Notification funnel.
 *
 * Rules: best effort (a failure never reaches the screen), in memory only (nothing is written to the device), a batch at a time,
 * one retry, and NO free text: an event carries ids, a closed event type, an optional screen name and a quantity. The user is the
 * signed-in session on the server; the app never sends a user id. Each event has its own id, so a retried batch is stored once.
 */
export type TrackedEventType = 'BAG_VIEWED' | 'ADDED_TO_CART' | 'RESTAURANT_VIEWED' | 'NOTIFICATION_OPENED';
export type TrackedSurface = 'home' | 'search' | 'ai_chat' | 'notification' | 'restaurant' | 'cart' | 'saved';

export interface TrackInput {
  type: TrackedEventType;
  bagId?: string;
  restaurantId?: string;
  surface?: TrackedSurface;
  quantity?: number;
  notificationId?: string;
  /** The recommendation card this interaction came from (`impressionId` of the feed); the backend checks it belongs to the user. */
  impressionId?: string;
}

export interface TrackerOptions {
  /** False (the app runs on mocks): `track` does nothing and nothing is queued. */
  enabled: boolean;
  send: (events: Record<string, unknown>[]) => Promise<unknown>;
  now?: () => Date;
  random?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  flushDelayMs?: number;
  maxBatch?: number;
  /** The same event type about the same bag / restaurant inside this window is one event (a re-render must not count twice). */
  dedupeWindowMs?: number;
}

const MAX_QUEUE = 100;

export const makeEventId = (now: Date, random: () => number): string => {
  const part = () => Math.floor(random() * 36 ** 6).toString(36).padStart(6, '0');
  return `evt_${now.getTime().toString(36)}_${part()}${part()}`;
};

export function createEventTracker(options: TrackerOptions) {
  const { enabled, send } = options;
  const now = options.now ?? (() => new Date());
  const random = options.random ?? Math.random;
  const setTimer = options.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const delay = options.flushDelayMs ?? 1500;
  const maxBatch = options.maxBatch ?? 20;
  const windowMs = options.dedupeWindowMs ?? 10_000;

  let queue: { event: Record<string, unknown>; retried: boolean }[] = [];
  let timer: unknown = null;
  let sending = false;
  const lastSeen = new Map<string, number>();

  const schedule = () => {
    if (timer !== null) return;
    timer = setTimer(() => {
      timer = null;
      void flush();
    }, delay);
  };

  async function flush(): Promise<void> {
    if (sending || queue.length === 0) return;
    sending = true;
    const batch = queue.slice(0, maxBatch);
    queue = queue.slice(batch.length);
    try {
      await send(batch.map((b) => b.event));
    } catch {
      // One more try later, then give the event up: tracking is never worth a visible error or a growing queue.
      queue = [...batch.filter((b) => !b.retried).map((b) => ({ ...b, retried: true })), ...queue].slice(0, MAX_QUEUE);
    } finally {
      sending = false;
    }
    if (queue.length > 0) schedule();
  }

  function track(input: TrackInput): void {
    if (!enabled) return;
    const at = now();
    const key = `${input.type}:${input.bagId ?? ''}:${input.restaurantId ?? ''}:${input.notificationId ?? ''}:${input.impressionId ?? ''}`;
    const previous = lastSeen.get(key);
    if (previous !== undefined && at.getTime() - previous < windowMs) return;
    lastSeen.set(key, at.getTime());

    const event: Record<string, unknown> = { eventId: makeEventId(at, random), type: input.type, occurredAt: at.toISOString() };
    if (input.bagId) event.bagId = input.bagId;
    if (input.restaurantId) event.restaurantId = input.restaurantId;
    if (input.surface) event.surface = input.surface;
    if (input.quantity !== undefined) event.props = { quantity: input.quantity };
    if (input.notificationId || input.impressionId) {
      event.ref = { ...(input.notificationId ? { notificationId: input.notificationId } : {}), ...(input.impressionId ? { impressionId: input.impressionId } : {}) };
    }
    queue.push({ event, retried: false });
    if (queue.length > MAX_QUEUE) queue = queue.slice(-MAX_QUEUE);
    schedule();
  }

  return { track, flush, pending: () => queue.length };
}
