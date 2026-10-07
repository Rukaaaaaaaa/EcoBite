import { Module } from '@nestjs/common';

import { OrdersModule } from '../orders/orders.module.js';
import { PaymentsModule } from '../payments/payments.module.js';
import { SeedModule } from '../seed/seed.module.js';
import { DevController } from './dev.controller.js';

@Module({
  imports: [OrdersModule, PaymentsModule, SeedModule],
  controllers: [DevController],
})
export class DevModule {}
