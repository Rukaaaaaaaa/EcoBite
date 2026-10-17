import { Schema, Types } from 'mongoose';

import type {
  Area,
  Category,
  FoodBag,
  Order,
  PaymentSession,
  PaymentStatus,
  PickupLocation,
  Promo,
  Restaurant,
} from '../domain/index.js';

/**
 * Documents keep the app's string ids (`res_01`, `ord_…`) as `_id`, so ids are
 * identical in the database, the API and the app. Nested values are stored
 * as-is (`Mixed`); the domain layer validates them.
 */
export type Doc<T extends { id: string }, Extra = object> = Omit<T, 'id'> & {
  _id: string;
} & Extra;

const options = { versionKey: false, minimize: false } as const;
const mixed = { type: Schema.Types.Mixed };
const nullableMixed = { type: Schema.Types.Mixed, default: null };

export const Models = {
  Area: 'Area',
  Category: 'Category',
  Restaurant: 'Restaurant',
  FoodBag: 'FoodBag',
  PickupLocation: 'PickupLocation',
  Promo: 'Promo',
  User: 'User',
  EmailVerification: 'EmailVerification',
  OtpChallenge: 'OtpChallenge',
  Order: 'Order',
  Payment: 'Payment',
  BankTransaction: 'BankTransaction',
  AccountState: 'AccountState',
  Counter: 'Counter',
} as const;

// ---------------------------------------------------------------- catalog

export type AreaDoc = Doc<Area>;
export const AreaSchema = new Schema<AreaDoc>(
  { _id: String, name: String, city: String, restaurantCount: Number },
  options,
);

export type CategoryDoc = Doc<Category>;
export const CategorySchema = new Schema<CategoryDoc>(
  { _id: String, name: String, count: Number },
  options,
);

export type RestaurantDoc = Doc<Restaurant>;
export const RestaurantSchema = new Schema<RestaurantDoc>(
  {
    _id: String,
    name: { type: String, required: true },
    categoryId: String,
    areaId: { type: String, index: true },
    address: String,
    phone: String,
    location: mixed,
    distanceKm: Number,
    locationVerified: Boolean,
    locationSource: String,
    walkMinutes: Number,
    rating: Number,
    ratingCount: Number,
    art: String,
    pickupLocationId: String,
  },
  options,
);

export type FoodBagDoc = Doc<FoodBag> & { merchantStatus?: 'draft' | 'live' | 'paused'; dashboard?: import('../merchant/dashboard.types.js').BagInput; windowStock?: Record<string, number>; customerStock?: Record<string, number>; stockRevision?: number };
export const FoodBagSchema: Schema<FoodBagDoc> = new Schema<FoodBagDoc>(
  {
    _id: String,
    restaurantId: { type: String, required: true, index: true },
    name: { type: String, required: true },
    summary: String,
    originalPrice: { type: Number, required: true },
    price: { type: Number, required: true },
    /** Stock. Only ever changed with a conditional `$inc` (never read-modify-write). */
    left: { type: Number, required: true, min: 0 },
    pickupWindow: mixed,
    art: String,
    contents: [String],
    allergens: mixed,
    lastCall: Boolean,
    merchantStatus: { type: String, enum: ['draft', 'live', 'paused'] },
    dashboard: mixed,
    windowStock: mixed,
    customerStock: mixed,
    stockRevision: { type: Number, default: 0 },
  },
  options,
);

export type PickupLocationDoc = Doc<PickupLocation>;
export const PickupLocationSchema = new Schema<PickupLocationDoc>(
  {
    _id: String,
    restaurantId: String,
    label: String,
    address: String,
    location: mixed,
    instructions: String,
  },
  options,
);

/** `_id` is the promo code. */
export type PromoDoc = Omit<Promo, 'code'> & { _id: string };
export const PromoSchema = new Schema<PromoDoc>(
  {
    _id: String,
    label: String,
    minTotal: Number,
    amount: Number,
    percent: Number,
    cap: Number,
    expires: String,
    usable: Boolean,
    onlyVegan: Boolean,
  },
  options,
);

// ---------------------------------------------------------------- accounts

/**
 * The shared `users` collection of the `user` database, which another backend
 * also writes. Field names and formats follow the documents already there
 * (`fullName`, `selectedAreaId`, ISO-string timestamps, ObjectId `_id`).
 * Documents this backend did not create are read, never rewritten.
 */
export interface UserDoc {
  /** ObjectId for accounts created here; other writers may use strings (the seeded demo user is `usr_001`). */
  _id: Types.ObjectId | string;
  /** Normalised, e.g. `0912345678`. */
  phone: string;
  /** Lower-case. */
  email: string;
  /** bcrypt. */
  passwordHash: string;
  /** Empty until Create Profile. */
  fullName: string;
  avatar: string | null;
  /** `customer` for accounts created here; other writers may use other roles. */
  role: string;
  /** No SMS verification exists: always false for accounts created here. */
  phoneVerified: boolean;
  /** True once the current email was verified with a 4-digit code; reset when the email changes. */
  emailVerified: boolean;
  locationPermission: boolean;
  /** `Area.id` chosen on Select Location, `null` until then. */
  selectedAreaId: string | null;
  /** ISO-8601. */
  createdAt: string;
  /** ISO-8601. */
  updatedAt: string;
}
export const UserSchema = new Schema<UserDoc>(
  {
    // Mixed: other writers' documents keep whatever `_id` type they have (no casting).
    _id: { type: Schema.Types.Mixed, default: () => new Types.ObjectId() },
    phone: { type: String, required: true },
    email: { type: String, required: true },
    passwordHash: { type: String, required: true },
    fullName: { type: String, default: '' },
    avatar: { type: String, default: null },
    role: { type: String, default: 'customer' },
    phoneVerified: { type: Boolean, default: false },
    emailVerified: { type: Boolean, default: false },
    locationPermission: { type: Boolean, default: false },
    selectedAreaId: { type: String, default: null },
    createdAt: String,
    updatedAt: String,
  },
  // The collection is shared: never build indexes on it from here (no unique email/phone index).
  { ...options, autoIndex: false },
);

/** Filter for a user id as it appears in tokens and orders (`String(_id)`), whatever the stored `_id` type. */
export const userIdFilter = (id: string) => ({
  _id: {
    $in:
      Types.ObjectId.isValid(id) && /^[0-9a-f]{24}$/i.test(id)
        ? [id, new Types.ObjectId(id)]
        : [id],
  },
});

/**
 * The pending email-verification code of one account (`_id` = user id as in the
 * token). At most one per account: sending a new code replaces it. Our own
 * collection: the shared `users` document only gets `emailVerified`.
 */
export interface EmailVerificationDoc {
  _id: string;
  /** Address the code was sent to; a code for an old address never verifies a changed email. */
  email: string;
  /** HMAC-SHA256 of the code (never the code itself). */
  codeHash: string;
  /** Wrong + right guesses so far (max `EMAIL_CODE_MAX_ATTEMPTS`). */
  attempts: number;
  /** Vietnam time: the code stops working at this moment (10 min). */
  expiresAt: string;
  /** Vietnam time: no new code before this (60 s). */
  resendAt: string;
  /** Same moment as `expiresAt` as a BSON Date, for MongoDB's TTL index. */
  purgeAt: Date;
}
export const EmailVerificationSchema = new Schema<EmailVerificationDoc>(
  {
    _id: String,
    email: { type: String, required: true },
    codeHash: { type: String, required: true },
    attempts: { type: Number, default: 0 },
    expiresAt: { type: String, required: true },
    resendAt: { type: String, required: true },
    purgeAt: { type: Date, expires: 0 },
  },
  options,
);

/**
 * A registration waiting for its email code (`otpchallenges`, `_id` = the
 * lower-case email). The account does NOT exist yet: it is created in `users`
 * (with `emailVerified: true`) only when the code is verified, then this
 * document is deleted. A registration not verified in time disappears by
 * itself: MongoDB's TTL index removes it at `purgeAt` (5 minutes after the last
 * code), and the customer registers again.
 */
export interface OtpChallengeDoc {
  _id: string;
  email: string;
  /** Normalised phone (collected, not verified: there is no SMS). */
  phone: string;
  /** bcrypt, copied to the account on verification. */
  passwordHash: string;
  /** Always false here: a verified registration becomes a `users` document. */
  emailVerified: false;
  /** HMAC of the 4-digit code (never the code itself). */
  codeHash: string;
  /** Wrong + right guesses for the current code (max 5). */
  attempts: number;
  /** Vietnam time. */
  createdAt: string;
  /** Vietnam time: the current code (and the registration) expire at this moment (5 min). */
  expiresAt: string;
  /** Vietnam time: no new code before this (60 s). */
  resendAt: string;
  /** Same moment as `expiresAt` as a BSON Date, for the TTL index (deletes the registration). */
  purgeAt: Date;
}
export const OtpChallengeSchema = new Schema<OtpChallengeDoc>(
  {
    _id: String,
    email: { type: String, required: true },
    phone: { type: String, required: true },
    passwordHash: { type: String, required: true },
    emailVerified: { type: Boolean, default: false },
    codeHash: { type: String, required: true },
    attempts: { type: Number, default: 0 },
    createdAt: { type: String, required: true },
    expiresAt: { type: String, required: true },
    resendAt: { type: String, required: true },
    purgeAt: { type: Date, expires: 0 },
  },
  options,
);
OtpChallengeSchema.index({ phone: 1 });

// ---------------------------------------------------------------- orders & payments

export interface OrderInternals {
  /**
   * Vietnam time. A `placed` order expires once this passes: the payment hold (10 min), or
   * the retry window (5 min) after a failed payment. `null` once paid.
   */
  holdUntil: string | null;
}
export type OrderDoc = Doc<Order, OrderInternals>;
export const ORDER_INTERNALS = ['holdUntil'] as const;
export const OrderSchema = new Schema<OrderDoc>(
  {
    _id: String,
    orderCode: { type: String, required: true, unique: true },
    checkoutId: { type: String, required: true, index: true },
    userId: { type: String, required: true },
    restaurantId: { type: String, required: true },
    pickupLocationId: String,
    items: [mixed],
    money: mixed,
    promoCode: { type: String, default: null },
    status: { type: String, required: true },
    paymentStatus: { type: String, required: true },
    paymentMethod: String,
    pickupSlot: mixed,
    pickupQr: nullableMixed,
    cancellation: nullableMixed,
    statusHistory: mixed,
    createdAt: { type: String, required: true },
    holdUntil: { type: String, default: null },
  },
  options,
);
OrderSchema.index({ userId: 1, createdAt: -1 });
OrderSchema.index({ status: 1, holdUntil: 1 });
OrderSchema.index({ restaurantId: 1, 'pickupSlot.date': 1, status: 1 });

export interface PaymentInternals {
  userId: string;
  /** Simulated bank: when (Vietnam time) and how this pending session resolves by itself (`null` = only via the dev route). */
  simulatedResolveAt: string | null;
  simulatedOutcome: Exclude<PaymentStatus, 'pending'> | null;
}
export type PaymentDoc = Doc<PaymentSession, PaymentInternals>;
export const PAYMENT_INTERNALS = [
  'userId',
  'simulatedResolveAt',
  'simulatedOutcome',
] as const;
export const PaymentSchema = new Schema<PaymentDoc>(
  {
    _id: String,
    orderId: { type: String, required: true, index: true },
    orderCode: String,
    userId: { type: String, required: true },
    amount: Number,
    method: String,
    status: { type: String, required: true },
    qr: mixed,
    bank: mixed,
    holdExpiresAt: String,
    retryUntil: { type: String, default: null },
    createdAt: String,
    simulatedResolveAt: { type: String, default: null },
    simulatedOutcome: { type: String, default: null },
  },
  options,
);
PaymentSchema.index({ status: 1, simulatedResolveAt: 1 });
PaymentSchema.index({ 'bank.transferNote': 1, status: 1 });

/**
 * Every bank movement a provider webhook delivered (SePay, D-29), once:
 * `_id` = `sepay_<id>` makes a repeated delivery a duplicate. Kept as the audit
 * trail for the ones that need a person (`underpaid`, `unmatched`).
 */
export interface BankTransactionDoc {
  _id: string;
  provider: 'sepay';
  /** `processing` until handled; a failed handling deletes the claim so the retry runs again. */
  result: 'processing' | 'paid' | 'underpaid' | 'unmatched' | 'ignored';
  transferNote: string | null;
  paymentId: string | null;
  orderId: string | null;
  amount: number;
  content: string;
  /** The provider's whole payload, as received. */
  raw: Record<string, unknown>;
  receivedAt: string;
}
export const BankTransactionSchema = new Schema<BankTransactionDoc>(
  {
    _id: String,
    provider: { type: String, required: true },
    result: { type: String, required: true },
    transferNote: { type: String, default: null },
    paymentId: { type: String, default: null },
    orderId: { type: String, default: null },
    amount: Number,
    content: String,
    raw: mixed,
    receivedAt: { type: String, required: true },
  },
  options,
);

/** One line of a saved cart: only what the customer chose. Name and prices are read from the catalog again. */
export interface SavedCartLine {
  foodBagId: string;
  quantity: number;
  ownBox: boolean;
}

/**
 * What an account keeps between app launches and devices (D-32): its cart and
 * its favourites. `_id` = the user id. The backend's own collection
 * (`accountstates`); nothing is added to the shared `users` documents.
 */
export interface AccountStateDoc {
  _id: string;
  cart: SavedCartLine[];
  /** Favourite keys as the app builds them: `restaurant:res_02`, `food-bag:bag_04`. */
  favorites: string[];
  /**
   * Other per-account data the app keeps here, by name (D-37): `aiConversations` = the
   * AI chat history and the open conversation. Stored as the app sends it.
   */
  extras: Record<string, unknown>;
  updatedAt: string;
}
export const AccountStateSchema = new Schema<AccountStateDoc>(
  {
    _id: String,
    cart: { type: [{ _id: false, foodBagId: String, quantity: Number, ownBox: Boolean }], default: [] },
    favorites: { type: [String], default: [] },
    extras: { type: Schema.Types.Mixed, default: {} },
    updatedAt: String,
  },
  options,
);

/** Atomic sequences (`order` -> the NNN of `EB-YYMM-NNN`). */
export interface CounterDoc {
  _id: string;
  seq: number;
}
export const CounterSchema = new Schema<CounterDoc>(
  { _id: String, seq: Number },
  options,
);

// ---------------------------------------------------------------- mapping

/** `{ _id, ...rest }` -> `{ id, ...rest }`, dropping the given internal fields. */
export function toEntity<T>(
  doc: { _id: string },
  internal: readonly string[] = [],
): T {
  const { _id, ...rest } = doc as { _id: string } & Record<string, unknown>;
  for (const key of internal) delete rest[key];
  return { id: _id, ...rest } as T;
}

/** Inverse of `toEntity`. */
export function toDoc<T extends { id: string }>(entity: T): Doc<T> {
  const { id, ...rest } = entity;
  return { _id: id, ...rest } as Doc<T>;
}
