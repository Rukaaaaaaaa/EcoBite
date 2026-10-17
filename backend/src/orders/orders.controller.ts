import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import { AuthService } from '../auth/auth.service.js';
import { CurrentUserId } from '../common/auth.js';
import { CancelOrderDto, CheckoutDto } from './orders.dto.js';
import { OrdersService } from './orders.service.js';

@ApiTags('orders')
@ApiBearerAuth()
@Controller()
export class OrdersController {
  constructor(
    private readonly orders: OrdersService,
    private readonly auth: AuthService,
  ) {}

  /**
   * Cart -> one order per restaurant: `placed` (bank transfer, pays next) or, with
   * `paymentMethod: 'cash'`, already confirmed with its pickup QR (D-33). Returns `{ checkoutId, orders }`.
   * Needs a verified email (`403 email_not_verified`).
   */
  @Post('checkout')
  async checkout(@CurrentUserId() userId: string, @Body() body: CheckoutDto) {
    await this.auth.assertEmailVerified(userId);
    return this.orders.checkout(userId, body.cart, new Date(), body.paymentMethod ?? 'bank_qr');
  }

  @Get('orders')
  list(@CurrentUserId() userId: string) {
    return this.orders.listOrders(userId);
  }

  @Get('orders/:id')
  get(@CurrentUserId() userId: string, @Param('id') id: string) {
    return this.orders.getOrder(userId, id);
  }

  @Post('orders/:id/cancel')
  @HttpCode(200)
  cancel(
    @CurrentUserId() userId: string,
    @Param('id') id: string,
    @Body() body: CancelOrderDto,
  ) {
    return this.orders.cancel(userId, id, body.reason);
  }

  /** The PICKUP QR (null until paid). */
  @Get('orders/:id/pickup-qr')
  pickupQr(@CurrentUserId() userId: string, @Param('id') id: string) {
    return this.orders.getPickupQr(userId, id);
  }

  /** "Tôi đã nhận đủ túi" after the staff scan: qr_verified -> picked_up. */
  @Post('orders/:id/confirm-received')
  @HttpCode(200)
  confirmReceived(@CurrentUserId() userId: string, @Param('id') id: string) {
    return this.orders.confirmReceived(userId, id);
  }
}
