import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';

import { AppController } from './app.controller.js';
import { AiDataDevModule } from './ai-data/ai-data-dev.module.js';
import { AiDataModule } from './ai-data/ai-data.module.js';
import { AssistantModule } from './assistant/assistant.module.js';
import { AccountStateModule } from './account-state/account-state.module.js';
import { AuthModule } from './auth/auth.module.js';
import { CatalogModule } from './catalog/catalog.module.js';
import { appConfig } from './config/app.config.js';
import { DatabaseModule } from './database/database.module.js';
import { DevModule } from './dev/dev.module.js';
import { MerchantModule } from './merchant/merchant.module.js';
import { LocationModule } from './location/location.module.js';
import { OrdersModule } from './orders/orders.module.js';
import { PaymentsModule } from './payments/payments.module.js';
import { SeedModule } from './seed/seed.module.js';

/** Dev routes are decided at import time: they are never part of a production app. */
const devRoutes = appConfig().devRoutes;

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [appConfig] }),
    ScheduleModule.forRoot(),
    DatabaseModule,
    SeedModule,
    AuthModule,
    CatalogModule,
    OrdersModule,
    MerchantModule,
    LocationModule,
    AccountStateModule,
    PaymentsModule,
    AssistantModule,
    AiDataModule,
    ...(devRoutes ? [DevModule, AiDataDevModule] : []),
  ],
  controllers: [AppController],
})
export class AppModule {}
