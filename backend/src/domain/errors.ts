/**
 * A business rule was violated. `code` is stable (clients switch on it),
 * `message` is for logs and developers. Mapped to HTTP by `DomainErrorFilter`.
 */
export class DomainError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: 400 | 401 | 403 | 404 | 409 | 410 | 429 | 502 = 409,
    /** Extra fields for the client, merged into the error body (e.g. `retryAfterSeconds`). */
    readonly details: Record<string, string | number | boolean> = {},
  ) {
    super(message);
    this.name = 'DomainError';
  }
}

export const notFound = (what: string, id: string): DomainError =>
  new DomainError(`${what}_not_found`, `${what} not found: ${id}`, 404);
