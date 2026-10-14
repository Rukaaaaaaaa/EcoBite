import { Body, Controller, Get, Injectable, Module, Put } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ApiBearerAuth, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsInt, IsString, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import type { Model } from 'mongoose';

import { CurrentUserId } from '../common/auth.js';
import { Models, type AccountStateDoc, type SavedCartLine } from '../database/schemas.js';
import { toBusinessIso } from '../domain/index.js';

/** What `GET /api/me/state` answers: the account's saved cart lines and favourite keys. */
export interface AccountState {
  cart: SavedCartLine[];
  favorites: string[];
}

class SavedCartLineDto {
  @ApiProperty({ example: 'bag_04' })
  @IsString()
  @MaxLength(80)
  foodBagId: string;

  @ApiProperty({ example: 2 })
  @IsInt()
  @Min(1)
  @Max(50)
  quantity: number;

  @ApiProperty({ example: false })
  @IsBoolean()
  ownBox: boolean;
}

/** The app sends its whole `Cart`; only these fields of each item are kept. */
class SaveCartDto {
  @ApiProperty({ type: [SavedCartLineDto] })
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => SavedCartLineDto)
  items: SavedCartLineDto[];
}

class SaveFavoritesDto {
  @ApiProperty({ example: ['restaurant:res_02', 'food-bag:bag_04'] })
  @IsArray()
  @ArrayMaxSize(500)
  @Matches(/^(restaurant|food-bag):[\w-]{1,80}$/, { each: true })
  favorites: string[];
}

/**
 * The cart and favourites an account keeps between app launches and devices
 * (D-32). Stored as the customer left them: stock, prices and pickup times are
 * checked again by the app when it restores the cart, and by checkout.
 */
@Injectable()
export class AccountStateService {
  constructor(@InjectModel(Models.AccountState) private readonly states: Model<AccountStateDoc>) {}

  async get(userId: string): Promise<AccountState> {
    const doc = await this.states.findById(userId).lean();
    return {
      cart: (doc?.cart ?? []).map((l) => ({ foodBagId: l.foodBagId, quantity: l.quantity, ownBox: l.ownBox })),
      favorites: doc?.favorites ?? [],
    };
  }

  async saveCart(userId: string, items: SavedCartLine[]): Promise<AccountState> {
    const cart = items.map((l) => ({ foodBagId: l.foodBagId, quantity: l.quantity, ownBox: l.ownBox }));
    return this.save(userId, { cart });
  }

  async saveFavorites(userId: string, favorites: string[]): Promise<AccountState> {
    return this.save(userId, { favorites: [...new Set(favorites)] });
  }

  private async save(userId: string, patch: Partial<AccountState>): Promise<AccountState> {
    await this.states.updateOne({ _id: userId }, { $set: { ...patch, updatedAt: toBusinessIso() } }, { upsert: true });
    return this.get(userId);
  }
}

@ApiTags('account')
@ApiBearerAuth()
@Controller('me')
export class AccountStateController {
  constructor(private readonly state: AccountStateService) {}

  @Get('state')
  get(@CurrentUserId() userId: string) {
    return this.state.get(userId);
  }

  /** Replaces the saved cart (an empty `items` clears it, e.g. after checkout). */
  @Put('cart')
  saveCart(@CurrentUserId() userId: string, @Body() body: SaveCartDto) {
    return this.state.saveCart(userId, body.items);
  }

  @Put('favorites')
  saveFavorites(@CurrentUserId() userId: string, @Body() body: SaveFavoritesDto) {
    return this.state.saveFavorites(userId, body.favorites);
  }
}

@Module({
  controllers: [AccountStateController],
  providers: [AccountStateService],
})
export class AccountStateModule {}
