import { isBackendEnabled } from '../http/client';

import { httpPersonalizationService } from './http-personalization';
import type { PersonalizationService } from './types';

export type { ForYouFeed, ForYouItem, PersonalizationService, ShownReceipt } from './types';

/** There is no mock feed: without a backend Home shows its neutral list (nothing canned is passed off as AI). */
const mockPersonalizationService: PersonalizationService = { getForYou: async () => null, reportShown: async () => [] };

export const personalizationService: PersonalizationService = isBackendEnabled ? httpPersonalizationService : mockPersonalizationService;
