import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { JwtService } from '@nestjs/jwt';
import { compare, hash, hashSync } from 'bcryptjs';
import { Schema, type Model } from 'mongoose';
import { IsString, MaxLength, MinLength } from 'class-validator';

import {
  AuthService,
  type AuthAccount,
  type AuthResult,
} from '../auth/auth.service.js';
import { createId } from '../common/ids.js';
import { Models, type UserDoc, userIdFilter } from '../database/schemas.js';
import {
  DomainError,
  isValidPassword,
  isValidPhone,
  normalizePhone,
  toBusinessIso,
} from '../domain/index.js';

export const MERCHANT_ACCOUNT = 'MerchantAccount';
export interface MerchantAccountDoc {
  _id: string;
  phone: string;
  fullName: string;
  passwordHash: string;
  restaurantId: string;
  restaurantName: string;
  address: string;
  createdAt: string;
}

/** This collection belongs to dashboard auth; the shared users/catalog schemas are unchanged. */
export const MerchantAccountSchema = new Schema<MerchantAccountDoc>(
  {
    _id: String,
    phone: { type: String, required: true, unique: true },
    fullName: { type: String, required: true },
    passwordHash: { type: String, required: true },
    restaurantId: { type: String, required: true },
    restaurantName: { type: String, required: true },
    address: { type: String, required: true },
    createdAt: { type: String, required: true },
  },
  { versionKey: false, collection: 'merchantaccounts' },
);

export class MerchantRegisterDto {
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  fullName: string;

  @IsString()
  @MaxLength(30)
  phone: string;

  @IsString()
  @MinLength(8)
  @MaxLength(128)
  password: string;

  @IsString()
  @MinLength(2)
  @MaxLength(120)
  restaurantName: string;

  @IsString()
  @MinLength(5)
  @MaxLength(250)
  address: string;
}

const dummyHash = hashSync('not-a-real-merchant-password', 10);
const toAccount = (doc: MerchantAccountDoc): AuthAccount => ({
  id: doc._id,
  phone: doc.phone,
  name: doc.fullName,
  email: '',
  areaId: null,
  emailVerified: false,
  memberSince: doc.createdAt.slice(0, 7),
});

@Injectable()
export class MerchantAccounts {
  constructor(
    @InjectModel(MERCHANT_ACCOUNT)
    private readonly accounts: Model<MerchantAccountDoc>,
    @InjectModel(Models.User) private readonly users: Model<UserDoc>,
    private readonly auth: AuthService,
    private readonly jwt: JwtService,
  ) {}

  async register(input: MerchantRegisterDto): Promise<AuthResult> {
    const fullName = input.fullName.trim();
    const restaurantName = input.restaurantName.trim();
    const address = input.address.trim();
    if (fullName.length < 2 || restaurantName.length < 2 || address.length < 5)
      throw new DomainError(
        'invalid_registration',
        'Vui lòng điền họ tên, tên và địa chỉ nhà hàng.',
        400,
      );
    if (!isValidPhone(input.phone))
      throw new DomainError(
        'invalid_phone',
        'Số điện thoại không hợp lệ.',
        400,
      );
    if (!isValidPassword(input.password))
      throw new DomainError(
        'weak_password',
        'Mật khẩu cần ít nhất 8 ký tự, có chữ và số.',
        400,
      );
    const phone = normalizePhone(input.phone);
    // Do not shadow an existing EcoBite identity or silently take over its restaurant.
    if (await this.users.exists({ phone }))
      throw new DomainError(
        'phone_taken',
        'Số này đã có tài khoản EcoBite. Hãy đăng nhập nếu đã được cấp quyền, hoặc liên hệ quản trị để mở nhà hàng.',
        409,
      );
    // Ensure our own unique phone index exists before concurrent signup requests.
    await this.accounts.init();
    let doc: MerchantAccountDoc;
    try {
      doc = (
        await this.accounts.create({
          _id: createId('merchant'),
          phone,
          fullName,
          passwordHash: await hash(input.password, 10),
          restaurantId: createId('res'),
          restaurantName,
          address,
          createdAt: toBusinessIso(),
        })
      ).toObject();
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 11000)
        throw new DomainError(
          'phone_taken',
          'Số điện thoại này đã được đăng ký. Hãy đăng nhập.',
          409,
        );
      throw error;
    }
    return this.signIn(doc);
  }

  async login(identifier: string, password: string): Promise<AuthResult> {
    const doc = isValidPhone(identifier)
      ? await this.accounts
          .findOne({ phone: normalizePhone(identifier) })
          .lean()
      : null;
    if (!doc) return this.auth.login(identifier, password);
    const ok = await compare(password, doc.passwordHash || dummyHash).catch(
      () => false,
    );
    if (!ok)
      throw new DomainError(
        'invalid_credentials',
        'Số điện thoại hoặc mật khẩu chưa đúng.',
        401,
      );
    return this.signIn(doc);
  }

  async account(userId: string): Promise<AuthAccount> {
    const doc = await this.accounts.findById(userId).lean();
    return doc ? toAccount(doc) : this.auth.getAccount(userId);
  }

  async changePassword(
    userId: string,
    current: unknown,
    next: unknown,
  ): Promise<void> {
    if (
      typeof current !== 'string' ||
      current.length > 128 ||
      typeof next !== 'string' ||
      next.length > 128 ||
      !isValidPassword(next) ||
      current === next
    )
      throw new DomainError(
        'invalid_password',
        'Mật khẩu mới cần ít nhất 8 ký tự, có chữ và số, khác mật khẩu cũ.',
        400,
      );
    const merchant = await this.accounts.findById(userId).lean();
    const user = merchant
      ? null
      : await this.users.findOne(userIdFilter(userId)).lean();
    const doc = merchant ?? user;
    if (!doc || !(await compare(current, doc.passwordHash || dummyHash)))
      throw new DomainError(
        'invalid_credentials',
        'Mật khẩu hiện tại không đúng.',
        401,
      );
    const passwordHash = await hash(next, 10);
    const result = merchant
      ? await this.accounts.updateOne(
          { _id: merchant._id, passwordHash: merchant.passwordHash },
          { $set: { passwordHash } },
        )
      : await this.users.updateOne(
          { _id: user!._id, passwordHash: user!.passwordHash },
          { $set: { passwordHash, updatedAt: new Date().toISOString() } },
        );
    if (!result.modifiedCount)
      throw new DomainError(
        'account_changed',
        'Tài khoản đã thay đổi. Hãy thử lại.',
        409,
      );
  }

  async restaurantId(userId: string): Promise<string | undefined> {
    return (await this.accounts.findById(userId, { restaurantId: 1 }).lean())
      ?.restaurantId;
  }

  async unpublishedRestaurant(userId: string, restaurantId: string) {
    const doc = await this.accounts
      .findOne({ _id: userId, restaurantId })
      .lean();
    if (!doc) return null;
    // Signup is a single atomic document. A new restaurant stays private until its catalog is onboarded.
    return {
      id: doc.restaurantId,
      name: doc.restaurantName,
      address: doc.address,
      phone: doc.phone,
      published: false,
    };
  }

  private async signIn(doc: MerchantAccountDoc): Promise<AuthResult> {
    return {
      accessToken: await this.jwt.signAsync({ sub: doc._id }),
      account: toAccount(doc),
    };
  }
}
