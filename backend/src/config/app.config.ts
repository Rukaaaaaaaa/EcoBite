import { registerAs } from '@nestjs/config';
import type { ConfigType } from '@nestjs/config';

import type { PaymentStatus } from '../domain/index.js';

const isProduction = process.env.NODE_ENV === 'production';

const required = (name: string, devDefault: string): string => {
  const value = process.env[name];
  if (value) return value;
  if (isProduction)
    throw new Error(`Missing required environment variable ${name}`);
  return devDefault;
};

const bool = (value: string | undefined, fallback: boolean): boolean =>
  value === undefined
    ? fallback
    : ['1', 'true', 'yes'].includes(value.toLowerCase());

export const appConfig = registerAs('app', () => {
  /** SMTP from `.env` (Mailtrap in development, see `.env.example`); unset host/port default to Gmail (465). */
  const mail = {
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port: Number(process.env.SMTP_PORT || 465),
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
    from:
      process.env.MAIL_FROM ||
      `EcoBite <${process.env.SMTP_USER || 'no-reply@ecobite.vn'}>`,
  };
  const mailConfigured = Boolean(mail.user && mail.pass);
  if (isProduction && !mailConfigured)
    throw new Error(
      'Set SMTP_USER and SMTP_PASS: verification emails cannot be sent',
    );

  /** SePay webhook key (D-29): set = real bank confirmation, the simulator never resolves a payment by itself. */
  const sepayWebhookKey = process.env.SEPAY_WEBHOOK_KEY?.trim() || '';

  return {
    isProduction,
    port: Number(process.env.PORT || 3000),
    /** Empty outside production = start a throwaway in-memory MongoDB. */
    mongodbUri: isProduction
      ? required('MONGODB_URI', '')
      : process.env.MONGODB_URI || '',
    jwtSecret: required('JWT_SECRET', 'dev-only-secret-change-me'),
    /** How long a login is remembered; renewed on every app launch (`POST /auth/refresh`). */
    jwtExpiresIn: process.env.JWT_EXPIRES_IN || '30d',
    /** Where verification emails go out (Mailtrap in development). Not configured = the code is only written to the server log. */
    mail: { ...mail, configured: mailConfigured },
    /**
     * Demo data may only ever be written to the throwaway in-memory database
     * (tests, offline development). A real database (Atlas) is the team's data:
     * this backend reads and updates it, it never seeds or wipes it.
     */
    seedAllowed: !isProduction && !process.env.MONGODB_URI,
    /** Mounts `/api/dev/*` (stand-ins for the restaurant/staff side and the bank). Never in production. */
    devRoutes: !isProduction && bool(process.env.DEV_ROUTES, true),
    /**
     * Simulated bank: a new payment session resolves by itself after this many ms
     * (0 = stays pending until `/api/dev/payments/:id/resolve`). No real provider is integrated.
     */
    paymentSimulator: {
      resolveAfterMs: sepayWebhookKey
        ? 0
        : Number(
            process.env.PAYMENT_SIMULATOR_RESOLVE_AFTER_MS ||
              (isProduction ? 0 : 60_000),
          ),
      outcome: (process.env.PAYMENT_SIMULATOR_OUTCOME || 'success') as Exclude<
        PaymentStatus,
        'pending'
      >,
    },
    /**
     * The AI service (`ai-assistant/service/server.py`). Empty URL = the assistant answers "unavailable"; there is no fallback to canned replies.
     * The key is shared with that service and never committed.
     */
    ai: {
      serviceUrl: (process.env.AI_SERVICE_URL || '').replace(/\/+$/, ''),
      serviceKey: process.env.AI_SERVICE_KEY || '',
      timeoutMs: Number(process.env.AI_SERVICE_TIMEOUT_MS || 6000),
    },
    bank: {
      bank: process.env.BANK_NAME || 'Vietcombank (demo)',
      accountName: process.env.BANK_ACCOUNT_NAME || 'CTY TNHH ECOBITE',
      accountNumber: process.env.BANK_ACCOUNT_NUMBER || '0000 1234 5678',
      isDemo: !process.env.BANK_ACCOUNT_NUMBER,
    },
    /**
     * NAPAS BIN of the receiving bank (970422 = MB Bank). Set together with
     * BANK_ACCOUNT_NUMBER to put a real, scannable VietQR on the payment screen;
     * otherwise the QR holds a mock string. The bank's answer is still simulated.
     */
    bankBin: process.env.BANK_ACCOUNT_NUMBER ? process.env.BANK_BIN?.trim() || '' : '',
    /**
     * Real bank confirmation through SePay (D-29): `POST /api/payments/webhook/sepay`
     * with `Authorization: Apikey <key>`. Empty = the route answers 404.
     */
    sepay: { webhookKey: sepayWebhookKey },
  };
});

export type AppConfig = ConfigType<typeof appConfig>;
