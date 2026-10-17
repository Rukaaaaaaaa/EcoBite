import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';

import { AiModels, IMPRESSION_SURFACES } from './ai-data.constants.js';
import type { ImpressionDoc, NotificationDoc } from './ai-data.schemas.js';

export interface FunnelRow {
  surface: string;
  shown: number;
  viewed: number;
  addedToCart: number;
  ordered: number;
  users: number;
}

export interface FunnelReport {
  days: number;
  since: string;
  /** Impressions recommended by each surface and what happened after: shown -> viewed -> added to cart -> ordered. */
  surfaces: FunnelRow[];
  notifications: { planned: number; suppressed: number; opened: number; attributedOrders: number };
}

/** Aggregate counts only (no user ids, no bag text): safe to look at in a demo. */
@Injectable()
export class FunnelService {
  constructor(
    @InjectModel(AiModels.Impression) private readonly impressions: Model<ImpressionDoc>,
    @InjectModel(AiModels.Notification) private readonly notifications: Model<NotificationDoc>,
  ) {}

  async report(days = 7, now = new Date()): Promise<FunnelReport> {
    const since = new Date(now.getTime() - days * 86_400_000);
    const rows = await this.impressions.aggregate<{ _id: string; shown: number; viewed: number; carted: number; ordered: number; users: string[] }>([
      { $match: { shownAt: { $gte: since } } },
      {
        $group: {
          _id: '$surface',
          shown: { $sum: 1 },
          viewed: { $sum: { $cond: [{ $ne: ['$clickedAt', null] }, 1, 0] } },
          carted: { $sum: { $cond: [{ $ne: ['$addedToCartAt', null] }, 1, 0] } },
          ordered: { $sum: { $cond: [{ $ne: ['$orderId', null] }, 1, 0] } },
          users: { $addToSet: '$userId' },
        },
      },
    ]);
    const bySurface = new Map(rows.map((r) => [r._id, r]));
    const surfaces: FunnelRow[] = IMPRESSION_SURFACES.map((surface) => {
      const r = bySurface.get(surface);
      return { surface, shown: r?.shown ?? 0, viewed: r?.viewed ?? 0, addedToCart: r?.carted ?? 0, ordered: r?.ordered ?? 0, users: r?.users.length ?? 0 };
    });

    const count = (filter: Record<string, unknown>) => this.notifications.countDocuments({ decidedAt: { $gte: since }, ...filter });
    const [planned, suppressed, opened, attributedOrders] = await Promise.all([
      count({ status: 'planned' }),
      count({ status: 'suppressed' }),
      count({ openedAt: { $ne: null } }),
      count({ attributedOrderId: { $ne: null } }),
    ]);
    return { days, since: since.toISOString(), surfaces, notifications: { planned, suppressed, opened, attributedOrders } };
  }
}
