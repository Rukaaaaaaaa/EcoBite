import { Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { Public } from '../common/auth.js';
import { AttributionService } from './attribution.service.js';
import { FunnelService } from './funnel.service.js';
import { NotificationPlannerService } from './notification-planner.service.js';

/**
 * Demo / test helpers, mounted only outside production like the rest of `/api/dev/*` (DevModule). They return aggregate counts only.
 * `plan` writes `notifications` rows with status `planned` / `suppressed`: it never contacts a push provider.
 */
@ApiTags('dev')
@Public()
@Controller('dev/ai-data')
export class AiDataDevController {
  constructor(
    private readonly funnel: FunnelService,
    private readonly attribution: AttributionService,
    private readonly planner: NotificationPlannerService,
  ) {}

  /** shown -> viewed -> added to cart -> ordered, per surface. Links recent paid orders first. */
  @Get('funnel')
  async report(@Query('days') days?: string) {
    await this.attribution.sweepRecent();
    const n = Number(days);
    return this.funnel.report(Number.isInteger(n) && n > 0 && n <= 90 ? n : 7);
  }

  @Post('notifications/plan/:bagId')
  @HttpCode(200)
  plan(@Param('bagId') bagId: string) {
    return this.planner.planForBag(bagId);
  }
}
