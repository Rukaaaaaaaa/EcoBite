import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsBoolean,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

import type { PickupSlot } from '../domain/index.js';

/**
 * One cart line. The app sends its whole `CartItem`; only these fields are
 * read. Name, restaurant and prices always come from the database.
 */
export class CheckoutItemDto {
  @ApiProperty({ example: 'bag_01' })
  @IsString()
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

/** The app's `Cart`. */
export class CheckoutCartDto {
  @ApiProperty({ type: [CheckoutItemDto] })
  @ValidateNested({ each: true })
  @Type(() => CheckoutItemDto)
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  items: CheckoutItemDto[];

  @ApiProperty({
    description: 'Pickup slot per restaurant id',
    example: { res_01: { label: '18:30', date: '2026-10-07', start: '18:30', end: '18:30' } },
  })
  @IsObject()
  pickupSlots: Record<string, PickupSlot>;

  @ApiPropertyOptional({ example: 'ECOBITE10K', nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  promoCode?: string | null;
}

export class CheckoutDto {
  @ApiProperty({ type: CheckoutCartDto })
  @ValidateNested()
  @Type(() => CheckoutCartDto)
  cart: CheckoutCartDto;
}

export class CancelOrderDto {
  @ApiProperty({ example: 'Tôi đổi ý' })
  @IsString()
  @MaxLength(300)
  reason: string;
}
