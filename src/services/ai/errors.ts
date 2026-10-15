export type AiErrorKind =
  /** The assistant (backend, AI service, filter or network) cannot answer right now: safe to retry. */
  | 'unavailable'
  /** The stored conversation is gone (server restarted / expired): earlier requests, including allergies, are forgotten. */
  | 'expired'
  | 'rate_limited'
  /** The previous message of this conversation is still being answered. */
  | 'busy'
  /** The login session is no longer valid. */
  | 'unauthorized';

/** Every failure of the real assistant, reduced to what the UI needs to react to. Carries no user text. */
export class AiServiceError extends Error {
  constructor(
    readonly kind: AiErrorKind,
    message: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'AiServiceError';
  }
}
