import { mockAiService } from './mock-ai';
import { liveAiService } from './live-ai';
import { isBackendEnabled } from '../http/client';

export type { AiService } from './types';

/** Swap for a real AI backend client later. */
export const aiService = isBackendEnabled ? liveAiService : mockAiService;
