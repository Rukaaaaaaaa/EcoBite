import { Injectable, Logger } from '@nestjs/common';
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
    await this.reserveStock(quantities);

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
      await this.releaseStock([...quantities].map(([foodBagId, quantity]) => ({ foodBagId, quantity })));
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
  async advanceRestaurant(orderId: string): Promise<Order> {
    const before = await this.requireOrder(orderId);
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

  private async expireOverdue(filter: { userId?: string }): Promise<void> {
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
    await this.releaseStock(order.items);
    await this.payments.updateMany({ orderId: order.id, status: 'pending' }, { $set: { status: 'expired' } });
  }

  /** Conditional decrements; if one bag is short, the ones already taken are put back. */
  private async reserveStock(quantities: Map<string, number>): Promise<void> {
    const taken: { foodBagId: string; quantity: number }[] = [];
    for (const [foodBagId, quantity] of quantities) {
      const result = await this.bags.updateOne({ _id: foodBagId, left: { $gte: quantity } }, { $inc: { left: -quantity } });
      if (result.modifiedCount === 0) {
        await this.releaseStock(taken);
        throw new DomainError('bag_unavailable', `Not enough bags left: ${foodBagId}`);
      }
      taken.push({ foodBagId, quantity });
    }
  }

  private async releaseStock(items: { foodBagId: string; quantity: number }[]): Promise<void> {
    for (const { foodBagId, quantity } of items) {
      await this.bags.updateOne({ _id: foodBagId }, { $inc: { left: quantity } });
    }
  }

  private async nextSequence(name: string): Promise<number> {
    const counter = await this.counters
      .findOneAndUpdate({ _id: name }, { $inc: { seq: 1 } }, { upsert: true, new: true })
      .lean();
    return counter!.seq;
  }
}
