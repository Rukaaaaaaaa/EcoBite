import { Body, Controller, Headers, HttpCode, Post } from '@nestjs/common';
import { ApiHeader, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsIn, IsInt, IsNumber, IsOptional, IsString, Min } from 'class-validator';

import { Public } from '../common/auth.js';
import type { SepayTransaction } from './sepay.js';
import { SepayWebhookService } from './sepay-webhook.service.js';

/** SePay's webhook body. Every field is declared: the global pipe drops undeclared ones. */
export class SepayWebhookDto implements SepayTransaction {
  @ApiProperty({ example: 92704 })
  @IsInt()
  id: number;

  @ApiPropertyOptional({ example: 'MBBank' })
  @IsOptional()
  @IsString()
  gateway?: string;

  @ApiPropertyOptional({ example: '2026-10-12 14:02:37' })
  @IsOptional()
  @IsString()
  transactionDate?: string;

  @ApiPropertyOptional({ example: '0813910265' })
  @IsOptional()
  @IsString()
  accountNumber?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  subAccount?: string | null;

  @ApiPropertyOptional({ example: 'EB2410017', nullable: true })
  @IsOptional()
  @IsString()
  code?: string | null;

  @ApiPropertyOptional({ example: 'EB2410017 chuyen tien' })
  @IsOptional()
  @IsString()
  content?: string | null;

  @ApiProperty({ enum: ['in', 'out'] })
  @IsIn(['in', 'out'])
  transferType: 'in' | 'out';

  @ApiProperty({ example: 90000 })
  @IsNumber()
  @Min(0)
  transferAmount: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  accumulated?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  referenceCode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;
}

@ApiTags('payments')
@Controller('payments/webhook')
export class SepayWebhookController {
  constructor(private readonly webhook: SepayWebhookService) {}

  /** Called by SePay for every movement on the receiving account (D-29). No JWT: the SePay API key. */
  @Public()
  @Post('sepay')
  @HttpCode(200)
  @ApiHeader({ name: 'Authorization', description: 'Apikey <SEPAY_WEBHOOK_KEY>' })
  receive(@Headers('authorization') authorization: string | undefined, @Body() body: SepayWebhookDto) {
    return this.webhook.handle(authorization, body);
  }
}
