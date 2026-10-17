import { isBackendEnabled } from '../http/client';

import { httpAiService } from './http-ai';
import { mockAiService } from './mock-ai';

export { AiServiceError, type AiErrorKind } from './errors';
export type { AiService } from './types';

/**
 * The real assistant (EcoBite API -> AI service) when `EXPO_PUBLIC_API_URL` is set, the canned mock otherwise;
 * the same switch `services/api` uses. `aiService.kind` tells the UI which one it is talking to.
 */
export const aiService = isBackendEnabled ? httpAiService : mockAiService;
