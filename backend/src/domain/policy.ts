import type {
  Money,
  OrderExceptionStatus,
  OrderStatus,
} from './types/index.js';

/**
 * Business rules shared with the app (`src/constants/policy.ts`,
 * `src/constants/order-status.ts`). Keep both copies in sync.
 */

/** Discount when the customer brings their own box, per bag. */
export const OWN_BOX_DISCOUNT_PER_BAG: Money = 2000;

/** Bags are held this long while waiting for payment. */
export const PAYMENT_HOLD_MINUTES = 10;

/** After a failed payment the order/bags are kept this long for a retry. */
export const PAYMENT_RETRY_MINUTES = 5;

/** Email verification code: 4 digits from `crypto.randomInt`, stored hashed. */
export const EMAIL_CODE_LENGTH = 4;

/**
 * A code is valid this long. A registration waiting for its code (no account
 * yet) disappears when its last code expires: the customer registers again.
 */
export const EMAIL_CODE_TTL_MINUTES = 5;

/** Wrong guesses allowed per code; then a new code must be requested. */
export const EMAIL_CODE_MAX_ATTEMPTS = 5;

/** Seconds before another code can be sent. */
export const EMAIL_CODE_RESEND_SECONDS = 60;

/** Pickup times: every 30 minutes from 16:30 to 21:30, 5 places each. */
export const PICKUP_SLOT_STEP_MINUTES = 30;
export const PICKUP_SLOT_FIRST = '16:30';
export const PICKUP_SLOT_LAST = '21:30';
export const PICKUP_SLOT_CAPACITY = 5;

/** All dates and times of the business are local to Vietnam. */
export const BUSINESS_TIME_ZONE = 'Asia/Ho_Chi_Minh';

/** Main lifecycle order. Index = stage number - 1. */
export const ORDER_STATUS_SEQUENCE: readonly OrderStatus[] = [
  'placed',
  'paid',
  'preparing',
  'ready',
  'qr_verified',
  'picked_up',
];

/** Terminal exception states, outside the main sequence. */
export const ORDER_EXCEPTION_STATUSES: readonly OrderExceptionStatus[] = [
  'cancelled',
  'expired',
];

/** A customer may cancel only before the restaurant starts preparing. */
export const CANCELLABLE_STATUSES: readonly OrderStatus[] = ['placed', 'paid'];

/** Orders that still hold stock and a pickup slot. */
export const ACTIVE_ORDER_STATUSES: readonly OrderStatus[] = [
  'placed',
  'paid',
  'preparing',
  'ready',
  'qr_verified',
];
