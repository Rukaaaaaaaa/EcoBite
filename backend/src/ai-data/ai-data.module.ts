import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';

import { AiServiceClient } from '../assistant/ai-service.client.js';
import { CatalogModule } from '../catalog/catalog.module.js';

import { AiDataClock } from './ai-data.clock.js';
import { AiDataController } from './ai-data.controller.js';
import { AiModels } from './ai-data.constants.js';
import { ImpressionSchema, NotificationSchema, PreferenceSchema, UserEventSchema } from './ai-data.schemas.js';
import { AttributionService } from './attribution.service.js';
import { EventsService } from './events.service.js';
import { FunnelService } from './funnel.service.js';
import { ImpressionsService } from './impressions.service.js';
import { NotificationPlannerService } from './notification-planner.service.js';
import { PreferencesService } from './preferences.service.js';
import { RecommendationsService } from './recommendations.service.js';

/**
 * Data shared by the AI Assistant, AI Personalization and AI Notification: app events, recommendation impressions, taste / opt-ins
 * and notification decisions. Four collections in the backend's own database connection; orders, bags, restaurants and users are only read.
 */
@Module({
  imports: [
    CatalogModule,
    MongooseModule.forFeature([
      { name: AiModels.UserEvent, schema: UserEventSchema },
      { name: AiModels.Impression, schema: ImpressionSchema },
      { name: AiModels.Preference, schema: PreferenceSchema },
      { name: AiModels.Notification, schema: NotificationSchema },
    ]),
  ],
  controllers: [AiDataController],
  providers: [AiDataClock, AiServiceClient, RecommendationsService, EventsService, ImpressionsService, AttributionService, PreferencesService, FunnelService, NotificationPlannerService],
  exports: [RecommendationsService, ImpressionsService, AttributionService, PreferencesService, FunnelService, NotificationPlannerService],
})
export class AiDataModule {}
