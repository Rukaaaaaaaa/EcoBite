import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { InjectModel } from '@nestjs/mongoose';
import { Interval } from '@nestjs/schedule';
import type { Model } from 'mongoose';

import { CatalogService } from '../catalog/catalog.service.js';
import { createId, createSecretToken } from '../common/ids.js';
import {
  type CounterDoc,
  type FoodBagDoc,
  Models,
  ORDER_INTERNALS,
  type OrderDoc,
  type PaymentDoc,
  toEntity,
} from '../database/schemas.js';
import {
  addMinutes,
  buildOrderDrafts,
  cancelOrder,
  type Cart,
  type CartItem,
  type CheckoutResult,
  DomainError,
  confirmCashOrder,
  expireOrder,
  type FoodBag,
  formatOrderCode,
  getPickupWindow,
  isSlotPassed,
  isSlotWithinWindow,
  toBusinessMinutes,
  notFound,
  type Order,
  type OrderItem,
  PAYMENT_HOLD_MINUTES,
  type PickupQr,
  type PickupSlot,
  toBusinessDate,
  toBusinessIso,
  transitionOrder,
} from '../domain/index.js';

export interface CheckoutInput {
  items: { foodBagId: string; quantity: number; ownBox: boolean }[];
  pickupSlots: Record<string, PickupSlot>;
  promoCode?: string | null;
}

const toOrder = (doc: OrderDoc): Order => toEntity<Order>(doc, ORDER_INTERNALS);

const isTime = (value: unknown): value is string => typeof value === 'string' && /^\d{2}:\d{2}$/.test(value);

/**
 * Order lifecycle on the server. Every status change goes through the pure
 * rules in `domain/order-lifecycle` and is written with a compare-and-set on
 * the previous status, so two concurrent requests can never both apply.
 */
@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    @InjectModel(Models.Order) private readonly orders: Model<OrderDoc>,
    @InjectModel(Models.FoodBag) private readonly bags: Model<FoodBagDoc>,
    @InjectModel(Models.Payment) private readonly payments: Model<PaymentDoc>,
    @InjectModel(Models.Counter) private readonly counters: Model<CounterDoc>,
    private readonly catalog: CatalogService,
  ) {}

  // ------------------------------------------------------------------ checkout

  /**
   * Multi-restaurant checkout (D-1): ONE `placed` order per restaurant, sharing
   * a `checkoutId`. Prices come from the database, slots are checked against
   * the bags' pickup window and capacity, and stock is reserved atomically
   * (released again if the order expires or is cancelled).
   */
  async checkout(
    userId: string,
    input: CheckoutInput,
    now = new Date(),
    paymentMethod: 'bank_qr' | 'cash' = 'bank_qr',
  ): Promise<CheckoutResult> {
    if (input.items.length === 0) throw new DomainError('cart_empty', 'Cart is empty', 400);

    const bags = await this.catalog.findFoodBags([...new Set(input.items.map((i) => i.foodBagId))]);
    const bagById = new Map(bags.map((b) => [b.id, b]));
    const items: CartItem[] = input.items.map((line) => {
      const bag = bagById.get(line.foodBagId);
      if (!bag) throw new DomainError('bag_not_found', `Food bag not found: ${line.foodBagId}`, 400);
      return {
        foodBagId: bag.id,
        restaurantId: bag.restaurantId,
        name: bag.name,
        quantity: line.quantity,
        unitPrice: bag.price,
        originalPrice: bag.originalPrice,
        ownBox: line.ownBox,
      };
    });

    const promo = input.promoCode ? await this.catalog.getPromo(input.promoCode) : null;
    if (input.promoCode && !promo) throw new DomainError('promo_not_found', `Unknown promo code: ${input.promoCode}`, 400);

    const cart: Cart = { items, pickupSlots: input.pickupSlots ?? {}, promoCode: promo?.code ?? null };
    const drafts = buildOrderDrafts(cart, promo);

    const prepared = await Promise.all(
      drafts.map(async (draft) => {
        const restaurant = await this.catalog.getRestaurant(draft.restaurantId);
        if (!restaurant) throw notFound('restaurant', draft.restaurantId);
        const slot = await this.checkSlot(draft.restaurantId, draft.pickupSlot, draft.items, bagById, now);
        return { draft, restaurant, slot };
      }),
    );

    const quantities = new Map<string, number>();
    for (const item of items) quantities.set(item.foodBagId, (quantities.get(item.foodBagId) ?? 0) + item.quantity);
    const slotsByBag = new Map(prepared.flatMap(({ draft, slot }) => draft.items.map((i) => [i.foodBagId, slot] as const)));
    const reserved = await this.reserveStock(quantities, userId, slotsByBag);

    try {
      const checkoutId = createId('chk');
      const iso = toBusinessIso(now);
      const holdUntil = toBusinessIso(addMinutes(now, PAYMENT_HOLD_MINUTES));
      const created: Order[] = [];
      for (const { draft, restaurant, slot } of prepared) {
        const placed: Order = {
          id: createId('ord'),
          orderCode: formatOrderCode(now, await this.nextSequence('order')),
          checkoutId,
          userId,
          restaurantId: restaurant.id,
          pickupLocationId: restaurant.pickupLocationId,
          items: draft.items,
          money: draft.money,
          promoCode: draft.promoCode,
          status: 'placed',
          paymentStatus: 'pending',
          paymentMethod: 'bank_qr',
          pickupSlot: slot,
          pickupQr: null,
          cancellation: null,
          statusHistory: { placed: iso },
          createdAt: iso,
        };
        // Cash (D-33): no payment session; the order is confirmed now and paid at the counter.
        const order =
          paymentMethod === 'cash' ? confirmCashOrder(placed, this.issuePickupQr(placed, now), now) : placed;
        const { id, ...fields } = order;
        await this.orders.create({ _id: id, ...fields, holdUntil });
        created.push(order);
      }
      return { checkoutId, orders: created };
    } catch (error) {
      await this.releaseStock(reserved);
      throw error;
    }
  }

  /** The slot must be today, still ahead of the clock, a real pickup time, inside every bag's window, and not full. */
  private async checkSlot(
    restaurantId: string,
    slot: PickupSlot,
    items: OrderItem[],
    bagById: Map<string, FoodBag>,
    now: Date,
  ): Promise<PickupSlot> {
    const today = toBusinessDate(now);
    const invalid = (why: string) => new DomainError('pickup_slot_invalid', `Pickup time for ${restaurantId}: ${why}`, 400);
    if (!isTime(slot?.start) || !isTime(slot?.end)) throw invalid('malformed');
    if (slot.date !== today) throw invalid(`must be today (${today})`);
    if (isSlotPassed(slot, toBusinessMinutes(now))) {
      throw new DomainError('pickup_slot_passed', `Pickup time ${slot.start} has already passed`, 400);
    }
    const window = getPickupWindow(items.map((i) => bagById.get(i.foodBagId)!));
    if (!isSlotWithinWindow(slot, window)) throw invalid('outside the bags’ pickup window');
    const option = (await this.catalog.listPickupSlots(restaurantId, now)).find((o) => o.start === slot.start);
    if (!option) throw invalid('not an offered time');
    if (option.left <= 0) throw new DomainError('pickup_slot_full', `Pickup time ${option.label} is full`);
    return { label: option.label, date: option.date, start: option.start, end: option.end };
  }

  // ------------------------------------------------------------------ customer reads

  /** The account's orders, newest first. */
  async listOrders(userId: string): Promise<Order[]> {
    await this.expireOverdue({ userId });
    return (await this.orders.find({ userId }).sort({ createdAt: -1 }).lean()).map(toOrder);
  }

  /** Another account's order is "not found". */
  async getOrder(userId: string, orderId: string): Promise<Order> {
    return toOrder(await this.requireOwned(userId, orderId));
  }

  async getPickupQr(userId: string, orderId: string): Promise<PickupQr | null> {
    return (await this.requireOwned(userId, orderId)).pickupQr;
  }

  // ------------------------------------------------------------------ customer actions

  /** Only while `placed` / `paid`. A paid order gets a refund marked `pending`. */
  async cancel(userId: string, orderId: string, reason: string): Promise<Order> {
    const before = await this.requireOwned(userId, orderId);
    const order = await this.commit(before, cancelOrder(toOrder(before), { reason, cancelledBy: 'customer' }), null);
    await this.afterClosed(order);
    return order;
  }

  /** "Tôi đã nhận đủ túi": qr_verified -> picked_up. */
  async confirmReceived(userId: string, orderId: string): Promise<Order> {
    const before = await this.requireOwned(userId, orderId);
    return this.commit(before, transitionOrder(toOrder(before), 'picked_up'));
  }

  // ------------------------------------------------------------------ payment side (called by PaymentsService)

  /** A new payment session started: the bags stay held until its hold ends (Vietnam time). */
  async holdForPayment(orderId: string, holdUntil: string): Promise<void> {
    await this.orders.updateOne(
      { _id: orderId, status: 'placed' },
      { $set: { holdUntil, paymentStatus: 'pending' } },
    );
  }

  /** The PICKUP QR of an order. Opaque and unguessable: not the order id, not the order code. */
  private issuePickupQr(order: Pick<Order, 'id' | 'orderCode'>, at: Date): NonNullable<Order['pickupQr']> {
    return {
      kind: 'pickup',
      orderId: order.id,
      orderCode: order.orderCode,
      token: createSecretToken('pk'),
      issuedAt: toBusinessIso(at),
      verifiedAt: null,
    };
  }

  /** Payment succeeded: placed -> paid, and the PICKUP QR is issued. Idempotent. */
  async markPaid(orderId: string, at = new Date()): Promise<Order> {
    // Raw load: money that arrives just as the hold ends still pays a not-yet-swept order.
    const before = await this.load(orderId);
    if (before.paymentStatus === 'success') return toOrder(before);
    const paid = transitionOrder(toOrder(before), 'paid', at);
    return this.commit(
      before,
      {
        ...paid,
        paymentStatus: 'success',
        pickupQr: this.issuePickupQr({ id: orderId, orderCode: before.orderCode }, at),
      },
      null,
    );
  }

  /** Payment failed: the order stays `placed` until the retry window ends. */
  async markPaymentFailed(orderId: string, retryUntil: string): Promise<void> {
    await this.orders.updateOne(
      { _id: orderId, status: 'placed' },
      { $set: { paymentStatus: 'failed', holdUntil: retryUntil } },
    );
  }

  /** Hold ran out: placed -> expired (terminal), stock released. No-op if no longer `placed`. */
  async expire(orderId: string, at = new Date()): Promise<Order> {
    const before = await this.load(orderId);
    if (before.status !== 'placed') return toOrder(before);
    const order = await this.commit(before, expireOrder(toOrder(before), at), null);
    await this.afterClosed(order);
    return order;
  }

  // ------------------------------------------------------------------ restaurant / staff side

  /** Restaurant progress: paid -> preparing -> ready (the restaurant dashboard's job, later). */
  async advanceRestaurant(orderId: string, restaurantId?: string, expectedStatus?: 'paid' | 'preparing'): Promise<Order> {
    if (restaurantId && !(await this.orders.exists({ _id: orderId, restaurantId }))) throw notFound('order', orderId);
    const before = await this.requireOrder(orderId);
    if (restaurantId && before.restaurantId !== restaurantId) throw notFound('order', orderId);
    if (expectedStatus && before.status !== expectedStatus) throw new DomainError('order_changed', 'Đơn đã thay đổi. Vui lòng tải lại.', 409);
    const next = before.status === 'paid' ? 'preparing' : before.status === 'preparing' ? 'ready' : null;
    if (!next) throw new DomainError('illegal_transition', `Restaurant cannot advance an order in status ${before.status}`);
    return this.commit(before, transitionOrder(toOrder(before), next));
  }

  /** The pickup QR without the ownership check (staff / dev side). */
  async getPickupQrForStaff(orderId: string): Promise<PickupQr | null> {
    return (await this.requireOrder(orderId)).pickupQr;
  }

  /**
   * Staff scan (ready -> qr_verified). Rejects a token that is not this
   * order's pickup token (wrong value, another order's token, a payment QR,
   * an order without a pickup QR), a used QR, and an order that is not `ready`.
   */
  async verifyPickupQr(orderId: string, token: string): Promise<Order> {
    const before = await this.requireOrder(orderId);
    if (!before.pickupQr || before.pickupQr.token !== token) {
      throw new DomainError('pickup_qr_invalid', 'Invalid pickup QR', 400);
    }
    if (before.pickupQr.verifiedAt) throw new DomainError('pickup_qr_used', 'Pickup QR already used');
    if (before.status !== 'ready') {
      throw new DomainError('order_not_ready', `Order is not ready for pickup (${before.status})`);
    }
    const verified = transitionOrder(toOrder(before), 'qr_verified');
    return this.commit(before, { ...verified, pickupQr: { ...before.pickupQr, verifiedAt: toBusinessIso() } });
  }

  /** Restaurant reads always scope by the server-assigned restaurant, including expired holds. */
  async listRestaurantOrders(restaurantId: string): Promise<Order[]> {
    await this.expireOverdue({ restaurantId });
    return (await this.orders.find({ restaurantId }).sort({ createdAt: -1 }).lean()).map(toOrder);
  }

  async getRestaurantOrder(restaurantId: string, orderId: string): Promise<Order> {
    const scoped = await this.orders.exists({ _id: orderId, restaurantId });
    if (!scoped) throw notFound('order', orderId);
    return toOrder(await this.requireOrder(orderId));
  }

  async lookupRestaurantPickup(restaurantId: string, token: string): Promise<Order> {
    const doc = await this.orders.findOne({ restaurantId, 'pickupQr.token': token }).lean();
    if (!doc) throw new DomainError('pickup_qr_invalid', 'Mã nhận hàng không hợp lệ.', 400);
    if (doc.pickupQr?.verifiedAt) throw new DomainError('pickup_qr_used', 'Mã nhận hàng đã được xác minh.', 409);
    if (doc.status !== 'ready') throw new DomainError('order_not_ready', 'Đơn chưa sẵn sàng nhận.', 409);
    return toOrder(doc);
  }
  // ------------------------------------------------------------------ expiry

  /** Background sweep, so holds end even when nobody is looking at the order. */
  @Interval(30_000)
  async sweepExpired(): Promise<void> {
    try {
      await this.expireOverdue({});
    } catch (error) {
      this.logger.error('Expiry sweep failed', error as Error);
    }
  }

  private async expireOverdue(filter: { userId?: string; restaurantId?: string }): Promise<void> {
    const now = new Date();
    const overdue = await this.orders
      .find({ ...filter, status: 'placed', holdUntil: { $lte: toBusinessIso(now) } }, { _id: 1 })
      .lean();
    for (const { _id } of overdue) {
      try {
        await this.expire(_id, now);
      } catch (error) {
        if (!(error instanceof DomainError)) throw error; // lost a race: someone else moved it
      }
    }
  }

  // ------------------------------------------------------------------ helpers

  private async load(orderId: string): Promise<OrderDoc> {
    const doc = await this.orders.findById(orderId).lean();
    if (!doc) throw notFound('order', orderId);
    return doc;
  }

  /** Loads the order, expiring it first if its hold already ran out. */
  private async requireOrder(orderId: string): Promise<OrderDoc> {
    const doc = await this.load(orderId);
    if (doc.status === 'placed' && doc.holdUntil && doc.holdUntil <= toBusinessIso()) {
      await this.expire(orderId);
      return this.load(orderId);
    }
    return doc;
  }

  private async requireOwned(userId: string, orderId: string): Promise<OrderDoc> {
    const doc = await this.requireOrder(orderId);
    if (doc.userId !== userId) throw notFound('order', orderId);
    return doc;
  }

  /**
   * Writes `after` only if the order is still in the state it was read in.
   * `holdUntil` is left alone unless given.
   */
  private async commit(before: OrderDoc, after: Order, holdUntil?: string | null): Promise<Order> {
    const { id, ...fields } = after;
    const doc = await this.orders
      .findOneAndUpdate(
        { _id: id, status: before.status, paymentStatus: before.paymentStatus },
        { $set: { ...fields, ...(holdUntil !== undefined ? { holdUntil } : {}) } },
        { new: true },
      )
      .lean();
    if (!doc) throw new DomainError('order_changed', `Order ${before.orderCode} changed meanwhile, reload it`);
    return toOrder(doc);
  }

  /** A cancelled / expired order gives its bags back and its open payment sessions die. */
  private async afterClosed(order: Order): Promise<void> {
    const items = await Promise.all(order.items.map(async (i) => {
      const bag = await this.bags.findById(i.foodBagId).lean();
      const w = bag?.dashboard?.windows.find((w) => order.pickupSlot.start >= w.start && order.pickupSlot.end <= w.end);
      return { ...i, ...(w ? { windowKey: w.start.replace(':', '') + '_' + w.end.replace(':', ''), customerKey: this.customerKey(order.userId, order.pickupSlot.date) } : {}) };
    }));
    await this.releaseStock(items);
    await this.payments.updateMany({ orderId: order.id, status: 'pending' }, { $set: { status: 'expired' } });
  }

  /** Conditional decrements; if one bag is short, the ones already taken are put back. */
  private customerKey(userId: string, date: string) { return createHash('sha256').update(`${date}:${userId}`).digest('hex'); }
  private async reserveStock(quantities: Map<string, number>, userId: string, slots: Map<string, PickupSlot>) {
    const taken: { foodBagId: string; quantity: number; windowKey?: string; customerKey?: string }[] = [];
    for (const [foodBagId, quantity] of quantities) {
      const bag = await this.bags.findById(foodBagId).lean();
      const slot = slots.get(foodBagId)!;
      const metadata = bag?.dashboard;
      const window = metadata?.windows.find((w) => slot.start >= w.start && slot.end <= w.end);
      const windowKey = window ? window.start.replace(':', '') + '_' + window.end.replace(':', '') : undefined;
      const customerKey = metadata ? this.customerKey(userId, slot.date) : undefined;
      const weekday = (new Date(`${slot.date}T12:00:00+07:00`).getUTCDay() + 6) % 7;
      if (metadata && (!window || (metadata.repeatDays.length && !metadata.repeatDays.includes(weekday)))) {
        await this.releaseStock(taken);
        throw new DomainError('bag_unavailable', 'Sản phẩm không bán trong khung giờ hoặc ngày đã chọn.', 409);
      }
      const filter: Record<string, unknown> = { _id: foodBagId, merchantStatus: { $nin: ['draft', 'paused'] }, left: { $gte: quantity } };
      const increments: Record<string, number> = { left: -quantity, stockRevision: 1 };
      if (metadata && windowKey && customerKey) {
        filter.stockRevision = bag!.stockRevision;
        filter[`windowStock.${windowKey}`] = { $gte: quantity };
        if (metadata.perCustomerLimit !== null) {
          if (quantity > metadata.perCustomerLimit) { await this.releaseStock(taken); throw new DomainError('customer_limit', 'Vượt giới hạn mỗi khách.', 409); }
          filter[`customerStock.${customerKey}`] = { $not: { $gt: metadata.perCustomerLimit - quantity } };
        }
        increments[`windowStock.${windowKey}`] = -quantity;
        increments[`customerStock.${customerKey}`] = quantity;
      }
      const result = await this.bags.updateOne(filter, { $inc: increments });
      if (result.modifiedCount === 0) {
        await this.releaseStock(taken);
        throw new DomainError('bag_unavailable', `Not enough bags left: ${foodBagId}`);
      }
      taken.push({ foodBagId, quantity, windowKey, customerKey });
    }
    return taken;
  }

  private async releaseStock(items: { foodBagId: string; quantity: number; windowKey?: string; customerKey?: string }[]): Promise<void> {
    for (const { foodBagId, quantity, windowKey, customerKey } of items) {
      await this.bags.updateOne({ _id: foodBagId }, { $inc: { left: quantity, stockRevision: 1, ...(windowKey && customerKey ? { [`windowStock.${windowKey}`]: quantity, [`customerStock.${customerKey}`]: -quantity } : {}) } });
    }
  }

  private async nextSequence(name: string): Promise<number> {
    const counter = await this.counters
      .findOneAndUpdate({ _id: name }, { $inc: { seq: 1 } }, { upsert: true, new: true })
      .lean();
    return counter!.seq;
  }
}
