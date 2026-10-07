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
  /** Gmail: smtp.gmail.com:465, SMTP_USER = the Gmail address, SMTP_PASS = a Google "App password". */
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
    throw new Error('Set SMTP_USER and SMTP_PASS: OTP emails cannot be sent');

  return {
    isProduction,
    port: Number(process.env.PORT || 3000),
    /** Empty outside production = start a throwaway in-memory MongoDB. */
    mongodbUri: isProduction
      ? required('MONGODB_URI', '')
      : (process.env.MONGODB_URI || ''),
    jwtSecret: required('JWT_SECRET', 'dev-only-secret-change-me'),
    jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
    /** Where OTP emails go out. Not configured (development) = the code is only written to the server log. */
    mail: { ...mail, configured: mailConfigured },
    /** Fixed OTP for development while no mail account is configured. Empty = random code. */
    otpDevCode:
      process.env.OTP_DEV_CODE ||
      (isProduction || mailConfigured ? '' : '1234'),
    /** Fills an empty database with the app's demo data on startup. */
    seedIfEmpty: bool(process.env.SEED_IF_EMPTY, !isProduction),
    /** Mounts `/api/dev/*` (stand-ins for the restaurant/staff side and the bank). Never in production. */
    devRoutes: !isProduction && bool(process.env.DEV_ROUTES, true),
    /**
     * Simulated bank: a new payment session resolves by itself after this many ms
     * (0 = stays pending until `/api/dev/payments/:id/resolve`). No real provider is integrated.
     */
    paymentSimulator: {
      resolveAfterMs: Number(
        process.env.PAYMENT_SIMULATOR_RESOLVE_AFTER_MS ||
          (isProduction ? 0 : 4000),
      ),
      outcome: (process.env.PAYMENT_SIMULATOR_OUTCOME || 'success') as Exclude<
        PaymentStatus,
        'pending'
      >,
    },
    bank: {
      bank: process.env.BANK_NAME || 'Vietcombank (demo)',
      accountName: process.env.BANK_ACCOUNT_NAME || 'CTY TNHH ECOBITE',
      accountNumber: process.env.BANK_ACCOUNT_NUMBER || '0000 1234 5678',
      isDemo: !process.env.BANK_ACCOUNT_NUMBER,
    },
  };
});

export type AppConfig = ConfigType<typeof appConfig>;
