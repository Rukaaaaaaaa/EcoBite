import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectModel } from '@nestjs/mongoose';
import { compare, hash, hashSync } from 'bcryptjs';
import type { Model } from 'mongoose';

import {
  type AreaDoc,
  Models,
  type UserDoc,
  userIdFilter,
} from '../database/schemas.js';
import {
  DomainError,
  isValidEmail,
  isValidPassword,
  isValidPhone,
  normalizeEmail,
  normalizePhone,
  toBusinessDate,
  toBusinessIso,
} from '../domain/index.js';
import { EmailVerificationService } from './email-verification.service.js';

/** What the app keeps in its auth session (same shape as the app's `AuthAccount`). */
export interface AuthAccount {
  id: string;
  phone: string;
  email: string;
  name: string;
  areaId: string | null;
  memberSince: string;
  /** False until the current email was verified with a 4-digit code. */
  emailVerified: boolean;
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
  emailVerified: user.emailVerified === true,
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
    @InjectModel(Models.Area) private readonly areas: Model<AreaDoc>,
    private readonly jwt: JwtService,
    private readonly emailVerification: EmailVerificationService,
  ) {}

  /**
   * Register (1.7): creates the account right away with `emailVerified: false`
   * and signs it in. The app then asks for a code (`POST /auth/email/send`);
   * the account can do nothing else until the email is verified.
   */
  async register(input: {
    phone: string;
    email: string;
    password: string;
  }): Promise<AuthResult> {
    if (!isValidPhone(input.phone))
      throw new DomainError('invalid_phone', 'Invalid phone number', 400);
    if (!isValidEmail(input.email))
      throw new DomainError('invalid_email', 'Invalid email', 400);
    if (!isValidPassword(input.password))
      throw new DomainError('weak_password', 'Password too weak', 400);

    const phone = normalizePhone(input.phone);
    const email = normalizeEmail(input.email);
    // The shared collection has no unique index (see UserSchema): check before creating.
    if (await this.users.exists({ phone }))
      throw new DomainError('phone_taken', 'Phone already registered');
    if (await this.users.exists({ email }))
      throw new DomainError('email_taken', 'Email already registered');

    const now = toBusinessIso();
    const user = (
      await this.users.create({
        phone,
        email,
        passwordHash: await hash(input.password, BCRYPT_ROUNDS),
        fullName: '',
        avatar: null,
        role: 'customer',
        phoneVerified: false,
        emailVerified: false,
        locationPermission: false,
        selectedAreaId: null,
        createdAt: now,
        updatedAt: now,
      })
    ).toObject();
    return this.signIn(user);
  }

  /** Checks a 4-digit email code; the verified account is returned. */
  async verifyEmail(userId: string, code: string): Promise<AuthAccount> {
    return toAccount(await this.emailVerification.verifyCode(userId, code));
  }

  /** Ordering needs a verified email (the app also keeps unverified accounts on the code screen). */
  async assertEmailVerified(userId: string): Promise<void> {
    const user = await this.users
      .findOne(userIdFilter(userId), { emailVerified: 1 })
      .lean();
    if (!user)
      throw new DomainError('account_not_found', 'Account not found', 404);
    if (!user.emailVerified)
      throw new DomainError(
        'email_not_verified',
        'Verify your email before ordering',
        403,
      );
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

  /**
   * Create Profile / Edit Profile / Select Location. Changing the email resets
   * `emailVerified` (and drops a pending code); the phone is read-only.
   */
  async updateProfile(
    userId: string,
    input: { name?: string; areaId?: string; email?: string },
  ): Promise<AuthAccount> {
    const $set: Partial<UserDoc> = { updatedAt: toBusinessIso() };
    let emailChanged = false;
    if (input.email !== undefined) {
      if (!isValidEmail(input.email))
        throw new DomainError('invalid_email', 'Invalid email', 400);
      const email = normalizeEmail(input.email);
      const current = await this.users
        .findOne(userIdFilter(userId), { email: 1 })
        .lean();
      if (current && current.email !== email) {
        if (await this.users.exists({ email, $nor: [userIdFilter(userId)] }))
          throw new DomainError('email_taken', 'Email already registered');
        // A new address must be verified again.
        $set.email = email;
        $set.emailVerified = false;
        emailChanged = true;
      }
    }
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
    if (emailChanged) await this.emailVerification.forget(userId);
    return toAccount(user);
  }

  private async signIn(user: UserDoc): Promise<AuthResult> {
    const accessToken = await this.jwt.signAsync({ sub: String(user._id) });
    return { accessToken, account: toAccount(user) };
  }
}
