import { Inject, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { hash } from 'bcryptjs';
import type { Model } from 'mongoose';

import { appConfig, type AppConfig } from '../config/app.config.js';
import {
  Models,
  type OtpChallengeDoc,
  type UserDoc,
} from '../database/schemas.js';
import {
  addMinutes,
  DomainError,
  EMAIL_CODE_MAX_ATTEMPTS,
  EMAIL_CODE_RESEND_SECONDS,
  EMAIL_CODE_TTL_MINUTES,
  isValidEmail,
  isValidPassword,
  isValidPhone,
  normalizeEmail,
  normalizePhone,
  toBusinessIso,
} from '../domain/index.js';
import {
  emailCodeMatches,
  generateEmailCode,
  hashEmailCode,
} from './email-code.js';
import {
  type EmailCodeSent,
  EmailVerificationService,
} from './email-verification.service.js';

const BCRYPT_ROUNDS = 10;

/**
 * Registration with email verification BEFORE the account exists:
 *
 *  1. `register` stores the registration in `otpchallenges` (phone, email,
 *     password hash, `emailVerified: false`, hashed code) and emails a 4-digit code.
 *     Nothing is written to `users`.
 *  2. `verify` checks the code; if right, the account is created in `users`
 *     with `emailVerified: true` and the registration is deleted.
 *
 * Code rules: valid 5 minutes, 5 tries, a new code at most every 60 s. A
 * registration not verified in time is removed by MongoDB (TTL on `purgeAt`):
 * the customer registers again.
 */
@Injectable()
export class RegistrationService {
  constructor(
    @InjectModel(Models.User) private readonly users: Model<UserDoc>,
    @InjectModel(Models.OtpChallenge)
    private readonly challenges: Model<OtpChallengeDoc>,
    @Inject(appConfig.KEY) private readonly config: AppConfig,
    private readonly mailer: EmailVerificationService,
  ) {}

  /** Validates, keeps the registration (no account yet) and emails the first code. */
  async register(input: {
    phone: string;
    email: string;
    password: string;
  }): Promise<EmailCodeSent> {
    if (!isValidPhone(input.phone))
      throw new DomainError('invalid_phone', 'Invalid phone number', 400);
    if (!isValidEmail(input.email))
      throw new DomainError('invalid_email', 'Invalid email', 400);
    if (!isValidPassword(input.password))
      throw new DomainError('weak_password', 'Password too weak', 400);

    const phone = normalizePhone(input.phone);
    const email = normalizeEmail(input.email);
    // Only real accounts count; another unfinished registration does not block this one.
    if (await this.users.exists({ phone }))
      throw new DomainError('phone_taken', 'Phone already registered');
    if (await this.users.exists({ email }))
      throw new DomainError('email_taken', 'Email already registered');

    const code = generateEmailCode();
    await this.mailer.send(email, code); // first: a refused email leaves nothing behind

    const now = new Date();
    // Registering again (same email) replaces the previous attempt; an unfinished
    // registration of the same phone under another email is dropped.
    await this.challenges.deleteMany({ phone, _id: { $ne: email } });
    await this.challenges.replaceOne(
      { _id: email },
      {
        _id: email,
        email,
        phone,
        passwordHash: await hash(input.password, BCRYPT_ROUNDS),
        emailVerified: false,
        ...this.codeFields(email, code, now),
        createdAt: toBusinessIso(now),
      },
      { upsert: true },
    );
    return this.sent(email);
  }

  /** "Gửi lại mã": a new code (60 s cooldown); the registration lives 5 more minutes. */
  async resend(rawEmail: string): Promise<EmailCodeSent> {
    const email = normalizeEmail(rawEmail);
    const challenge = await this.requireChallenge(email);
    const now = new Date();
    if (challenge.resendAt > toBusinessIso(now)) {
      const retryAfterSeconds = Math.ceil(
        (Date.parse(challenge.resendAt) - now.getTime()) / 1000,
      );
      throw new DomainError(
        'email_code_too_soon',
        `Wait ${retryAfterSeconds}s before asking for a new code`,
        429,
        { retryAfterSeconds },
      );
    }
    const code = generateEmailCode();
    await this.mailer.send(email, code);
    await this.challenges.updateOne(
      { _id: email },
      { $set: this.codeFields(email, code, now) },
    );
    return this.sent(email);
  }

  /** Right code: the account is created (verified) and the registration removed. */
  async verify(rawEmail: string, code: string): Promise<UserDoc> {
    const email = normalizeEmail(rawEmail);
    const now = toBusinessIso();
    const challenge = await this.challenges
      .findOneAndUpdate(
        {
          _id: email,
          expiresAt: { $gt: now },
          attempts: { $lt: EMAIL_CODE_MAX_ATTEMPTS },
        },
        { $inc: { attempts: 1 } },
        { new: true },
      )
      .lean();

    if (!challenge) {
      const existing = await this.requireChallenge(email);
      if (existing.expiresAt <= now) {
        throw new DomainError(
          'registration_expired',
          'The code has expired: register again',
          410,
        );
      }
      throw new DomainError(
        'email_code_locked',
        'Too many wrong codes, ask for a new one',
        429,
        {
          attemptsLeft: 0,
        },
      );
    }
    if (
      !emailCodeMatches(
        this.config.jwtSecret,
        challenge.codeHash,
        `register:${email}`,
        code,
      )
    ) {
      throw new DomainError(
        'email_code_invalid',
        'Wrong verification code',
        400,
        {
          attemptsLeft: EMAIL_CODE_MAX_ATTEMPTS - challenge.attempts,
        },
      );
    }

    // The shared collection has no unique index (see UserSchema): check again right before creating.
    if (
      await this.users.exists({ $or: [{ email }, { phone: challenge.phone }] })
    ) {
      await this.challenges.deleteOne({ _id: email });
      throw new DomainError('account_exists', 'Account already exists');
    }
    const createdAt = toBusinessIso();
    const user = (
      await this.users.create({
        phone: challenge.phone,
        email,
        passwordHash: challenge.passwordHash,
        fullName: '',
        avatar: null,
        role: 'customer',
        phoneVerified: false,
        emailVerified: true,
        locationPermission: false,
        selectedAreaId: null,
        createdAt,
        updatedAt: createdAt,
      })
    ).toObject();
    await this.challenges.deleteOne({ _id: email });
    return user;
  }

  /** A registration that is gone (never made, verified, or expired and purged) means: register again. */
  private async requireChallenge(email: string): Promise<OtpChallengeDoc> {
    const challenge = await this.challenges.findById(email).lean();
    if (!challenge || challenge.expiresAt <= toBusinessIso()) {
      throw new DomainError(
        'registration_expired',
        'No registration waiting for this email (not made or expired): register again',
        410,
      );
    }
    return challenge;
  }

  private codeFields(email: string, code: string, now: Date) {
    const expires = addMinutes(now, EMAIL_CODE_TTL_MINUTES);
    return {
      codeHash: hashEmailCode(this.config.jwtSecret, `register:${email}`, code),
      attempts: 0,
      expiresAt: toBusinessIso(expires),
      resendAt: toBusinessIso(
        new Date(now.getTime() + EMAIL_CODE_RESEND_SECONDS * 1000),
      ),
      purgeAt: expires,
    };
  }

  private sent(email: string): EmailCodeSent {
    return {
      email,
      resendAfterSeconds: EMAIL_CODE_RESEND_SECONDS,
      expiresInSeconds: EMAIL_CODE_TTL_MINUTES * 60,
    };
  }
}
