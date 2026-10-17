import { Body, Controller, Get, HttpCode, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import { CurrentUserId } from '../common/auth.js';
import { PreferencesPatchDto, RecommendationsQueryDto, TrackEventsDto } from './ai-data.dto.js';
import type { PreferenceDoc } from './ai-data.schemas.js';
import { EventsService, type IngestResult } from './events.service.js';
import { PreferencesService } from './preferences.service.js';
import { parseRecommendationQuery } from './recommendation-query.js';
import { RecommendationsService, type RecommendationsResponse } from './recommendations.service.js';

/** Every route needs the JWT; the user is always the token's subject (a body never names a user). */
@ApiTags('ai-data')
@ApiBearerAuth()
@Controller('ai-data')
export class AiDataController {
  constructor(
    private readonly events: EventsService,
    private readonly preferences: PreferencesService,
    private readonly recommendations: RecommendationsService,
  ) {}

  /** Batch of app interactions. Safe to retry: the same `eventId` is stored once. */
  @Post('events')
  @HttpCode(200)
  track(@CurrentUserId() userId: string, @Body() body: TrackEventsDto): Promise<IngestResult> {
    return this.events.ingest(userId, body.events);
  }

  /**
   * The personalized feed for the signed-in user (always the token's subject: there is no user parameter). `maxPrice` and `avoid`
   * are this request's own hard conditions; history only orders what passes them. Returning the list records what was shown.
   */
  @Get('recommendations')
  recommend(@CurrentUserId() userId: string, @Query() query: RecommendationsQueryDto): Promise<RecommendationsResponse> {
    return this.recommendations.recommend(userId, parseRecommendationQuery(query));
  }

  @Get('preferences')
  getPreferences(@CurrentUserId() userId: string): Promise<PreferenceDoc> {
    return this.preferences.get(userId);
  }

  /** The user's own opt-ins (marketing alerts, reminders, consent). */
  @Patch('preferences')
  patchPreferences(@CurrentUserId() userId: string, @Body() body: PreferencesPatchDto): Promise<PreferenceDoc> {
    return this.preferences.patch(userId, body);
  }

  /** Recomputes the derived taste from the user's recent events, paid orders and favourites. */
  @Post('preferences/refresh')
  @HttpCode(200)
  refresh(@CurrentUserId() userId: string): Promise<PreferenceDoc> {
    return this.preferences.refreshTaste(userId);
  }
}
