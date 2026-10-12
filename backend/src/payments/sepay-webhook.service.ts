import { Inject, Injectable, Logger, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';

import { appConfig, type AppConfig } from '../config/app.config.js';
import { type BankTransactionDoc, Models } from '../database/schemas.js';
import { toBusinessIso } from '../domain/index.js';
import { PaymentsService } from './payments.service.js';
import { decideMatched, extractTransferNote, isSepayAuthorized, type SepayResult, type SepayTransaction } from './sepay.js';

export interface SepayWebhookAnswer {
  /** SePay retries a delivery unless it gets `{ success: true }` with 200/201. */
  success: true;
  result: SepayResult;
  duplicate?: true;
}

const DUPLICATE_KEY = 11000;

/**
 * Real bank confirmation (D-29): SePay reports money that reached the receiving
 * account; a transfer note + amount that cover a pending payment session pay
 * its order through `PaymentsService.applyOutcome`, exactly like the simulator.
 * Anything else is stored for a person to look at and changes nothing.
 */
@Injectable()
export class SepayWebhookService {
  private readonly logger = new Logger('SepayWebhook');

  constructor(
    @InjectModel(Models.BankTransaction) private readonly transactions: Model<BankTransactionDoc>,
    @Inject(appConfig.KEY) private readonly config: AppConfig,
    private readonly payments: PaymentsService,
  ) {}

  async handle(authorization: string | undefined, tx: SepayTransaction): Promise<SepayWebhookAnswer> {
    const { webhookKey } = this.config.sepay;
    if (!webhookKey) throw new NotFoundException();
    if (!isSepayAuthorized(authorization, webhookKey)) throw new UnauthorizedException();

    const _id = `sepay_${tx.id}`;
    const transferNote = extractTransferNote(tx);
    try {
      // Claim the transaction first: a second delivery (retry, double click) stops here.
      await this.transactions.create({
        _id,
        provider: 'sepay',
        result: 'processing',
        transferNote,
        paymentId: null,
        orderId: null,
        amount: tx.transferAmount,
        content: tx.content ?? '',
        raw: { ...tx },
        receivedAt: toBusinessIso(),
      });
    } catch (error) {
      if ((error as { code?: number }).code !== DUPLICATE_KEY) throw error;
      const seen = await this.transactions.findById(_id).lean();
      return { success: true, result: seen?.result === 'processing' || !seen ? 'unmatched' : seen.result, duplicate: true };
    }

    try {
      const outcome = await this.process(tx, transferNote);
      await this.transactions.updateOne({ _id }, { $set: outcome });
      if (outcome.result === 'underpaid' || outcome.result === 'unmatched') {
        this.logger.warn(
          `SePay ${tx.id}: ${outcome.result} (${tx.transferAmount} VND, note ${transferNote ?? 'none'}, "${tx.content ?? ''}") needs a manual check`,
        );
      }
      return { success: true, result: outcome.result };
    } catch (error) {
      // Let SePay deliver it again.
      await this.transactions.deleteOne({ _id });
      throw error;
    }
  }

  private async process(
    tx: SepayTransaction,
    transferNote: string | null,
  ): Promise<{ result: SepayResult; paymentId: string | null; orderId: string | null }> {
    if (tx.transferType !== 'in') return { result: 'ignored', paymentId: null, orderId: null };
    const session = transferNote ? await this.payments.findPendingByTransferNote(transferNote) : null;
    if (!session) return { result: 'unmatched', paymentId: null, orderId: null };

    const result = decideMatched(tx.transferAmount, session.amount);
    if (result === 'paid') await this.payments.applyOutcome(session.id, 'success');
    return { result, paymentId: session.id, orderId: session.orderId };
  }
}
