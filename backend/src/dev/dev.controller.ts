import { Body, Controller, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsIn, IsInt, IsOptional, IsString, Min } from 'class-validator';

import { Public } from '../common/auth.js';
import { OrdersService } from '../orders/orders.service.js';
import { type PaymentOutcome, PaymentsService } from '../payments/payments.service.js';
import { SeedService } from '../seed/seed.service.js';

const OUTCOMES = ['success', 'failed', 'expired'] as const;

class ResolvePaymentDto {
  @ApiProperty({ enum: OUTCOMES })
  @IsIn(OUTCOMES)
  outcome: PaymentOutcome;
}

class ScenarioDto extends ResolvePaymentDto {
  @ApiProperty({ example: 4000, description: '0 = stay pending until resolved by hand' })
  @IsInt()
  @Min(0)
  resolveAfterMs: number;
}

class StaffScanDto {
  @ApiPropertyOptional({ description: "Token read from the QR. Omitted = the order's own token (a good scan)." })
  @IsOptional()
  @IsString()
  token?: string;
}

/**
 * Stand-ins for the restaurant, the staff scanner and the bank (D-17). Only
 * mounted outside production. Each route calls the real service method;
 * no rules live here.
 */
@ApiTags('dev')
@Public()
@Controller('dev')
export class DevController {
  constructor(
    private readonly orders: OrdersService,
    private readonly payments: PaymentsService,
    private readonly seed: SeedService,
  ) {}

  /** Bank confirms the transfer now: the order's open payment succeeds (placed -> paid, pickup QR issued). */
  @Post('orders/:id/mark-paid')
  @HttpCode(200)
  async markPaid(@Param('id') id: string) {
    const open = await this.payments.findOpenSession(id);
    if (open) await this.payments.applyOutcome(open.id, 'success');
    return this.orders.markPaid(id); // idempotent; also covers an order with no session yet
  }

  /** Payment hold ends now: placed -> expired, bags released. */
  @Post('orders/:id/expire')
  @HttpCode(200)
  expire(@Param('id') id: string) {
    return this.orders.expire(id);
  }

  /** Restaurant: paid -> preparing -> ready. */
  @Post('orders/:id/advance')
  @HttpCode(200)
  advance(@Param('id') id: string) {
    return this.orders.advanceRestaurant(id);
  }

  /** Staff scans the pickup QR: ready -> qr_verified. */
  @Post('orders/:id/staff-scan')
  @HttpCode(200)
  async staffScan(@Param('id') id: string, @Body() body: StaffScanDto) {
    const token = body.token ?? (await this.orders.getPickupQrForStaff(id))?.token ?? '';
    return this.orders.verifyPickupQr(id, token);
  }

  /** The bank answers a pending payment session now. */
  @Post('payments/:id/resolve')
  @HttpCode(200)
  resolvePayment(@Param('id') id: string, @Body() body: ResolvePaymentDto) {
    return this.payments.applyOutcome(id, body.outcome);
  }

  @Get('payment-scenario')
  getScenario() {
    return this.payments.getScenario();
  }

  /** How the NEXT payment sessions resolve by themselves. */
  @Put('payment-scenario')
  setScenario(@Body() body: ScenarioDto) {
    return this.payments.setScenario({ outcome: body.outcome, resolveAfterMs: body.resolveAfterMs });
  }

  /** Wipe the database and reload the demo data. */
  @Post('seed/reset')
  @HttpCode(204)
  resetSeed() {
    return this.seed.reset();
  }
}
