import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';

import { type OrderDoc, Models as DbModels } from '../database/schemas.js';
import { AiModels, ATTRIBUTION_RULE, ATTRIBUTION_WINDOW_HOURS } from './ai-data.constants.js';
import type { ImpressionDoc, NotificationDoc } from './ai-data.schemas.js';

export interface AttributionResult {
  orders: number;
  impressions: number;
  notifications: number;
}

/**
 * Links paid orders to what was shown before them (last touch, ATTRIBUTION_WINDOW_HOURS). The order is READ from `orders`
 * (`statusHistory.paid`, `items`, `status`); nothing about the order is copied except its id. Idempotent: every update only fills a
 * field that is still empty, so running it again (or concurrently) changes nothing.
 */
@Injectable()
export class AttributionService {
  private readonly logger = new Logger(AttributionService.name);

  constructor(
    @InjectModel(DbModels.Order) private readonly orders: Model<OrderDoc>,
    @InjectModel(AiModels.Impression) private readonly impressions: Model<ImpressionDoc>,
    @InjectModel(AiModels.Notification) private readonly notifications: Model<NotificationDoc>,
  ) {}

  /** One user's recent paid orders. Cheap enough to run after every batch of events. */
  async sweepUser(userId: string): Promise<AttributionResult> {
    const orders = await this.orders
      .find({ userId, 'statusHistory.paid': { $exists: true }, status: { $nin: ['cancelled', 'expired'] } })
      .sort({ createdAt: -1 })
      .limit(20)
      .lean();
    return this.attribute(orders as unknown as PaidOrder[]);
  }

  /** Every user with a recently paid order (for the dev funnel report). */
  async sweepRecent(sinceHours = 48, limit = 500): Promise<AttributionResult> {
    const since = new Date(Date.now() - sinceHours * 3_600_000);
    const candidates = await this.orders
      .find({ 'statusHistory.paid': { $exists: true }, status: { $nin: ['cancelled', 'expired'] } })
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();
    return this.attribute((candidates as unknown as PaidOrder[]).filter((o) => paidAt(o) !== null && paidAt(o)!.getTime() >= since.getTime()));
  }

  private async attribute(orders: PaidOrder[]): Promise<AttributionResult> {
    const result: AttributionResult = { orders: 0, impressions: 0, notifications: 0 };
    for (const order of orders) {
      const paid = paidAt(order);
      if (!paid) continue;
      result.orders += 1;
      const from = new Date(paid.getTime() - ATTRIBUTION_WINDOW_HOURS * 3_600_000);
      const bagIds = [...new Set((order.items ?? []).map((i) => i.foodBagId).filter(Boolean))];
      for (const bagId of bagIds) {
        try {
          const impression = await this.impressions.findOne({ userId: order.userId, bagId, orderId: null, shownAt: { $gte: from, $lte: paid } }).sort({ shownAt: -1 }).select('_id').lean();
          if (impression) {
            const done = await this.impressions.updateOne({ _id: impression._id, orderId: null }, { $set: { orderId: order._id, orderedAt: paid, attributionRule: ATTRIBUTION_RULE } });
            result.impressions += done.modifiedCount;
          }
          const notification = await this.notifications
            .findOne({ userId: order.userId, bagId, attributedOrderId: null, status: { $in: ['provider_accepted', 'opened'] }, decidedAt: { $gte: from, $lte: paid } })
            .sort({ decidedAt: -1 })
            .select('_id')
            .lean();
          if (notification) {
            const done = await this.notifications.updateOne({ _id: notification._id, attributedOrderId: null }, { $set: { attributedOrderId: order._id, attributedAt: paid } });
            result.notifications += done.modifiedCount;
          }
        } catch (error) {
          this.logger.warn(`Attribution skipped for one bag: ${error instanceof Error ? error.name : 'error'}`);
        }
      }
    }
    return result;
  }
}

interface PaidOrder {
  _id: string;
  userId: string;
  items?: { foodBagId: string }[];
  statusHistory?: { paid?: string };
}

const paidAt = (order: PaidOrder): Date | null => {
  const raw = order.statusHistory?.paid;
  const date = raw ? new Date(raw) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
};
