import {
  Body,
  Controller,
  Get,
  Injectable,
  Module,
  Param,
  Post,
} from '@nestjs/common';
import { MongooseModule, InjectModel } from '@nestjs/mongoose';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsIn, IsString, MaxLength, MinLength } from 'class-validator';
import type { Model } from 'mongoose';

import { AuthModule } from '../auth/auth.module.js';
import {
  MerchantAccounts,
  MerchantRegisterDto,
  MERCHANT_ACCOUNT,
  MerchantAccountSchema,
} from './merchant-accounts.service.js';
import { LoginDto } from '../auth/auth.dto.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { CatalogService } from '../catalog/catalog.service.js';
import { CurrentUserId, Public } from '../common/auth.js';
import { Models, type UserDoc, userIdFilter } from '../database/schemas.js';
import { DomainError, type Order } from '../domain/index.js';
import { OrdersModule } from '../orders/orders.module.js';
import { OrdersService } from '../orders/orders.service.js';
import {
  MerchantManagement,
  MERCHANT_STATE,
  MerchantStateSchema,
} from './management.service.js';

/** Explicit server-managed ACL. No schema/index changes to the shared users collection. */
@Injectable()
export class MerchantAccess {
  private readonly bindings: Record<string, string>;

  constructor(private readonly accounts: MerchantAccounts) {
    const value: unknown = JSON.parse(process.env.RESTAURANT_ACCESS || '{}');
    if (
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      Object.entries(value).some(
        ([key, id]) => !key || typeof id !== 'string' || !id.trim(),
      )
    ) {
      throw new Error(
        'RESTAURANT_ACCESS must map account IDs to restaurant IDs',
      );
    }
    this.bindings = value as Record<string, string>;
  }

  async restaurantFor(userId: string): Promise<string> {
    const restaurantId = Object.hasOwn(this.bindings, userId)
      ? this.bindings[userId]
      : await this.accounts.restaurantId(userId);
    if (!restaurantId)
      throw new DomainError(
        'restaurant_access_denied',
        'Tài khoản chưa được cấp quyền quản lý nhà hàng.',
        403,
      );
    return restaurantId;
  }
}

class AdvanceDto {
  @IsIn(['paid', 'preparing'])
  expectedStatus: 'paid' | 'preparing';
}

class PickupTokenDto {
  @IsString()
  @MinLength(1)
  @MaxLength(256)
  token: string;
}

@ApiTags('merchant')
@ApiBearerAuth()
@Controller('merchant')
export class MerchantController {
  constructor(
    private readonly access: MerchantAccess,
    private readonly accounts: MerchantAccounts,
    private readonly catalog: CatalogService,
    private readonly orders: OrdersService,
    private readonly management: MerchantManagement,
    @InjectModel(Models.User) private readonly users: Model<UserDoc>,
  ) {}

  @Public()
  @Post('login')
  async login(@Body() input: LoginDto) {
    const result = await this.accounts.login(input.identifier, input.password);
    const session = await this.session(result.account.id);
    return { ...result, ...session };
  }

  @Public()
  @Post('register')
  async register(@Body() input: MerchantRegisterDto) {
    const result = await this.accounts.register(input);
    return { ...result, ...(await this.session(result.account.id)) };
  }
  @Get('session')
  async session(@CurrentUserId() userId: string) {
    const restaurantId = await this.access.restaurantFor(userId);
    const restaurant =
      (await this.catalog.getRestaurant(restaurantId)) ??
      (await this.accounts.unpublishedRestaurant(userId, restaurantId));
    if (!restaurant)
      throw new DomainError(
        'restaurant_not_found',
        'Không tìm thấy nhà hàng được cấp quyền.',
        404,
      );
    return { account: await this.accounts.account(userId), restaurant };
  }

  @Get('products')
  async products(@CurrentUserId() userId: string) {
    return this.catalog.listFoodBags(await this.access.restaurantFor(userId));
  }

  @Get('manage/profile')
  async profile(@CurrentUserId() userId: string) {
    return this.management.profile(
      userId,
      await this.access.restaurantFor(userId),
    );
  }
  @Post('manage/profile')
  async updateProfile(
    @CurrentUserId() userId: string,
    @Body() input: Record<string, unknown>,
  ) {
    return this.management.updateProfile(
      userId,
      await this.access.restaurantFor(userId),
      input,
    );
  }
  @Post('manage/bank')
  async updateBank(
    @CurrentUserId() userId: string,
    @Body() input: Record<string, unknown>,
  ) {
    return this.management.updateProfile(
      userId,
      await this.access.restaurantFor(userId),
      input,
      true,
    );
  }
  @Get('manage/products')
  async managedProducts(@CurrentUserId() userId: string) {
    return this.management.products(await this.access.restaurantFor(userId));
  }
  @Post('manage/products')
  async createProduct(
    @CurrentUserId() userId: string,
    @Body() input: Record<string, unknown>,
  ) {
    return this.management.saveProduct(
      userId,
      await this.access.restaurantFor(userId),
      input,
    );
  }
  @Post('manage/products/:id')
  async updateProduct(
    @CurrentUserId() userId: string,
    @Param('id') id: string,
    @Body() input: Record<string, unknown>,
  ) {
    return this.management.saveProduct(
      userId,
      await this.access.restaurantFor(userId),
      input,
      id,
    );
  }
  @Post('manage/products/:id/status')
  async productStatus(
    @CurrentUserId() userId: string,
    @Param('id') id: string,
    @Body() input: Record<string, unknown>,
  ) {
    return this.management.status(
      userId,
      await this.access.restaurantFor(userId),
      id,
      input,
    );
  }
  @Get('manage/preferences')
  async preferences(@CurrentUserId() userId: string) {
    await this.access.restaurantFor(userId);
    return this.management.preferences(userId);
  }
  @Post('manage/preferences')
  async savePreferences(
    @CurrentUserId() userId: string,
    @Body() input: Record<string, unknown>,
  ) {
    await this.access.restaurantFor(userId);
    return this.management.preferences(userId, input);
  }
  @Post('manage/password')
  async password(
    @CurrentUserId() userId: string,
    @Body() input: Record<string, unknown>,
  ) {
    await this.access.restaurantFor(userId);
    await this.accounts.changePassword(userId, input.current, input.next);
    return { ok: true };
  }
  private async walletData(userId: string) {
    const restaurantId = await this.access.restaurantFor(userId);
    const rows = await this.orders.listRestaurantOrders(restaurantId);
    return {
      restaurantId,
      wallet: await this.management.wallet(userId, restaurantId, rows),
    };
  }
  @Get('manage/wallet')
  async wallet(@CurrentUserId() userId: string) {
    return (await this.walletData(userId)).wallet.summary;
  }
  @Get('manage/wallet/transactions')
  async transactions(@CurrentUserId() userId: string) {
    return (await this.walletData(userId)).wallet.transactions;
  }
  @Post('manage/withdrawals')
  async startWithdrawal(
    @CurrentUserId() userId: string,
    @Body() input: Record<string, unknown>,
  ) {
    const { restaurantId, wallet } = await this.walletData(userId);
    return this.management.startWithdrawal(restaurantId, input.amount, wallet);
  }
  @Get('manage/withdrawals/:code')
  async withdrawal(
    @CurrentUserId() userId: string,
    @Param('code') code: string,
  ) {
    return this.management.withdrawal(
      await this.access.restaurantFor(userId),
      code,
    );
  }
  @Post('manage/withdrawals/:code/confirm')
  async confirmWithdrawal(
    @CurrentUserId() userId: string,
    @Param('code') code: string,
    @Body() input: Record<string, unknown>,
  ) {
    if (typeof input.password !== 'string' || input.password.length > 128)
      throw new DomainError('invalid_input', 'Nhập mật khẩu.', 400);
    const { restaurantId, wallet } = await this.walletData(userId);
    return this.management.confirmWithdrawal(
      userId,
      restaurantId,
      code,
      input.password,
      wallet,
    );
  }

  @Get('orders')
  async list(@CurrentUserId() userId: string) {
    const orders = await this.orders.listRestaurantOrders(
      await this.access.restaurantFor(userId),
    );
    return Promise.all(orders.map((order) => this.present(order)));
  }

  @Get('orders/:id')
  async get(@CurrentUserId() userId: string, @Param('id') id: string) {
    return this.present(
      await this.orders.getRestaurantOrder(
        await this.access.restaurantFor(userId),
        id,
      ),
    );
  }

  @Post('orders/:id/advance')
  async advance(
    @CurrentUserId() userId: string,
    @Param('id') id: string,
    @Body() input: AdvanceDto,
  ) {
    return this.present(
      await this.orders.advanceRestaurant(
        id,
        await this.access.restaurantFor(userId),
        input.expectedStatus,
      ),
    );
  }

  /** A real pickup token is required; the predictable order code is never proof of pickup. */
  @Post('pickup/lookup')
  async lookup(@CurrentUserId() userId: string, @Body() input: PickupTokenDto) {
    return this.present(
      await this.orders.lookupRestaurantPickup(
        await this.access.restaurantFor(userId),
        input.token,
      ),
    );
  }

  @Post('orders/:id/verify-pickup')
  async verify(
    @CurrentUserId() userId: string,
    @Param('id') id: string,
    @Body() input: PickupTokenDto,
  ) {
    const restaurantId = await this.access.restaurantFor(userId);
    await this.orders.getRestaurantOrder(restaurantId, id);
    return this.present(await this.orders.verifyPickupQr(id, input.token));
  }

  private async present(order: Order) {
    const customer = await this.users
      .findOne(userIdFilter(order.userId), { fullName: 1, phone: 1 })
      .lean();
    // Do not expose the pickup secret or customer account ID to the restaurant read API.
    const { pickupQr, userId: _userId, ...safe } = order;
    return {
      ...safe,
      pickupVerifiedAt: pickupQr?.verifiedAt ?? null,
      customer: customer?.fullName || 'Khách hàng',
      phoneMasked: customer?.phone
        ? `${customer.phone.slice(0, 3)}••••${customer.phone.slice(-3)}`
        : '—',
    };
  }
}

@Module({
  imports: [
    AuthModule,
    CatalogModule,
    OrdersModule,
    MongooseModule.forFeature([
      { name: MERCHANT_ACCOUNT, schema: MerchantAccountSchema },
      { name: MERCHANT_STATE, schema: MerchantStateSchema },
    ]),
  ],
  controllers: [MerchantController],
  providers: [MerchantAccess, MerchantAccounts, MerchantManagement],
})
export class MerchantModule {}
