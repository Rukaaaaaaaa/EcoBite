import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsBoolean, IsOptional, IsString } from 'class-validator';

import { MAX_BATCH } from './ai-data.constants.js';

export class TrackEventsDto {
  @ApiProperty({
    description: 'Up to 50 events. Each: { eventId, type, occurredAt, surface?, bagId?, restaurantId?, ref?, props? }. Anything else is rejected, not stored.',
    type: [Object],
  })
  @IsArray()
  @ArrayMaxSize(MAX_BATCH)
  events: unknown[];
}

/** Strings on purpose: `parseRecommendationQuery` validates them and answers with one error shape. Any other query field (a `userId`) is dropped. */
export class RecommendationsQueryDto {
  @ApiPropertyOptional({ description: '1 to 20, default 10' }) @IsOptional() @IsString() limit?: string;
  @ApiPropertyOptional({ description: 'Budget in VND for THIS request (hard limit)' }) @IsOptional() @IsString() maxPrice?: string;
  @ApiPropertyOptional({ description: 'Comma separated canonical items to avoid, e.g. PEANUT,SHRIMP (hard, allergy-strict)' }) @IsOptional() @IsString() avoid?: string;
}

export class PreferencesPatchDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() bagAlerts?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() pickupReminders?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() personalizationConsent?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() notificationsConsent?: boolean;
}
