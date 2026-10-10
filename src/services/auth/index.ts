import { isBackendEnabled } from '../http/client';
import { httpAuthService } from './http-auth';
import { mockAuthService } from './mock-auth';

export type { AuthAccount, AuthService, RegisterError } from './types';

/** The backend when `EXPO_PUBLIC_API_URL` is set, the in-memory mock otherwise; consumers do not change. */
export const authService = isBackendEnabled ? httpAuthService : mockAuthService;
