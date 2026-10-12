import { timingSafeEqual } from 'node:crypto';

/**
 * SePay bank-transfer webhook (D-29): SePay watches the receiving account and
 * POSTs every movement here. Pure helpers only; `SepayWebhookService` does the I/O.
 * Payload: https://docs.sepay.vn/tich-hop-webhooks.html
 */
export interface SepayTransaction {
  /** SePay's transaction id: the same id may be delivered more than once. */
  id: number;
  gateway?: string;
  transactionDate?: string;
  accountNumber?: string;
  subAccount?: string | null;
  /** Payment code SePay recognised in the content (company setting "Cấu trúc mã thanh toán"), if any. */
  code?: string | null;
  content?: string | null;
  transferType: 'in' | 'out';
  transferAmount: number;
  referenceCode?: string;
  description?: string;
}

/** What happened to one delivered transaction (stored with it in `banktransactions`). */
export type SepayResult =
  | 'paid' // matched a pending payment, amount covered: order is now paid
  | 'underpaid' // matched, but less money than the order total: manual follow-up
  | 'unmatched' // no transfer note, or no pending payment for it (late / unknown): manual follow-up
  | 'ignored'; // outgoing transfer

/**
 * `EB` + YYMM + sequence (`orderCodeToTransferNote`), e.g. `EB2409017`; the
 * order code's dashes (`EB-2409-017`) are accepted too.
 */
const TRANSFER_NOTE = /EB-?(\d{4})-?(\d{3,})/;

/**
 * The order's transfer note in a transaction: SePay's recognised `code` first,
 * otherwise searched in the content. Banks may change case or add text around it.
 */
export function extractTransferNote(tx: Pick<SepayTransaction, 'code' | 'content'>): string | null {
  for (const text of [tx.code, tx.content]) {
    const match = text?.toUpperCase().match(TRANSFER_NOTE);
    if (match) return `EB${match[1]}${match[2]}`;
  }
  return null;
}

/** Outcome for a transaction matched to a pending payment of `amountDue` VND. */
export const decideMatched = (transferAmount: number, amountDue: number): Extract<SepayResult, 'paid' | 'underpaid'> =>
  transferAmount >= amountDue ? 'paid' : 'underpaid';

/** `Authorization: Apikey <key>` (SePay's format), compared in constant time. */
export function isSepayAuthorized(header: string | undefined, key: string): boolean {
  if (!key || !header) return false;
  const [scheme, value] = header.trim().split(/\s+/, 2);
  if (scheme?.toLowerCase() !== 'apikey' || !value) return false;
  const given = Buffer.from(value);
  const expected = Buffer.from(key);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
