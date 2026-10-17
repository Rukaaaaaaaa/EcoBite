import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';

import { addDays, AiModels, type ImpressionSurface, RETENTION_DAYS } from './ai-data.constants.js';
import type { ImpressionDoc } from './ai-data.schemas.js';

export interface ShownBag {
  bagId: string;
  restaurantId: string;
  /** Closed-list codes only (never the user's words). */
  reasonCodes?: string[];
}

/**
 * Records the bags that were REALLY shown to a user (server side, so the client cannot invent them). Used by the AI Assistant,
 * the personalized feed and the notification planner. Recording must never break the feature that shows the bags: it swallows its
 * own errors (and says so in the log, without data).
 */
@Injectable()
export class ImpressionsService {
  private readonly logger = new Logger(ImpressionsService.name);

  constructor(@InjectModel(AiModels.Impression) private readonly impressions: Model<ImpressionDoc>) {}

  /** When this user was last shown each bag by `surface` since `since` (newest wins). Reading must never break the feed: an error means "nothing known". */
  async recentlyShown(userId: string, surface: ImpressionSurface, since: Date): Promise<Map<string, Date>> {
    try {
      const rows = await this.impressions.find({ userId, surface, shownAt: { $gte: since } }).select('bagId shownAt').lean();
      const latest = new Map<string, Date>();
      for (const row of rows) if (!latest.has(row.bagId) || latest.get(row.bagId)! < row.shownAt) latest.set(row.bagId, row.shownAt);
      return latest;
    } catch (error) {
      this.logger.warn(`Could not read recent impressions: ${error instanceof Error ? error.name : 'error'}`);
      return new Map();
    }
  }

  /** `_id` is `<surface>:<requestId>:<bagId>`, so recording the same request twice creates nothing new. Returns how many were new. */
  async recordShown(input: { userId: string; surface: ImpressionSurface; requestId: string; algoVersion: string; items: ShownBag[]; now?: Date }): Promise<number> {
    if (input.items.length === 0) return 0;
    const now = input.now ?? new Date();
    try {
      const result = await this.impressions.bulkWrite(
        input.items.map((item, index) => {
          const _id = `${input.surface}:${input.requestId}:${item.bagId}`;
          return {
            updateOne: {
              filter: { _id },
              update: {
                $setOnInsert: {
                  userId: input.userId,
                  bagId: item.bagId,
                  restaurantId: item.restaurantId,
                  surface: input.surface,
                  requestId: input.requestId,
                  position: index + 1,
                  algoVersion: input.algoVersion,
                  reasonCodes: item.reasonCodes ?? [],
                  shownAt: now,
                  clickedAt: null,
                  addedToCartAt: null,
                  orderedAt: null,
                  orderId: null,
                  attributionRule: null,
                  purgeAt: addDays(now, RETENTION_DAYS),
                },
              },
              upsert: true,
            },
          };
        }),
        { ordered: false },
      );
      return result.upsertedCount;
    } catch (error) {
      this.logger.warn(`Could not record ${input.items.length} impression(s) for ${input.surface}: ${error instanceof Error ? error.name : 'error'}`);
      return 0;
    }
  }
}
