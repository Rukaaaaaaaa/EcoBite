import { Module } from '@nestjs/common';

import { AiDataDevController } from './ai-data-dev.controller.js';
import { AiDataModule } from './ai-data.module.js';

/** Imported by `AppModule` only when dev routes are on (never in production). */
@Module({ imports: [AiDataModule], controllers: [AiDataDevController] })
export class AiDataDevModule {}
