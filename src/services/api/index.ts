import { isBackendEnabled } from '../http/client';
import { httpApi } from './http-api';
import { mockApi } from './mock-api';

export type { EcoBiteApi } from './types';

/** The backend when `EXPO_PUBLIC_API_URL` is set, the in-memory mock otherwise; consumers don't change. */
export const api = isBackendEnabled ? httpApi : mockApi;
