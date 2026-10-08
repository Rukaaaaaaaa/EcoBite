import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';

import { CurrentUserId, Public } from '../common/auth.js';
import type { PaymentMethodId } from '../domain/index.js';
import { PaymentsService } from './payments.service.js';

export class CreatePaymentDto {
  @ApiPropertyOptional({ enum: ['bank_qr', 'e_wallet', 'card', 'cash'], default: 'bank_qr' })
  @IsOptional()
  @IsIn(['bank_qr', 'e_wallet', 'card', 'cash'])
  method?: PaymentMethodId;
}

@ApiTags('payments')
@ApiBearerAuth()
@Controller()
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Public()
  @Get('payment-methods')
  listMethods() {
    return this.payments.listMethods();
  }

  /** Payment QR for one order: returns the open session or starts a new one. */
  @Post('orders/:orderId/payments')
  create(@CurrentUserId() userId: string, @Param('orderId') orderId: string, @Body() body: CreatePaymentDto) {
    return this.payments.createPayment(userId, orderId, body.method);
  }

  /** Polled by the payment screen (qr -> waiting -> success | failed | expired). */
  @Get('payments/:id')
  get(@CurrentUserId() userId: string, @Param('id') id: string) {
    return this.payments.getPayment(userId, id);
  }

  @Post('payments/:id/retry')
  retry(@CurrentUserId() userId: string, @Param('id') id: string) {
    return this.payments.retryPayment(userId, id);
  }
}
