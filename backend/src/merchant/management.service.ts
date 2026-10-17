import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Schema, type Model } from 'mongoose';
import { createId } from '../common/ids.js';
import {
  Models,
  type FoodBagDoc,
  type RestaurantDoc,
  type OrderDoc,
} from '../database/schemas.js';
import { DomainError } from '../domain/index.js';
import { MerchantAccounts } from './merchant-accounts.service.js';
import { normalizeAllergens } from '../catalog/food-bag-format.js';
import type {
  Bag,
  BagInput,
  RestaurantProfile,
  Withdrawal,
  WalletTxn,
} from './dashboard.types.js';

export const MERCHANT_STATE = 'MerchantState';
interface State {
  _id: string;
  revision: number;
  profile?: RestaurantProfile;
  withdrawals: Withdrawal[];
  preferences?: Record<string, boolean>;
}
export const MerchantStateSchema: Schema<State> = new Schema<State>(
  {
    _id: String,
    revision: { type: Number, default: 0 },
    profile: Schema.Types.Mixed,
    withdrawals: { type: Schema.Types.Mixed, default: [] },
    preferences: Schema.Types.Mixed,
  },
  { collection: 'merchantstate', versionKey: false, minimize: false },
);

const invalid = (message = 'Thông tin không hợp lệ.') =>
  new DomainError('invalid_input', message, 400);
const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw invalid();
  return value as Record<string, unknown>;
};
const text = (value: unknown, max = 1000): string => {
  if (typeof value !== 'string' || value.length > max) throw invalid();
  return value.trim();
};
const integer = (value: unknown, min = 0, max = 1_000_000_000): number => {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value < min ||
    value > max
  )
    throw invalid();
  return value;
};
const time = (value: unknown): string => {
  const t = text(value, 5);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) throw invalid('Giờ không hợp lệ.');
  return t;
};
type ManagedBag = FoodBagDoc & {
  dashboard?: BagInput;
  merchantStatus?: string;
};
const blankProfile = (): RestaurantProfile => ({
  name: '',
  businessType: '',
  description: '',
  street: '',
  ward: '',
  district: '',
  city: '',
  directions: '',
  phone: '',
  zalo: '',
  lat: null,
  lng: null,
  openingHours: Array.from({ length: 7 }, () => ({
    open: false,
    start: '09:00',
    end: '21:30',
  })),
  bank: { bankName: '', accountNumber: '', accountHolder: '' },
});

@Injectable()
export class MerchantManagement {
  constructor(
    @InjectModel(MERCHANT_STATE) private readonly states: Model<State>,
    @InjectModel(Models.FoodBag) private readonly bags: Model<ManagedBag>,
    @InjectModel(Models.Restaurant)
    private readonly restaurants: Model<RestaurantDoc>,
    @InjectModel(Models.Area)
    private readonly areas: Model<{ _id: string; city: string }>,
    @InjectModel(Models.Category)
    private readonly categories: Model<{ _id: string }>,
    @InjectModel(Models.PickupLocation)
    private readonly pickupLocations: Model<{
      _id: string;
      restaurantId: string;
      label: string;
      address: string;
      instructions: string;
      location?: { latitude: number; longitude: number };
    }>,
    @InjectModel(Models.Order) private readonly orders: Model<OrderDoc>,
    private readonly accounts: MerchantAccounts,
  ) {}

  private async state(id: string) {
    // Only this module owns these documents; a single document is the wallet's atomic boundary.
    await this.states.updateOne(
      { _id: id },
      { $setOnInsert: { revision: 0, withdrawals: [] } },
      { upsert: true },
    );
    return (await this.states.findById(id).lean())!;
  }

  async profile(
    userId: string,
    restaurantId: string,
  ): Promise<RestaurantProfile> {
    const state = await this.state(restaurantId);
    const r =
      (await this.restaurants.findById(restaurantId).lean()) ??
      (await this.accounts.unpublishedRestaurant(userId, restaurantId));
    if (!r)
      throw new DomainError(
        'restaurant_not_found',
        'Không tìm thấy nhà hàng.',
        404,
      );
    const location = 'location' in r ? r.location : undefined;
    return (
      state.profile ?? {
        ...blankProfile(),
        name: r.name,
        street: r.address,
        phone: r.phone ?? '',
        lat: location?.latitude ?? null,
        lng: location?.longitude ?? null,
      }
    );
  }

  async updateProfile(
    userId: string,
    restaurantId: string,
    input: unknown,
    bankOnly = false,
  ) {
    const data = object(input);
    const set: Record<string, unknown> = {};
    const current = await this.profile(userId, restaurantId);
    await this.states.updateOne(
      { _id: restaurantId, profile: { $exists: false } },
      { $set: { profile: current } },
    );
    if (bankOnly) {
      const bank = {
        bankName: text(data.bankName, 100),
        accountNumber: text(data.accountNumber, 20),
        accountHolder: text(data.accountHolder, 100),
      };
      if (
        !bank.bankName ||
        !/^\d{6,20}$/.test(bank.accountNumber) ||
        !/^[A-Z ]{3,100}$/.test(bank.accountHolder)
      )
        throw invalid('Thông tin tài khoản ngân hàng không hợp lệ.');
      set['profile.bank'] = bank;
    } else {
      for (const key of [
        'name',
        'businessType',
        'description',
        'street',
        'ward',
        'district',
        'city',
        'directions',
        'phone',
        'zalo',
      ] as const) {
        if (data[key] !== undefined) set[`profile.${key}`] = text(data[key]);
      }
      if (data.name !== undefined && !set['profile.name'])
        throw invalid('Nhập tên nhà hàng.');
      for (const key of ['phone', 'zalo'])
        if (
          set[`profile.${key}`] &&
          !/^(0\d{9}|\+84\d{9})$/.test(String(set[`profile.${key}`]))
        )
          throw invalid('Số điện thoại không hợp lệ.');
      for (const [key, limit] of [
        ['lat', 90],
        ['lng', 180],
      ] as const)
        if (data[key] !== undefined) {
          const n = data[key];
          if (
            n !== null &&
            (typeof n !== 'number' ||
              !Number.isFinite(n) ||
              Math.abs(n) > limit)
          )
            throw invalid();
          set[`profile.${key}`] = n;
        }
      if (data.openingHours !== undefined) {
        if (!Array.isArray(data.openingHours) || data.openingHours.length !== 7)
          throw invalid();
        set['profile.openingHours'] = data.openingHours.map((row) => {
          const d = object(row);
          if (typeof d.open !== 'boolean') throw invalid();
          const start = time(d.start),
            end = time(d.end);
          if (d.open && start >= end) throw invalid();
          return { open: d.open, start, end };
        });
      }
    }
    const addressChanged = ['street', 'ward', 'district', 'city'].some(
      (key) =>
        data[key] !== undefined &&
        data[key] !== current[key as keyof RestaurantProfile],
    );
    if (addressChanged && data.lat === undefined && data.lng === undefined) {
      set['profile.lat'] = null;
      set['profile.lng'] = null;
    }
    const nextLat =
      set['profile.lat'] !== undefined ? set['profile.lat'] : current.lat;
    const nextLng =
      set['profile.lng'] !== undefined ? set['profile.lng'] : current.lng;
    if ((nextLat === null) !== (nextLng === null))
      throw invalid('Nhập cả vĩ độ và kinh độ, hoặc để trống cả hai.');
    await this.states.updateOne({ _id: restaurantId }, { $set: set });
    const profile = await this.profile(userId, restaurantId);
    // Existing catalog identity stays intact; update only owner-editable public details.
    await this.restaurants.updateOne(
      { _id: restaurantId },
      {
        $set: {
          name: profile.name,
          address: [
            profile.street,
            profile.ward,
            profile.district,
            profile.city,
          ]
            .filter(Boolean)
            .join(', '),
          phone: profile.phone,
          ...(data.lat !== undefined || data.lng !== undefined || addressChanged
            ? {
                locationVerified: profile.lat !== null && profile.lng !== null,
                locationSource:
                  profile.lat !== null && profile.lng !== null
                    ? 'owner_confirmed'
                    : 'unconfirmed',
              }
            : {}),
          ...(profile.lat !== null && profile.lng !== null
            ? { location: { latitude: profile.lat, longitude: profile.lng } }
            : {}),
        },
        ...(profile.lat === null || profile.lng === null
          ? { $unset: { location: '' } }
          : {}),
      },
    );
    const catalogRestaurant = await this.restaurants
      .findById(restaurantId)
      .lean();
    if (catalogRestaurant?.pickupLocationId)
      await this.pickupLocations.updateOne(
        { _id: catalogRestaurant.pickupLocationId, restaurantId },
        {
          $set: {
            label: profile.name,
            address: [
              profile.street,
              profile.ward,
              profile.district,
              profile.city,
            ]
              .filter(Boolean)
              .join(', '),
            instructions: profile.directions,
            ...(profile.lat !== null && profile.lng !== null
              ? { location: { latitude: profile.lat, longitude: profile.lng } }
              : {}),
          },
          ...(profile.lat === null || profile.lng === null
            ? { $unset: { location: '' } }
            : {}),
        },
      );
    return profile;
  }

  async products(restaurantId: string): Promise<Bag[]> {
    return (await this.bags.find({ restaurantId }).lean()).map((b) =>
      this.product(b),
    );
  }
  private product(b: ManagedBag): Bag {
    return {
      kind: 'bag',
      category: '',
      contents: [],
      description: b.summary ?? '',
      image: '/images/ph-rice.jpg',
      quantity: b.left,
      perCustomerLimit: null,
      windows: [
        {
          start: b.pickupWindow?.start ?? '16:30',
          end: b.pickupWindow?.end ?? '21:30',
          quantity: b.left,
        },
      ],
      repeatDays: [],
      ...b.dashboard,
      id: b._id,
      name: b.name,
      price: b.price,
      originalPrice: b.originalPrice,
      left: b.left,
      status: (b.merchantStatus ?? 'live') as Bag['status'],
    };
  }
  private productInput(value: unknown): BagInput {
    const d = object(value);
    if (
      !['food', 'bag'].includes(String(d.kind)) ||
      !['draft', 'live', 'paused'].includes(String(d.status))
    )
      throw invalid();
    if (
      !Array.isArray(d.windows) ||
      d.windows.length > 20 ||
      !Array.isArray(d.repeatDays) ||
      !Array.isArray(d.contents) ||
      d.contents.length > 100
    )
      throw invalid();
    const windows = d.windows.map((w) => {
      const r = object(w);
      const start = time(r.start),
        end = time(r.end);
      if (start >= end) throw invalid();
      return { start, end, quantity: integer(r.quantity, 1, 100000) };
    });
    const result: BagInput = {
      kind: d.kind as BagInput['kind'],
      status: d.status as BagInput['status'],
      name: text(d.name, 120),
      category: text(d.category, 100),
      description: text(d.description, 4000),
      image: text(d.image, 300000),
      originalPrice: integer(d.originalPrice),
      price: integer(d.price),
      quantity: integer(d.quantity, 1, 100000),
      perCustomerLimit:
        d.perCustomerLimit === null
          ? null
          : integer(d.perCustomerLimit, 1, 100000),
      contents: d.contents.map((v) => text(v, 200)),
      windows,
      repeatDays: [...new Set(d.repeatDays.map((n) => integer(n, 0, 6)))],
    };
    if (
      result.name.length < 2 ||
      (result.status === 'live' &&
        (!windows.length ||
          result.price <= 0 ||
          result.originalPrice < result.price))
    )
      throw invalid('Kiểm tra tên, giá và khung giờ sản phẩm.');
    if (
      result.image &&
      !/^(https?:\/\/|\/images\/|data:image\/(png|jpeg|webp);base64,)/.test(
        result.image,
      )
    )
      throw invalid('Ảnh không hợp lệ.');
    return result;
  }

  async saveProduct(
    userId: string,
    restaurantId: string,
    input: unknown,
    id?: string,
  ) {
    const data = this.productInput(input);
    const before = id
      ? await this.bags.findOne({ _id: id, restaurantId }).lean()
      : null;
    if (id && !before)
      throw new DomainError('not_found', 'Không tìm thấy sản phẩm.', 404);
    if (data.status === 'live') {
      const p = await this.profile(userId, restaurantId);
      if (!p.name || !p.street || !p.phone)
        throw invalid(
          'Điền tên, địa chỉ và số điện thoại nhà hàng trước khi đăng bán.',
        );
      const owner = await this.accounts.account(userId);
      const area = await this.areas
        .findOne(p.city ? { city: p.city } : {})
        .sort({ _id: 1 })
        .lean();
      const category = await this.categories.findOne().sort({ _id: 1 }).lean();
      const pickupLocationId = `pickup_${restaurantId}`;
      const address = [p.street, p.ward, p.district, p.city]
        .filter(Boolean)
        .join(', ');
      const location =
        p.lat !== null && p.lng !== null
          ? { latitude: p.lat, longitude: p.lng }
          : undefined;
      await this.restaurants.updateOne(
        { _id: restaurantId },
        {
          $setOnInsert: {
            name: p.name,
            address: [p.street, p.ward, p.district, p.city]
              .filter(Boolean)
              .join(', '),
            phone: p.phone,
            art: 'rice',
            rating: 0,
            ratingCount: 0,
            areaId: owner.areaId ?? area?._id ?? '',
            categoryId: category?._id ?? '',
            pickupLocationId,
            ...(location ? { location } : {}),
            locationVerified: !!location,
          },
        },
        { upsert: true },
      );
      const restaurant = await this.restaurants.findById(restaurantId).lean();
      if (restaurant?.pickupLocationId === pickupLocationId)
        await this.pickupLocations.updateOne(
          { _id: pickupLocationId },
          {
            $set: {
              restaurantId,
              label: p.name,
              address,
              instructions: p.directions,
              ...(location ? { location } : {}),
            },
          },
          { upsert: true },
        );
    }
    const windows = [...data.windows].sort((a, b) =>
      a.start.localeCompare(b.start),
    );
    for (let i = 1; i < windows.length; i++)
      if (windows[i].start < windows[i - 1].end)
        throw invalid('Các khung giờ không được trùng nhau.');
    const offered =
      windows.reduce((n, w) => n + w.quantity, 0) || data.quantity;
    const oldOffered =
      before?.dashboard?.windows.reduce((n, w) => n + w.quantity, 0) ||
      before?.dashboard?.quantity ||
      before?.left ||
      0;
    const scheduleChanged =
      !!before &&
      JSON.stringify(before.dashboard?.windows ?? []) !==
        JSON.stringify(data.windows);
    if (
      scheduleChanged &&
      (await this.orders.exists({
        restaurantId,
        'items.foodBagId': id,
        status: { $nin: ['picked_up', 'cancelled', 'expired'] },
      }))
    )
      throw new DomainError(
        'active_orders',
        'Sản phẩm đang có đơn chưa hoàn tất. Hãy giữ nguyên khung giờ và số suất mỗi khung.',
        409,
      );
    const values = {
      name: data.name,
      summary: data.description,
      originalPrice: data.originalPrice,
      price: data.price,
      pickupWindow: {
        start: windows[0]?.start ?? '16:30',
        end: windows.at(-1)?.end ?? '21:30',
      },
      dashboard: data,
      merchantStatus: data.status,
    };
    const stock = Object.fromEntries(
      windows.map((w) => [
        w.start.replace(':', '') + '_' + w.end.replace(':', ''),
        w.quantity,
      ]),
    );
    if (!before)
      return this.product(
        (
          await this.bags.create({
            _id: createId('bag'),
            restaurantId,
            ...values,
            left: offered,
            windowStock: stock,
            customerStock: {},
            stockRevision: 0,
            allergens: normalizeAllergens(undefined),
            contents: [],
            art: 'rice',
          })
        ).toObject(),
      );
    // Change the offered quantity by a delta, preserving stock reserved by concurrent checkouts.
    const delta = offered - oldOffered;
    if (before.left + delta < 0)
      throw new DomainError(
        'product_changed',
        'Số lượng thấp hơn số đã đặt.',
        409,
      );
    const updated = await this.bags
      .findOneAndUpdate(
        {
          _id: id,
          restaurantId,
          left: before.left,
          ...(before.stockRevision === undefined
            ? { stockRevision: { $exists: false } }
            : { stockRevision: before.stockRevision }),
        },
        {
          $set: {
            ...values,
            ...(scheduleChanged ? { windowStock: stock } : {}),
          },
          $inc: { left: delta, stockRevision: 1 },
        },
        { returnDocument: 'after' },
      )
      .lean();
    if (!updated)
      throw new DomainError(
        'product_changed',
        'Sản phẩm đã thay đổi hoặc số lượng thấp hơn số đã đặt. Hãy tải lại.',
        409,
      );
    return this.product(updated);
  }
  async status(
    userId: string,
    restaurantId: string,
    id: string,
    value: unknown,
  ) {
    const before = (await this.products(restaurantId)).find((b) => b.id === id);
    if (!before)
      throw new DomainError('not_found', 'Không tìm thấy sản phẩm.', 404);
    const raw = await this.bags.findOne({ _id: id, restaurantId }).lean();
    const status = object(value).status;
    if (!['draft', 'live', 'paused'].includes(String(status))) throw invalid();
    if (!raw?.dashboard) {
      const updated = await this.bags
        .findOneAndUpdate(
          { _id: id, restaurantId },
          { $set: { merchantStatus: status }, $inc: { stockRevision: 1 } },
          { returnDocument: 'after' },
        )
        .lean();
      return this.product(updated!);
    }
    return this.saveProduct(userId, restaurantId, { ...before, status }, id);
  }
  async preferences(userId: string, input?: unknown) {
    const id = `prefs:${userId}`;
    if (input !== undefined) {
      const data = object(input),
        preferences: Record<string, boolean> = {};
      for (const key of ['newOrder', 'cancelled', 'expiring', 'weekly']) {
        if (typeof data[key] !== 'boolean') throw invalid();
        preferences[key] = data[key];
      }
      await this.state(id);
      await this.states.updateOne({ _id: id }, { $set: { preferences } });
    }
    return (
      (await this.state(id)).preferences ?? {
        newOrder: true,
        cancelled: true,
        expiring: true,
        weekly: false,
      }
    );
  }

  async wallet(
    userId: string,
    restaurantId: string,
    rows: {
      id: string;
      paymentMethod: string;
      paymentStatus: string;
      status: string;
      money: { total: number };
      createdAt: string;
      statusHistory: Record<string, string>;
    }[],
  ) {
    const eligible = rows.filter(
      (o) =>
        o.paymentMethod === 'bank_qr' &&
        o.paymentStatus === 'success' &&
        !['cancelled', 'expired'].includes(o.status),
    );
    const completed = eligible.filter((o) => o.status === 'picked_up');
    const earned = completed.reduce((s, o) => s + o.money.total, 0);
    const state = await this.state(restaurantId),
      p = await this.profile(userId, restaurantId);
    const withdrawals = state.withdrawals.filter((w) =>
      ['processing', 'done'].includes(w.status),
    );
    const moneyOut = withdrawals.reduce((s, w) => s + w.amount, 0);
    const transactions: WalletTxn[] = eligible.map((o) => ({
      id: o.id,
      code: o.id,
      at: o.statusHistory.picked_up ?? o.createdAt,
      kind: 'in',
      title: 'Thanh toán chuyển khoản',
      amount: o.money.total,
      status: o.status === 'picked_up' ? 'in' : 'hold',
    }));
    transactions.push(
      ...withdrawals.map((w): WalletTxn => ({
        id: w.code,
        code: w.code,
        at: w.verifiedAt ?? w.createdAt,
        kind: 'out',
        title: `Yêu cầu rút về ${w.bank.bankName}`,
        amount: w.amount,
        status: w.status === 'done' ? 'outd' : 'outp',
      })),
    );
    transactions.sort((a, b) => b.at.localeCompare(a.at));
    return {
      state,
      earned,
      transactions,
      summary: {
        available: Math.max(0, earned - moneyOut),
        holding: eligible
          .filter((o) => o.status !== 'picked_up')
          .reduce((s, o) => s + o.money.total, 0),
        bank:
          p.bank.bankName && p.bank.accountNumber && p.bank.accountHolder
            ? p.bank
            : null,
        lastWithdrawal: withdrawals.length
          ? {
              code: withdrawals.at(-1)!.code,
              status: withdrawals.at(-1)!.status === 'done' ? 'outd' : 'outp',
            }
          : null,
        period: {
          from:
            transactions.at(-1)?.at.slice(0, 10) ??
            new Date().toISOString().slice(0, 10),
          to: new Date().toISOString().slice(0, 10),
          moneyIn: earned,
          moneyOut,
          withdrawals: withdrawals.length,
          fee: withdrawals.reduce((s, w) => s + w.fee, 0),
        },
      },
    };
  }
  async withdrawal(restaurantId: string, code: string) {
    const w = (await this.state(restaurantId)).withdrawals.find(
      (w) => w.code === code,
    );
    if (!w) throw new DomainError('not_found', 'Không tìm thấy lệnh rút.', 404);
    return w;
  }
  async startWithdrawal(
    restaurantId: string,
    amount: unknown,
    wallet: Awaited<ReturnType<MerchantManagement['wallet']>>,
  ) {
    const n = integer(amount, 1);
    if (!wallet.summary.bank)
      throw invalid('Cần khai tài khoản ngân hàng trước khi rút.');
    if (n > wallet.summary.available)
      throw invalid('Số tiền vượt quá số dư khả dụng.');
    const fee = Math.round(n * 0.1);
    const w: Withdrawal = {
      code: createId('RT'),
      amount: n,
      fee,
      net: n - fee,
      status: 'awaiting_otp',
      createdAt: new Date().toISOString(),
      verifiedAt: null,
      balanceBefore: wallet.summary.available,
      bank: { ...wallet.summary.bank },
    };
    await this.states.updateOne(
      { _id: restaurantId },
      { $push: { withdrawals: w }, $inc: { revision: 1 } },
    );
    return w;
  }
  async confirmWithdrawal(
    userId: string,
    restaurantId: string,
    code: string,
    password: string,
    wallet: Awaited<ReturnType<MerchantManagement['wallet']>>,
  ) {
    const a = await this.accounts.account(userId);
    const checked = await this.accounts.login(a.phone, password);
    if (checked.account.id !== userId)
      throw new DomainError('invalid_credentials', 'Mật khẩu không đúng.', 401);
    const w = await this.withdrawal(restaurantId, code);
    if (w.status !== 'awaiting_otp') return w;
    if (w.amount > wallet.summary.available) throw invalid('Số dư không đủ.');
    const done: Withdrawal = {
      ...w,
      status: 'processing',
      verifiedAt: new Date().toISOString(),
      balanceBefore: wallet.summary.available,
    };
    const updated = await this.states.updateOne(
      {
        _id: restaurantId,
        revision: wallet.state.revision,
        withdrawals: { $elemMatch: { code, status: 'awaiting_otp' } },
      },
      { $set: { 'withdrawals.$': done }, $inc: { revision: 1 } },
    );
    if (!updated.modifiedCount)
      throw new DomainError(
        'wallet_changed',
        'Ví đã thay đổi. Hãy tải lại và thử lại.',
        409,
      );
    return done;
  }
}
