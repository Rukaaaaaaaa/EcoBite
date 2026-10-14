import type { Money } from '@/types';

/** Business rules taken from the reference. Pure constants, no logic. */

/** Discount when the customer brings their own box, per bag. */
export const OWN_BOX_DISCOUNT_PER_BAG: Money = 2000;

/** Bags are held this long while waiting for payment (screens 7.1, 7.5). */
export const PAYMENT_HOLD_MINUTES = 10;

/** After a failed payment the order/bags are kept this long for a retry (screen 7.4). */
export const PAYMENT_RETRY_MINUTES = 5;

/** The QR screen turns into the "waiting for bank" phase after this long (screens 7.1 → 7.2). */
export const PAYMENT_WAITING_PHASE_AFTER_MS = 4000;

/** How often the payment status is polled. */
export const PAYMENT_POLL_INTERVAL_MS = 1500;

/** Impact conventions: 1 bag ≈ 1.2 kg food ≈ 2.5 kg CO₂ ≈ 340 L water. */
export const IMPACT_PER_BAG = { foodKg: 1.2, co2Kg: 2.5, waterL: 340 } as const;

/** Fulfilment model. There is only self-pickup; this is a marker, not a switch. */
export const FULFILLMENT = 'SELF_PICKUP' as const;

export const APP_CITY = 'Hà Nội';

/**
 * Email verification code (same rules as the backend's `domain/policy.ts`):
 * 4 digits (the 4 boxes of reference 1.8), valid 5 minutes, 5 tries, and "Gửi lại mã" after 60 s (reference 1.8 counts down from 60).
 * A registration (no account yet) not verified within 5 minutes is gone: register again.
 */
export const EMAIL_CODE_LENGTH = 4;
export const EMAIL_CODE_TTL_MINUTES = 5;
export const EMAIL_CODE_MAX_ATTEMPTS = 5;
export const EMAIL_CODE_RESEND_SECONDS = 60;

/** Splash: brand moment before routing, long enough to read the logo and tagline (product decision: 2 s). */
export const SPLASH_DURATION_MS = 2000;
