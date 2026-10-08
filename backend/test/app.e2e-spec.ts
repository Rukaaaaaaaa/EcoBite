import type { INestApplication } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { type Model, Types } from 'mongoose';
import request from 'supertest';
import type { App } from 'supertest/types.js';

import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { Models, type OrderDoc } from '../src/database/schemas.js';
import { toBusinessDate } from '../src/domain/index.js';

/**
 * Whole-API scenarios against an in-memory MongoDB, reset to the demo data
 * before each test. Payments resolve only through the dev route here.
 */
describe('EcoBite API (e2e)', () => {
  let app: INestApplication<App>;
  let token: string;

  const http = () => request(app.getHttpServer());
  const authed = (method: 'get' | 'post' | 'patch', url: string, as = token) =>
    http()[method](`/api${url}`).set('Authorization', `Bearer ${as}`);

  const slot = (start: string) => ({ label: start, date: toBusinessDate(new Date()), start, end: start });
  const cart = (
    items: { foodBagId: string; quantity: number; ownBox?: boolean }[],
    slots: Record<string, string>,
    promoCode: string | null = null,
  ) => ({
    cart: {
      items: items.map((i) => ({ ownBox: false, ...i })),
      pickupSlots: Object.fromEntries(Object.entries(slots).map(([r, s]) => [r, slot(s)])),
      promoCode,
    },
  });

  const bagLeft = async (id: string): Promise<number> => (await http().get(`/api/food-bags/${id}`)).body.left;

  const login = async (identifier = 'duong.nguyen@email.com', password = 'EcoBite123') => {
    const res = await http().post('/api/auth/login').send({ identifier, password }).expect(200);
    return res.body.accessToken as string;
  };

  /** Checkout of 2 x bag_01 (res_01) and returns the order. */
  const placeOrder = async () => {
    const res = await authed('post', '/checkout').send(cart([{ foodBagId: 'bag_01', quantity: 2 }], { res_01: '18:30' })).expect(201);
    return res.body.orders[0] as { id: string; orderCode: string; status: string };
  };

  const pay = async (orderId: string, outcome: 'success' | 'failed' | 'expired' = 'success') => {
    const session = (await authed('post', `/orders/${orderId}/payments`).send({}).expect(201)).body;
    await http().post(`/api/dev/payments/${session.id}/resolve`).send({ outcome }).expect(200);
    return session as { id: string };
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(moduleRef.createNestApplication()) as INestApplication<App>;
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(async () => {
    await http().post('/api/dev/seed/reset').expect(204);
    token = await login();
  });

  describe('auth', () => {
    it('register -> OTP -> profile -> login', async () => {
      await http()
        .post('/api/auth/register')
        .send({ phone: '0987 654 321', email: 'New@Email.com', password: 'Secret123' })
        .expect(201, { resendAfterSeconds: 60 });

      await http().post('/api/auth/otp/verify').send({ email: 'new@email.com', code: '9999' }).expect(400);
      // The OTP belongs to the email, not the phone.
      await http().post('/api/auth/otp/verify').send({ email: '0987654321', code: '1234' }).expect(400);
      await http().post('/api/auth/otp/send').send({ email: 'NEW@email.com' }).expect(409); // resend too soon
      const verified = await http().post('/api/auth/otp/verify').send({ email: ' NEW@Email.com ', code: '1234' }).expect(200);
      expect(verified.body.account).toMatchObject({ phone: '0987654321', email: 'new@email.com', name: '', areaId: null });

      const me = await authed('patch', '/me', verified.body.accessToken)
        .send({ name: 'Trần An', areaId: 'area_dong_da' })
        .expect(200);
      expect(me.body).toMatchObject({ name: 'Trần An', areaId: 'area_dong_da' });

      expect(await login('0987 654 321', 'Secret123')).toBeTruthy();
    });

    it('shares the users collection: foreign documents survive the seed and new accounts use the shared format', async () => {
      const users = app.get<Model<Record<string, unknown>>>(getModelToken(Models.User)).collection;
      // Documents written by the other backend (placeholder values, both `_id` types).
      await users.insertMany([
        { _id: 'ObjectId', phone: '0901111111', email: 'other@demo.vn', passwordHash: '...', fullName: 'Nguyễn Demo' },
        { phone: '0902222222', email: 'other2@demo.vn', passwordHash: 'hunter22', fullName: 'Nguyễn Demo' },
      ] as never[]);
      await http().post('/api/dev/seed/reset').expect(204);
      expect(await users.countDocuments({ email: { $in: ['other@demo.vn', 'other2@demo.vn'] } })).toBe(2);
      expect(await users.countDocuments({ email: 'duong.nguyen@email.com' })).toBe(1); // not duplicated
      expect((await authed('get', '/me')).body.memberSince).toBe('2026-08'); // Vietnam month, not UTC

      // Unreadable hashes are a wrong password, not a crash.
      await http().post('/api/auth/login').send({ identifier: 'other@demo.vn', password: '...' }).expect(401);
      await http().post('/api/auth/login').send({ identifier: 'other2@demo.vn', password: 'hunter22' }).expect(401);
      // Their email / phone count as taken.
      await http()
        .post('/api/auth/register')
        .send({ phone: '0901111111', email: 'fresh@email.com', password: 'Secret123' })
        .expect(409);

      await http().post('/api/auth/register').send({ phone: '0903333333', email: 'fresh@email.com', password: 'Secret123' });
      const created = (await http().post('/api/auth/otp/verify').send({ email: 'fresh@email.com', code: '1234' }).expect(200)).body;
      await authed('patch', '/me', created.accessToken).send({ name: 'Lê Mai', areaId: 'area_ba_dinh' }).expect(200);
      const stored = await users.findOne({ email: 'fresh@email.com' });
      expect(stored?._id).toBeInstanceOf(Types.ObjectId);
      expect(String(stored?._id)).toBe(created.account.id);
      expect(stored).toMatchObject({
        fullName: 'Lê Mai',
        selectedAreaId: 'area_ba_dinh',
        role: 'customer',
        emailVerified: true,
        phoneVerified: false,
        locationPermission: true,
        avatar: null,
      });
      expect(typeof stored?.createdAt).toBe('string');
      expect(created.account.memberSince).toMatch(/^\d{4}-\d{2}$/);
      expect((await authed('get', '/me', created.accessToken).expect(200)).body).toMatchObject({ name: 'Lê Mai', areaId: 'area_ba_dinh' });
    });

    it('rejects taken phone, bad password, unknown area and missing token', async () => {
      await http()
        .post('/api/auth/register')
        .send({ phone: '0912345678', email: 'x@y.com', password: 'Secret123' })
        .expect(409)
        .expect((res) => expect(res.body.code).toBe('phone_taken'));
      await http()
        .post('/api/auth/login')
        .send({ identifier: 'duong.nguyen@email.com', password: 'nope' })
        .expect(401);
      await authed('patch', '/me').send({ areaId: 'area_nowhere' }).expect(400);
      await http().get('/api/orders').expect(401);
    });
  });

  describe('catalog', () => {
    it('is public and serves the demo data', async () => {
      expect((await http().get('/api/restaurants').expect(200)).body).toHaveLength(6);
      expect((await http().get('/api/areas').expect(200)).body).toHaveLength(4);
      expect((await http().get('/api/food-bags?restaurantId=res_01').expect(200)).body).toHaveLength(3);
      await http().get('/api/restaurants/res_99').expect(404);
      const slots = (await http().get('/api/restaurants/res_01/pickup-slots').expect(200)).body;
      expect(slots[0]).toMatchObject({ start: '16:30', left: 5 });
    });
  });

  describe('checkout', () => {
    it('creates one order per restaurant with server prices and reserves stock', async () => {
      const body = cart(
        [
          { foodBagId: 'bag_01', quantity: 2, ownBox: true },
          { foodBagId: 'bag_04', quantity: 1 },
        ],
        { res_01: '18:30', res_03: '18:00' },
        'ECOBITE10K',
      );
      // A tampered price is ignored.
      (body.cart.items[0] as Record<string, unknown>).unitPrice = 1;

      const res = await authed('post', '/checkout').send(body).expect(201);
      const [first, second] = res.body.orders;
      expect(res.body.orders).toHaveLength(2);
      expect(first.checkoutId).toBe(second.checkoutId);
      expect(first.orderCode).toMatch(/^EB-\d{4}-023$/);
      expect(first.money).toEqual({ subtotal: 90000, bagSavings: 22000, promoDiscount: 10000, ownBoxDiscount: 4000, total: 76000 });
      expect(second.money.total).toBe(45000);
      expect(first).not.toHaveProperty('holdUntil');
      expect(await bagLeft('bag_01')).toBe(1);
      expect(await bagLeft('bag_04')).toBe(2);
    });

    it('rejects sold-out bags, missing or out-of-window slots, and leaves stock untouched', async () => {
      const reject = async (body: object, code: string) =>
        authed('post', '/checkout')
          .send(body)
          .expect((res) => expect(res.body.code).toBe(code));

      await reject(cart([{ foodBagId: 'bag_07', quantity: 1 }], { res_02: '19:00' }), 'bag_unavailable');
      await reject(cart([{ foodBagId: 'bag_01', quantity: 4 }], { res_01: '18:30' }), 'bag_unavailable');
      await reject(cart([{ foodBagId: 'bag_01', quantity: 1 }], {}), 'pickup_slot_missing');
      await reject(cart([{ foodBagId: 'bag_01', quantity: 1 }], { res_01: '21:00' }), 'pickup_slot_invalid');
      // bag_01 (17:30-19:30) and bag_03 (20:00-21:30) never overlap.
      await reject(
        cart([{ foodBagId: 'bag_01', quantity: 1 }, { foodBagId: 'bag_03', quantity: 1 }], { res_01: '19:00' }),
        'pickup_slot_invalid',
      );
      await reject(cart([{ foodBagId: 'bag_01', quantity: 1 }], { res_01: '18:30' }, 'NOPE'), 'promo_not_found');
      expect(await bagLeft('bag_01')).toBe(3);
    });

    it('never oversells under concurrent checkouts', async () => {
      const results = await Promise.all(
        [1, 2, 3].map(() => authed('post', '/checkout').send(cart([{ foodBagId: 'bag_01', quantity: 2 }], { res_01: '18:30' }))),
      );
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      expect(await bagLeft('bag_01')).toBe(1);
    });
  });

  describe('payment', () => {
    it('success marks the order paid and issues a pickup QR; the session is reused while pending', async () => {
      const order = await placeOrder();
      const first = (await authed('post', `/orders/${order.id}/payments`).send({}).expect(201)).body;
      expect(first).toMatchObject({ status: 'pending', amount: 90000, qr: { kind: 'payment' } });
      const again = (await authed('post', `/orders/${order.id}/payments`).send({}).expect(201)).body;
      expect(again.id).toBe(first.id);

      await http().post(`/api/dev/payments/${first.id}/resolve`).send({ outcome: 'success' }).expect(200);
      expect((await authed('get', `/payments/${first.id}`).expect(200)).body.status).toBe('success');
      const paid = (await authed('get', `/orders/${order.id}`).expect(200)).body;
      expect(paid).toMatchObject({ status: 'paid', paymentStatus: 'success', pickupQr: { kind: 'pickup', orderCode: order.orderCode } });
      expect(paid.pickupQr.token).not.toContain(order.id);
      await authed('post', `/orders/${order.id}/payments`).send({}).expect(409);
    });

    it('only QR bank transfer is enabled', async () => {
      const order = await placeOrder();
      await authed('post', `/orders/${order.id}/payments`).send({ method: 'card' }).expect(400);
    });

    it('failed keeps the order placed and allows a retry; expired ends the order and frees the bags', async () => {
      const order = await placeOrder();
      const failed = await pay(order.id, 'failed');
      expect((await authed('get', `/orders/${order.id}`)).body).toMatchObject({ status: 'placed', paymentStatus: 'failed' });
      const retry = (await authed('post', `/payments/${failed.id}/retry`).expect(201)).body;
      expect(retry.id).not.toBe(failed.id);

      await http().post(`/api/dev/payments/${retry.id}/resolve`).send({ outcome: 'expired' }).expect(200);
      expect((await authed('get', `/orders/${order.id}`)).body.status).toBe('expired');
      expect(await bagLeft('bag_01')).toBe(3);
    });

    it('an order whose hold ran out expires on the next read', async () => {
      const order = await placeOrder();
      const orders = app.get<Model<OrderDoc>>(getModelToken(Models.Order));
      await orders.updateOne({ _id: order.id }, { $set: { holdUntil: new Date(Date.now() - 1000) } });
      expect((await authed('get', `/orders/${order.id}`)).body.status).toBe('expired');
      expect(await bagLeft('bag_01')).toBe(3);
    });
  });

  describe('pickup', () => {
    it('ready -> staff scan -> customer confirms -> picked_up', async () => {
      const order = await placeOrder();
      await pay(order.id);
      await http().post(`/api/dev/orders/${order.id}/staff-scan`).send({}).expect(409); // not ready yet
      await http().post(`/api/dev/orders/${order.id}/advance`).expect(200);
      await http().post(`/api/dev/orders/${order.id}/advance`).expect(200);

      // A PAYMENT QR payload (of another order) is never a valid pickup token.
      const other = (await authed('post', '/checkout').send(cart([{ foodBagId: 'bag_04', quantity: 1 }], { res_03: '18:00' }))).body;
      const payment = (await authed('post', `/orders/${other.orders[0].id}/payments`).send({})).body;
      await http().post(`/api/dev/orders/${order.id}/staff-scan`).send({ token: payment.qr.payload }).expect(400);
      await http().post(`/api/dev/orders/${order.id}/staff-scan`).send({}).expect(200);
      await http().post(`/api/dev/orders/${order.id}/staff-scan`).send({}).expect(409); // already used

      const done = (await authed('post', `/orders/${order.id}/confirm-received`).expect(200)).body;
      expect(done.status).toBe('picked_up');
      expect(Object.keys(done.statusHistory)).toEqual(['placed', 'paid', 'preparing', 'ready', 'qr_verified', 'picked_up']);
    });
  });

  describe('orders', () => {
    it('cancel a paid order: refund pending, bags back, QR gone; not once preparing', async () => {
      const order = await placeOrder();
      await pay(order.id);
      const cancelled = (await authed('post', `/orders/${order.id}/cancel`).send({ reason: 'Đổi ý' }).expect(200)).body;
      expect(cancelled).toMatchObject({ status: 'cancelled', pickupQr: null, cancellation: { refund: { status: 'pending', amount: 90000 } } });
      expect(await bagLeft('bag_01')).toBe(3);

      await authed('post', '/orders/ord_2409_018/cancel').send({ reason: 'x' }).expect(409); // preparing
    });

    it("another account's order is not found", async () => {
      const order = await placeOrder();
      await http().post('/api/auth/register').send({ phone: '0388888888', email: 'b@b.com', password: 'Secret123' });
      const other = (await http().post('/api/auth/otp/verify').send({ email: 'b@b.com', code: '1234' })).body.accessToken;
      await authed('get', `/orders/${order.id}`, other).expect(404);
      expect((await authed('get', '/orders', other)).body).toEqual([]);
      expect((await authed('get', '/orders')).body).toHaveLength(7);
    });
  });
});
