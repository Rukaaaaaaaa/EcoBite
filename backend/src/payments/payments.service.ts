import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Interval } from '@nestjs/schedule';
import type { Model } from 'mongoose';

import { createId } from '../common/ids.js';
import { appConfig, type AppConfig } from '../config/app.config.js';
import { Models, PAYMENT_INTERNALS, type PaymentDoc, toEntity } from '../database/schemas.js';
import {
  addMinutes,
  DomainError,
  notFound,
  orderCodeToTransferNote,
  PAYMENT_HOLD_MINUTES,
  PAYMENT_RETRY_MINUTES,
  type PaymentMethodId,
  type PaymentSession,
  type PaymentStatus,
} from '../domain/index.js';
import { OrdersService } from '../orders/orders.service.js';
import { PAYMENT_METHODS } from './payment-methods.js';

export type PaymentOutcome = Exclude<PaymentStatus, 'pending'>;

export interface SimulatorScenario {
  outcome: PaymentOutcome;
  /** 0 = sessions stay pending until resolved through the dev route. */
  resolveAfterMs: number;
}

const toSession = (doc: PaymentDoc): PaymentSession => toEntity<PaymentSession>(doc, PAYMENT_INTERNALS);

/**
 * Payment sessions: one PAYMENT QR + 10-minute hold per attempt, for ONE order
 * (D-6, D-18). There is no real bank integration: a simulator resolves
 * sessions (configurable, see `PAYMENT_SIMULATOR_*`). A real provider would
 * call `applyOutcome` from its webhook handler.
 */
@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);
  private scenario: SimulatorScenario;

  constructor(
    @InjectModel(Models.Payment) private readonly payments: Model<PaymentDoc>,
    @Inject(appConfig.KEY) private readonly config: AppConfig,
    private readonly orders: OrdersService,
  ) {
    this.scenario = { ...config.paymentSimulator };
  }

  listMethods() {
    return PAYMENT_METHODS;
  }

  /**
   * Current session of an order: the open one if there is one, otherwise a new
   * one (also the retry after a failure). Only `placed` orders can be paid.
   */
  async createPayment(userId: string, orderId: string, method: PaymentMethodId = 'bank_qr'): Promise<PaymentSession> {
    if (!PAYMENT_METHODS.find((m) => m.id === method)?.enabled) {
      throw new DomainError('payment_method_unavailable', `Payment method not available: ${method}`, 400);
    }
    const order = await this.orders.getOrder(userId, orderId);
    if (order.status !== 'placed') {
      throw new DomainError('order_not_payable', `Order ${order.orderCode} cannot be paid in status ${order.status}`);
    }

    const open = await this.payments.findOne({ orderId, status: 'pending' }).sort({ createdAt: -1 }).lean();
    if (open) {
      const current = await this.resolve(open);
      if (current.status === 'pending') return current;
      if (current.status === 'success' || current.status === 'expired') {
        throw new DomainError('order_not_payable', `Payment of ${order.orderCode} already ${current.status}`);
      }
    }

    const now = new Date();
    const id = createId('pay');
    const holdExpiresAt = addMinutes(now, PAYMENT_HOLD_MINUTES);
    const note = orderCodeToTransferNote(order.orderCode);
    const amount = order.money.total;
    const session: PaymentSession = {
      id,
      orderId,
      orderCode: order.orderCode,
      amount,
      method,
      status: 'pending',
      qr: {
        kind: 'payment',
        // A real integration would put a VietQR (NAPAS 247) string here.
        payload: `MOCK-PAYMENT|${id}|${amount}|${note}`,
        amount,
        reference: note,
        expiresAt: holdExpiresAt.toISOString(),
      },
      bank: { ...this.config.bank, transferNote: note },
      holdExpiresAt: holdExpiresAt.toISOString(),
      retryUntil: null,
      createdAt: now.toISOString(),
    };
    const { resolveAfterMs, outcome } = this.scenario;
    const { id: _id, ...fields } = session;
    await this.payments.create({
      _id,
      ...fields,
      userId,
      simulatedResolveAt: resolveAfterMs > 0 ? new Date(now.getTime() + resolveAfterMs) : null,
      simulatedOutcome: resolveAfterMs > 0 ? outcome : null,
    });
    await this.orders.holdForPayment(orderId, holdExpiresAt);
    return session;
  }

  /** Polled by the payment screen. */
  async getPayment(userId: string, paymentId: string): Promise<PaymentSession> {
    return this.resolve(await this.requireOwned(userId, paymentId));
  }

  /** New attempt for the same order after a `failed` one, inside the 5-minute retry window. */
  async retryPayment(userId: string, paymentId: string): Promise<PaymentSession> {
    const previous = await this.getPayment(userId, paymentId);
    if (previous.status !== 'failed' || !previous.retryUntil) {
      throw new DomainError('payment_not_retryable', 'Only a failed payment can be retried');
    }
    if (Date.now() >= Date.parse(previous.retryUntil)) {
      throw new DomainError('payment_retry_closed', 'Retry window has closed', 410);
    }
    return this.createPayment(userId, previous.orderId, previous.method);
  }

  /**
   * The bank's answer for a session (simulator, dev route, or a provider webhook
   * later). Only a `pending` session changes; repeated calls are harmless.
   */
  async applyOutcome(paymentId: string, outcome: PaymentOutcome, at = new Date()): Promise<PaymentSession> {
    const retryUntil = outcome === 'failed' ? addMinutes(at, PAYMENT_RETRY_MINUTES) : null;
    const doc = await this.payments
      .findOneAndUpdate(
        { _id: paymentId, status: 'pending' },
        { $set: { status: outcome, retryUntil: retryUntil?.toISOString() ?? null } },
        { new: true },
      )
      .lean();
    if (!doc) {
      const current = await this.payments.findById(paymentId).lean();
      if (!current) throw notFound('payment', paymentId);
      return toSession(current);
    }

    try {
      if (outcome === 'success') await this.orders.markPaid(doc.orderId, at);
      else if (outcome === 'failed') await this.orders.markPaymentFailed(doc.orderId, retryUntil!);
      else await this.orders.expire(doc.orderId, at);
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      // e.g. money arrived for an order that was cancelled meanwhile: needs a manual refund.
      this.logger.error(`Payment ${paymentId} is ${outcome} but order ${doc.orderId} could not follow: ${error.message}`);
    }
    return toSession(doc);
  }

  getScenario(): SimulatorScenario {
    return this.scenario;
  }

  /** Dev only: how the NEXT sessions resolve. */
  setScenario(next: SimulatorScenario): SimulatorScenario {
    this.scenario = next;
    return next;
  }

  /** Resolves sessions nobody is polling (simulated answer due, or hold over). */
  @Interval(5_000)
  async sweep(): Promise<void> {
    try {
      const now = new Date();
      const due = await this.payments
        .find({
          status: 'pending',
          $or: [{ simulatedResolveAt: { $lte: now } }, { holdExpiresAt: { $lte: now.toISOString() } }],
        })
        .lean();
      for (const doc of due) await this.resolve(doc);
    } catch (error) {
      this.logger.error('Payment sweep failed', error as Error);
    }
  }

  private async resolve(doc: PaymentDoc): Promise<PaymentSession> {
    if (doc.status !== 'pending') return toSession(doc);
    const now = Date.now();
    if (doc.simulatedResolveAt && doc.simulatedOutcome && doc.simulatedResolveAt.getTime() <= now) {
      return this.applyOutcome(doc._id, doc.simulatedOutcome, doc.simulatedResolveAt);
    }
    if (Date.parse(doc.holdExpiresAt) <= now) {
      return this.applyOutcome(doc._id, 'expired');
    }
    return toSession(doc);
  }

  private async requireOwned(userId: string, paymentId: string): Promise<PaymentDoc> {
    const doc = await this.payments.findById(paymentId).lean();
    if (!doc || doc.userId !== userId) throw notFound('payment', paymentId);
    return doc;
  }
}
