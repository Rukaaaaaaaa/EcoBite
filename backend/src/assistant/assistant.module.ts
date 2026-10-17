import { Module } from '@nestjs/common';

import { AiDataModule } from '../ai-data/ai-data.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { AiServiceClient } from './ai-service.client.js';
import { AssistantClock } from './assistant.clock.js';
import { AssistantController } from './assistant.controller.js';
import { AssistantService } from './assistant.service.js';
import { AssistantStartupCheck } from './assistant.startup.js';
import { ConversationStore } from './conversation.store.js';

/** AI Assistant: chat turns for the customer app. Reads the catalog through `CatalogModule`; owns no collection. */
@Module({
  imports: [CatalogModule, AiDataModule],
  controllers: [AssistantController],
  providers: [AssistantService, AiServiceClient, ConversationStore, AssistantClock, AssistantStartupCheck],
})
export class AssistantModule {}
