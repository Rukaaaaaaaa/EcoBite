import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';

import { appConfig, type AppConfig } from '../config/app.config.js';
import {
  type EmailVerificationDoc,
  Models,
  type UserDoc,
  userIdFilter,
} from '../database/schemas.js';
import {
  addMinutes,
  DomainError,
  EMAIL_CODE_LENGTH,
  EMAIL_CODE_MAX_ATTEMPTS,
  EMAIL_CODE_RESEND_SECONDS,
  EMAIL_CODE_TTL_MINUTES,
  toBusinessIso,
} from '../domain/index.js';
import { EmailCodeSender } from './email-code-sender.js';

export interface EmailCodeSent {
  /** Where the code went (the account's current email). */
  email: string;
  /** No new code before this many seconds. */
  resendAfterSeconds: number;
  /** The code stops working after this many seconds. */
  expiresInSeconds: number;
}

/**
 * Email verification of a signed-in account with a 4-digit code:
 * `crypto.randomInt`, stored as an HMAC (never in clear), valid 10 minutes,
 * at most 5 guesses, a new code at most every 60 s. Success sets
 * `emailVerified: true` on the account; changing the email resets it
 * (`AuthService.updateProfile` calls `forget`).
 */
@Injectable()
export class EmailVerificationService {
  private readonly logger = new Logger(EmailVerificationService.name);

  constructor(
    @InjectModel(Models.User) private readonly users: Model<UserDoc>,
    @InjectModel(Models.EmailVerification)
    private readonly codes: Model<EmailVerificationDoc>,
    @Inject(appConfig.KEY) private readonly config: AppConfig,
    private readonly sender: EmailCodeSender,
  ) {}

  /** Emails a new code to the account's current address (replaces any previous code). */
  async sendCode(userId: string): Promise<EmailCodeSent> {
    const user = await this.requireUser(userId);
    if (user.emailVerified) {
      throw new DomainError(
        'email_already_verified',
        'This email is already verified',
      );
    }

    const now = new Date();
    const pending = await this.codes.findById(userId).lean();
    if (
      pending &&
      pending.email === user.email &&
      pending.resendAt > toBusinessIso(now)
    ) {
      const retryAfterSeconds = Math.ceil(
        (Date.parse(pending.resendAt) - now.getTime()) / 1000,
      );
      throw new DomainError(
        'email_code_too_soon',
        `Wait ${retryAfterSeconds}s before asking for a new code`,
        429,
        { retryAfterSeconds },
      );
    }

    const code = String(randomInt(0, 10 ** EMAIL_CODE_LENGTH)).padStart(
      EMAIL_CODE_LENGTH,
      '0',
    );
    // Send first: if the mail server refuses, no cooldown blocks the next try.
    try {
      await this.sender.send(user.email, code);
    } catch (error) {
      this.logger.error(
        `Verification email to ${user.email} failed`,
        error as Error,
      );
      throw new DomainError(
        'email_send_failed',
        'The verification email could not be sent, try again',
        502,
      );
    }

    const expires = addMinutes(now, EMAIL_CODE_TTL_MINUTES);
    await this.codes.updateOne(
      { _id: userId },
      {
        $set: {
          email: user.email,
          codeHash: this.hash(userId, code),
          attempts: 0,
          expiresAt: toBusinessIso(expires),
          resendAt: toBusinessIso(
            new Date(now.getTime() + EMAIL_CODE_RESEND_SECONDS * 1000),
          ),
          purgeAt: expires,
        },
      },
      { upsert: true },
    );
    return {
      email: user.email,
      resendAfterSeconds: EMAIL_CODE_RESEND_SECONDS,
      expiresInSeconds: EMAIL_CODE_TTL_MINUTES * 60,
    };
  }

  /** Checks a code; on success the account's email is verified. Idempotent once verified. */
  async verifyCode(userId: string, code: string): Promise<UserDoc> {
    const user = await this.requireUser(userId);
    if (user.emailVerified) return user;

    // Count the guess atomically, only while the code is usable.
    const now = toBusinessIso();
    const pending = await this.codes
      .findOneAndUpdate(
        {
          _id: userId,
          email: user.email,
          expiresAt: { $gt: now },
          attempts: { $lt: EMAIL_CODE_MAX_ATTEMPTS },
        },
        { $inc: { attempts: 1 } },
        { new: true },
      )
      .lean();

    if (!pending) {
      const existing = await this.codes.findById(userId).lean();
      if (!existing || existing.email !== user.email) {
        throw new DomainError(
          'email_code_missing',
          'Ask for a verification code first',
          400,
        );
      }
      if (existing.expiresAt <= now) {
        throw new DomainError(
          'email_code_expired',
          'The code has expired, ask for a new one',
          410,
        );
      }
      throw new DomainError(
        'email_code_locked',
        'Too many wrong codes, ask for a new one',
        429,
        { attemptsLeft: 0 },
      );
    }

    if (!this.matches(pending.codeHash, userId, code)) {
      const attemptsLeft = EMAIL_CODE_MAX_ATTEMPTS - pending.attempts;
      throw new DomainError(
        'email_code_invalid',
        'Wrong verification code',
        400,
        { attemptsLeft },
      );
    }

    // Only if the email is still the one the code was sent to.
    const verified = await this.users
      .findOneAndUpdate(
        { ...userIdFilter(userId), email: pending.email },
        { $set: { emailVerified: true, updatedAt: toBusinessIso() } },
        { new: true },
      )
      .lean();
    await this.codes.deleteOne({ _id: userId });
    if (!verified) {
      throw new DomainError(
        'email_code_missing',
        'The email changed, ask for a new code',
        400,
      );
    }
    return verified;
  }

  /** Drops the pending code (the email changed: an old code must not verify the new address). */
  async forget(userId: string): Promise<void> {
    await this.codes.deleteOne({ _id: userId });
  }

  private async requireUser(userId: string): Promise<UserDoc> {
    const user = await this.users.findOne(userIdFilter(userId)).lean();
    if (!user)
      throw new DomainError('account_not_found', 'Account not found', 404);
    return user;
  }

  /** Bound to the account, keyed with the server secret: a leaked hash cannot be brute-forced offline. */
  private hash(userId: string, code: string): string {
    return createHmac('sha256', this.config.jwtSecret)
      .update(`email-code:${userId}:${code}`)
      .digest('hex');
  }

  private matches(expectedHash: string, userId: string, code: string): boolean {
    const actual = Buffer.from(this.hash(userId, code), 'hex');
    const expected = Buffer.from(expectedHash, 'hex');
    return (
      actual.length === expected.length && timingSafeEqual(actual, expected)
    );
  }
}
