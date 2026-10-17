import { isBackendEnabled } from '../http/client';

import { httpPersonalizationService } from './http-personalization';
import type { PersonalizationService } from './types';

export type { ForYouFeed, ForYouItem, PersonalizationService } from './types';

/** There is no mock feed: without a backend the "Dành cho bạn" section is simply not shown (nothing canned is passed off as AI). */
const mockPersonalizationService: PersonalizationService = { getForYou: async () => null };

export const personalizationService: PersonalizationService = isBackendEnabled ? httpPersonalizationService : mockPersonalizationService;
