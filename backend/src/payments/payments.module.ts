import { Module } from '@nestjs/common';

import { OrdersModule } from '../orders/orders.module.js';
import { PaymentsController } from './payments.controller.js';
import { PaymentsService } from './payments.service.js';
import { SepayWebhookController } from './sepay-webhook.controller.js';
import { SepayWebhookService } from './sepay-webhook.service.js';

@Module({
  imports: [OrdersModule],
  controllers: [PaymentsController, SepayWebhookController],
  providers: [PaymentsService, SepayWebhookService],
  exports: [PaymentsService],
})
export class PaymentsModule {}
