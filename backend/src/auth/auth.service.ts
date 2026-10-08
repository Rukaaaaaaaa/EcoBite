import { Inject, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectModel } from '@nestjs/mongoose';
import { compare, hash, hashSync } from 'bcryptjs';
import type { Model } from 'mongoose';
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';

import { appConfig, type AppConfig } from '../config/app.config.js';
import {
  type AreaDoc,
  Models,
  type OtpChallengeDoc,
  type UserDoc,
  userIdFilter,
} from '../database/schemas.js';
import {
  addMinutes,
  DomainError,
  isValidEmail,
  isValidPassword,
  isValidPhone,
  normalizeEmail,
  normalizePhone,
  OTP_MAX_ATTEMPTS,
  OTP_RESEND_SECONDS,
  OTP_TTL_MINUTES,
  toBusinessDate,
} from '../domain/index.js';
import { OtpSender } from './otp-sender.js';

/** What the app keeps in its auth session (same shape as the app's `AuthAccount`). */
export interface AuthAccount {
  id: string;
  phone: string;
  email: string;
  name: string;
  areaId: string | null;
  memberSince: string;
}

export interface AuthResult {
  accessToken: string;
  account: AuthAccount;
}

const BCRYPT_ROUNDS = 10;

/** Compared against when the account does not exist, so a wrong email and a wrong password take as long. */
const DUMMY_HASH = hashSync('not-a-real-password', BCRYPT_ROUNDS);

/** The shared `users` document -> what the app expects. */
const toAccount = (user: UserDoc): AuthAccount => ({
  id: String(user._id),
  phone: user.phone,
  email: user.email,
  name: user.fullName ?? '',
  areaId: user.selectedAreaId ?? null,
  // Month in Vietnam time (`createdAt` is stored in UTC).
  memberSince: user.createdAt
    ? toBusinessDate(new Date(user.createdAt)).slice(0, 7)
    : '',
});

/** False (not an exception) for hashes bcrypt cannot read, e.g. other writers' placeholder values. */
const passwordMatches = async (
  password: string,
  passwordHash: string,
): Promise<boolean> => {
  try {
    return await compare(password, passwordHash);
  } catch {
    return false;
  }
};

@Injectable()
export class AuthService {
  constructor(
    @InjectModel(Models.User) private readonly users: Model<UserDoc>,
    @InjectModel(Models.OtpChallenge)
    private readonly challenges: Model<OtpChallengeDoc>,
    @InjectModel(Models.Area) private readonly areas: Model<AreaDoc>,
    @Inject(appConfig.KEY) private readonly config: AppConfig,
    private readonly jwt: JwtService,
    private readonly otpSender: OtpSender,
  ) {}

  /** Checks the credentials, keeps them until the email OTP is verified and sends the OTP. */
  async register(input: {
    phone: string;
    email: string;
    password: string;
  }): Promise<{ resendAfterSeconds: number }> {
    if (!isValidPhone(input.phone))
      throw new DomainError('invalid_phone', 'Invalid phone number', 400);
    if (!isValidEmail(input.email))
      throw new DomainError('invalid_email', 'Invalid email', 400);
    if (!isValidPassword(input.password))
      throw new DomainError('weak_password', 'Password too weak', 400);

    const phone = normalizePhone(input.phone);
    const email = normalizeEmail(input.email);
    if (await this.users.exists({ phone }))
      throw new DomainError('phone_taken', 'Phone already registered');
    if (await this.users.exists({ email }))
      throw new DomainError('email_taken', 'Email already registered');

    const passwordHash = await hash(input.password, BCRYPT_ROUNDS);
    await this.challenges.updateOne(
      { _id: email },
      {
        $set: { phone, passwordHash },
        $setOnInsert: { attempts: 0, resendAt: new Date(0) },
      },
      { upsert: true },
    );
    return this.sendOtp(email);
  }

  /** (Re)sends the OTP of a pending registration by email, at most once per `OTP_RESEND_SECONDS`. */
  async sendOtp(rawEmail: string): Promise<{ resendAfterSeconds: number }> {
    const email = normalizeEmail(rawEmail);
    const challenge = await this.challenges.findById(email).lean();
    if (!challenge)
      throw new DomainError('registration_not_found', 'Register first', 404);

    const now = new Date();
    if (challenge.resendAt > now) {
      const wait = Math.ceil(
        (challenge.resendAt.getTime() - now.getTime()) / 1000,
      );
      throw new DomainError(
        'otp_too_soon',
        `Wait ${wait}s before asking again`,
        409,
      );
    }

    const code =
      this.config.otpDevCode || String(randomInt(0, 10_000)).padStart(4, '0');
    await this.challenges.updateOne(
      { _id: email },
      {
        $set: {
          codeHash: this.hashOtp(email, code),
          attempts: 0,
          resendAt: new Date(now.getTime() + OTP_RESEND_SECONDS * 1000),
          expiresAt: addMinutes(now, OTP_TTL_MINUTES),
        },
      },
    );
    await this.otpSender.send(email, code);
    return { resendAfterSeconds: OTP_RESEND_SECONDS };
  }

  /** Correct email OTP: the account is created and signed in. */
  async verifyOtp(rawEmail: string, code: string): Promise<AuthResult> {
    const email = normalizeEmail(rawEmail);
    const challenge = await this.challenges
      .findOneAndUpdate(
        {
          _id: email,
          expiresAt: { $gt: new Date() },
          attempts: { $lt: OTP_MAX_ATTEMPTS },
        },
        { $inc: { attempts: 1 } },
        { new: true },
      )
      .lean();
    if (!challenge || !this.otpMatches(challenge.codeHash, email, code)) {
      throw new DomainError('otp_invalid', 'Wrong or expired code', 400);
    }

    // The shared collection has no unique index (see UserSchema): check again right before creating.
    if (
      await this.users.exists({ $or: [{ email }, { phone: challenge.phone }] })
    ) {
      throw new DomainError('account_exists', 'Account already exists');
    }
    const now = new Date().toISOString();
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
        createdAt: now,
        updatedAt: now,
      })
    ).toObject();
    await this.challenges.deleteOne({ _id: email });
    return this.signIn(user);
  }

  /** Email or phone + password. */
  async login(identifier: string, password: string): Promise<AuthResult> {
    const trimmed = identifier.trim();
    const phone = normalizePhone(trimmed);
    const user = await this.users
      .findOne({
        $or: [{ email: trimmed.toLowerCase() }, ...(phone ? [{ phone }] : [])],
      })
      .lean();
    const ok = await passwordMatches(
      password,
      user?.passwordHash ?? DUMMY_HASH,
    );
    if (!user || !ok)
      throw new DomainError(
        'invalid_credentials',
        'Wrong email/phone or password',
        401,
      );
    return this.signIn(user);
  }

  async getAccount(userId: string): Promise<AuthAccount> {
    const user = await this.users.findOne(userIdFilter(userId)).lean();
    if (!user)
      throw new DomainError('account_not_found', 'Account not found', 404);
    return toAccount(user);
  }

  /** Create Profile / Edit Profile / Select Location. Phone and email are read-only. */
  async updateProfile(
    userId: string,
    input: { name?: string; areaId?: string },
  ): Promise<AuthAccount> {
    const $set: Partial<UserDoc> = { updatedAt: new Date().toISOString() };
    if (input.name !== undefined) {
      const name = input.name.trim();
      if (name.length < 2)
        throw new DomainError(
          'invalid_name',
          'Name needs at least 2 characters',
          400,
        );
      $set.fullName = name;
    }
    if (input.areaId !== undefined) {
      if (!(await this.areas.exists({ _id: input.areaId })))
        throw new DomainError('area_not_found', 'Unknown area', 400);
      // Select Location comes right after the (mock) Location Permission screen.
      $set.selectedAreaId = input.areaId;
      $set.locationPermission = true;
    }
    const user = await this.users
      .findOneAndUpdate(userIdFilter(userId), { $set }, { new: true })
      .lean();
    if (!user)
      throw new DomainError('account_not_found', 'Account not found', 404);
    return toAccount(user);
  }

  private async signIn(user: UserDoc): Promise<AuthResult> {
    const accessToken = await this.jwt.signAsync({ sub: String(user._id) });
    return { accessToken, account: toAccount(user) };
  }

  private hashOtp(email: string, code: string): string {
    return createHmac('sha256', this.config.jwtSecret)
      .update(`${email}:${code}`)
      .digest('hex');
  }

  private otpMatches(
    expectedHash: string,
    email: string,
    code: string,
  ): boolean {
    const actual = Buffer.from(this.hashOtp(email, code), 'hex');
    const expected = Buffer.from(expectedHash, 'hex');
    return (
      actual.length === expected.length && timingSafeEqual(actual, expected)
    );
  }
}
