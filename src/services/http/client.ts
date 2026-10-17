/**
 * Minimal JSON client for the EcoBite backend (`backend/`, NestJS).
 *
 * The backend is used when `EXPO_PUBLIC_API_URL` is set (e.g. in `.env.local`,
 * `http://192.168.1.10:3000/api`); without it every service stays on its mock.
 * Requests use the access token held in memory here; `services/auth/http-auth`
 * also keeps it on the device so the login is remembered between launches (D-26).
 */

const rawUrl = process.env.EXPO_PUBLIC_API_URL?.trim() ?? '';

/** Base URL without a trailing slash, or '' when the app runs on mocks. */
export const API_URL = rawUrl.replace(/\/+$/, '');

export const isBackendEnabled = API_URL.length > 0;

let accessToken: string | null = null;

export const setAccessToken = (token: string | null): void => {
  accessToken = token;
};

/**
 * A non-2xx answer. `code` is the backend's stable error code (`bag_unavailable`, …);
 * `body` is the whole error body (some errors add fields such as `retryAfterSeconds`).
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly body: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export async function request<T>(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;

  const response = await fetch(`${API_URL}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  const data: unknown = text ? JSON.parse(text) : null;

  if (!response.ok) {
    const error = (data ?? {}) as { code?: string; message?: string | string[] };
    const message = Array.isArray(error.message) ? error.message.join(', ') : (error.message ?? response.statusText);
    throw new ApiError(response.status, error.code ?? `http_${response.status}`, message, (data ?? {}) as Record<string, unknown>);
  }
  return data as T;
}

/** GET that answers `null` for 404 (the services' "not found" contract). */
export async function getOrNull<T>(path: string): Promise<T | null> {
  try {
    return await request<T>('GET', path);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

/** Path segment, escaped. */
export const seg = (value: string): string => encodeURIComponent(value);
