import type { INestApplication } from '@nestjs/common';
import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { type Model, Types } from 'mongoose';
import request from 'supertest';
import type { App } from 'supertest/types.js';

import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { EmailCodeSender } from '../src/auth/email-code-sender.js';
import type { AppConfig } from '../src/config/app.config.js';
import { Models, type OrderDoc } from '../src/database/schemas.js';
import { toBusinessDate, toBusinessIso } from '../src/domain/index.js';
import { SeedService } from '../src/seed/seed.service.js';

/** Every timestamp the API writes is Vietnam time: `2026-10-08T00:35:12.345+07:00`. */
const VN_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}\+07:00$/;

/**
 * Whole-API scenarios against an in-memory MongoDB, reset to the demo data
 * before each test. Payments resolve only through the dev route here.
 */
describe('EcoBite API (e2e)', () => {
  let app: INestApplication<App>;
  let token: string;

  /** Stands in for SMTP: every code "emailed" by the API, newest last. */
  const outbox: { email: string; code: string }[] = [];
  const lastCode = (email: string): string => {
    const mail = outbox.filter((m) => m.email === email).at(-1);
    if (!mail) throw new Error(`No code emailed to ${email}`);
    return mail.code;
  };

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
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(EmailCodeSender)
      .useValue({ send: async (email: string, code: string) => void outbox.push({ email, code }) })
      .compile();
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

  /**
   * Registers a new account (email NOT verified yet) and returns its token + account.
   * `users` survives the seed reset (shared collection), so every test uses its own phone / email.
   */
  const register = async (phone: string, email: string) => {
    const res = await http().post('/api/auth/register').send({ phone, email, password: 'Secret123' }).expect(201);
    return res.body as { accessToken: string; account: { id: string; email: string; emailVerified: boolean } };
  };

  /** Registers and verifies the email: a fully usable new account. */
  const registerVerified = async (phone: string, email: string) => {
    const created = await register(phone, email);
    await authed('post', '/auth/email/send', created.accessToken).expect(200);
    await authed('post', '/auth/email/verify', created.accessToken).send({ code: lastCode(email) }).expect(200);
    return created;
  };

  const emailCodes = () =>
    app.get<Model<Record<string, unknown>>>(getModelToken(Models.EmailVerification)).collection;

  describe('auth', () => {
    it('register -> account (email not verified) -> profile -> login', async () => {
      const created = await register('0987 654 321', 'New@Email.com');
      expect(created.accessToken).toBeTruthy();
      expect(created.account).toMatchObject({
        phone: '0987654321',
        email: 'new@email.com',
        name: '',
        areaId: null,
        emailVerified: false,
      });

      const me = await authed('patch', '/me', created.accessToken).send({ name: 'Trần An', areaId: 'area_dong_da' }).expect(200);
      expect(me.body).toMatchObject({ name: 'Trần An', areaId: 'area_dong_da', emailVerified: false });

      const again = (await http().post('/api/auth/login').send({ identifier: '0987 654 321', password: 'Secret123' }).expect(200)).body;
      expect(again.account.emailVerified).toBe(false);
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
      // Vietnam month, not UTC; the demo account is verified.
      expect((await authed('get', '/me')).body).toMatchObject({ memberSince: '2026-08', emailVerified: true });

      // Unreadable hashes are a wrong password, not a crash.
      await http().post('/api/auth/login').send({ identifier: 'other@demo.vn', password: '...' }).expect(401);
      await http().post('/api/auth/login').send({ identifier: 'other2@demo.vn', password: 'hunter22' }).expect(401);
      // Their email / phone count as taken.
      await http()
        .post('/api/auth/register')
        .send({ phone: '0901111111', email: 'fresh@email.com', password: 'Secret123' })
        .expect(409);

      const created = await registerVerified('0903333333', 'fresh@email.com');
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
      expect(stored?.createdAt).toMatch(VN_TIME);
      expect((await authed('get', '/me', created.accessToken).expect(200)).body).toMatchObject({
        name: 'Lê Mai',
        areaId: 'area_ba_dinh',
      });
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

  describe('email verification', () => {
    it('needs a token', async () => {
      await http().post('/api/auth/email/send').expect(401);
      await http().post('/api/auth/email/verify').send({ code: '1234' }).expect(401);
    });

    it('4-digit code, stored hashed, expiry 10 min / resend 60 s in Vietnam time; success sets emailVerified', async () => {
      const { accessToken } = await register('0377777701', 'verify@email.com');
      const sent = await authed('post', '/auth/email/send', accessToken).expect(200);
      expect(sent.body).toEqual({ email: 'verify@email.com', resendAfterSeconds: 60, expiresInSeconds: 600 });
      const code = lastCode('verify@email.com');
      expect(code).toMatch(/^\d{4}$/);

      const stored = await emailCodes().findOne({});
      expect(stored).toMatchObject({ email: 'verify@email.com', attempts: 0 });
      expect(stored?.codeHash).toMatch(/^[0-9a-f]{64}$/);
      expect(JSON.stringify(stored)).not.toContain(`"${code}"`); // never stored in clear
      expect(stored?.expiresAt).toMatch(VN_TIME);
      expect(stored?.resendAt).toMatch(VN_TIME);
      expect(Date.parse(stored?.expiresAt as string) - Date.parse(stored?.resendAt as string)).toBe(9 * 60_000);
      expect(stored?.purgeAt).toBeInstanceOf(Date); // the TTL index needs a real Date

      await authed('post', '/auth/email/verify', accessToken).send({ code: '123456' }).expect(400); // not 4 digits
      const ok = await authed('post', '/auth/email/verify', accessToken).send({ code }).expect(200);
      expect(ok.body).toMatchObject({ email: 'verify@email.com', emailVerified: true });
      expect((await authed('get', '/me', accessToken)).body.emailVerified).toBe(true);
      expect(await emailCodes().countDocuments({})).toBe(0); // a used code is gone

      await authed('post', '/auth/email/send', accessToken)
        .expect(409)
        .expect((res) => expect(res.body.code).toBe('email_already_verified'));
      await authed('post', '/auth/email/verify', accessToken).send({ code }).expect(200); // idempotent
    });

    it('60 s resend cooldown; a new code replaces the old one', async () => {
      const { accessToken } = await register('0377777702', 'cool@email.com');
      await authed('post', '/auth/email/send', accessToken).expect(200);
      const first = lastCode('cool@email.com');
      const tooSoon = await authed('post', '/auth/email/send', accessToken).expect(429);
      expect(tooSoon.body).toMatchObject({ code: 'email_code_too_soon' });
      expect(tooSoon.body.retryAfterSeconds).toBeGreaterThan(55);
      expect(tooSoon.body.retryAfterSeconds).toBeLessThanOrEqual(60);
      expect(outbox.filter((m) => m.email === 'cool@email.com')).toHaveLength(1); // nothing sent

      await emailCodes().updateOne({}, { $set: { resendAt: toBusinessIso(new Date(Date.now() - 1000)) } });
      await authed('post', '/auth/email/send', accessToken).expect(200);
      const second = lastCode('cool@email.com');
      if (second !== first) {
        await authed('post', '/auth/email/verify', accessToken).send({ code: first }).expect(400);
      }
      await authed('post', '/auth/email/verify', accessToken).send({ code: second }).expect(200);
    });

    it('max 5 attempts, then a new code is needed', async () => {
      const { accessToken } = await register('0377777703', 'tries@email.com');
      await authed('post', '/auth/email/send', accessToken).expect(200);
      const code = lastCode('tries@email.com');
      const wrong = code === '0000' ? '1111' : '0000';
      for (const left of [4, 3, 2, 1, 0]) {
        const res = await authed('post', '/auth/email/verify', accessToken).send({ code: wrong }).expect(400);
        expect(res.body).toMatchObject({ code: 'email_code_invalid', attemptsLeft: left });
      }
      // Locked: even the right code is refused now.
      const locked = await authed('post', '/auth/email/verify', accessToken).send({ code }).expect(429);
      expect(locked.body).toMatchObject({ code: 'email_code_locked', attemptsLeft: 0 });
      expect((await authed('get', '/me', accessToken)).body.emailVerified).toBe(false);

      await emailCodes().updateOne({}, { $set: { resendAt: toBusinessIso(new Date(Date.now() - 1000)) } });
      await authed('post', '/auth/email/send', accessToken).expect(200);
      await authed('post', '/auth/email/verify', accessToken).send({ code: lastCode('tries@email.com') }).expect(200);
    });

    it('a code expires after 10 minutes; without a code there is nothing to verify', async () => {
      const { accessToken } = await register('0377777704', 'late@email.com');
      await authed('post', '/auth/email/verify', accessToken)
        .send({ code: '1234' })
        .expect(400)
        .expect((res) => expect(res.body.code).toBe('email_code_missing'));
      await authed('post', '/auth/email/send', accessToken).expect(200);
      await emailCodes().updateOne({}, { $set: { expiresAt: toBusinessIso(new Date(Date.now() - 1000)) } });
      await authed('post', '/auth/email/verify', accessToken)
        .send({ code: lastCode('late@email.com') })
        .expect(410)
        .expect((res) => expect(res.body.code).toBe('email_code_expired'));
    });

    it('ordering needs a verified email', async () => {
      const { accessToken } = await register('0377777705', 'buyer@email.com');
      const order = cart([{ foodBagId: 'bag_01', quantity: 1 }], { res_01: '18:30' });
      await authed('post', '/checkout', accessToken)
        .send(order)
        .expect(403)
        .expect((res) => expect(res.body.code).toBe('email_not_verified'));
      expect(await bagLeft('bag_01')).toBe(3); // nothing reserved
      await authed('post', '/auth/email/send', accessToken).expect(200);
      await authed('post', '/auth/email/verify', accessToken).send({ code: lastCode('buyer@email.com') }).expect(200);
      await authed('post', '/checkout', accessToken).send(order).expect(201);
    });

    it('changing the email resets emailVerified; an old code never verifies the new address', async () => {
      const { accessToken } = await registerVerified('0377777706', 'old@email.com');
      await authed('patch', '/me', accessToken).send({ email: 'old@email.com' }).expect(200); // same address: no reset
      expect((await authed('get', '/me', accessToken)).body.emailVerified).toBe(true);

      await authed('patch', '/me', accessToken)
        .send({ email: 'duong.nguyen@email.com' })
        .expect(409)
        .expect((res) => expect(res.body.code).toBe('email_taken'));
      await authed('patch', '/me', accessToken).send({ email: 'bad-address' }).expect(400);

      const changed = await authed('patch', '/me', accessToken).send({ email: ' New.Address@Email.com ' }).expect(200);
      expect(changed.body).toMatchObject({ email: 'new.address@email.com', emailVerified: false });
      await authed('post', '/checkout', accessToken)
        .send(cart([{ foodBagId: 'bag_01', quantity: 1 }], { res_01: '18:30' }))
        .expect(403);

      // A code sent before another change does not count for the newer address.
      await authed('post', '/auth/email/send', accessToken).expect(200);
      expect(lastCode('new.address@email.com')).toMatch(/^\d{4}$/);
      await authed('patch', '/me', accessToken).send({ email: 'third@email.com' }).expect(200);
      await authed('post', '/auth/email/verify', accessToken)
        .send({ code: lastCode('new.address@email.com') })
        .expect(400)
        .expect((res) => expect(res.body.code).toBe('email_code_missing'));
      await authed('post', '/auth/email/send', accessToken).expect(200); // new address: no cooldown carried over
      await authed('post', '/auth/email/verify', accessToken).send({ code: lastCode('third@email.com') }).expect(200);
      expect((await authed('get', '/me', accessToken)).body).toMatchObject({ email: 'third@email.com', emailVerified: true });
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

  describe('team data (read as stored, never seeded)', () => {
    it("serves the team's bag format with read-only defaults and can order it; hides bags of a missing restaurant", async () => {
      const bags = app.get<Model<Record<string, unknown>>>(getModelToken(Models.FoodBag)).collection;
      // As the team stores bags today: no pickupWindow / summary / art, extra fields.
      const teamBag = {
        _id: 'bag_team',
        restaurantId: 'res_02',
        name: 'Túi cơm tấm',
        price: 45000,
        originalPrice: 90000,
        left: 3,
        contents: ['cơm', 'sườn', 'trứng'],
        allergens: { peanut: false, seafood: false, gluten: false, dairy: false, egg: true, spicy: 'maybe' },
        ingredients: null,
        dietTags: null,
        categoryTags: ['RICE', 'LUNCH'],
      };
      await bags.insertMany([teamBag, { ...teamBag, _id: 'bag_orphan', restaurantId: 'res_gone' }] as never[]);

      const served = (await http().get('/api/food-bags/bag_team').expect(200)).body;
      expect(served).toMatchObject({
        id: 'bag_team',
        summary: 'cơm, sườn, trứng',
        pickupWindow: { start: '16:30', end: '21:30', label: '16:30 – 21:30' },
        art: 'rice',
        categoryTags: ['RICE', 'LUNCH'], // extra fields pass through
      });
      const stored = await bags.findOne({ _id: 'bag_team' as never });
      expect(stored).not.toHaveProperty('pickupWindow'); // nothing written back

      await http().get('/api/food-bags/bag_orphan').expect(404);
      const listed = (await http().get('/api/food-bags').expect(200)).body as { id: string }[];
      expect(listed.map((b) => b.id)).toContain('bag_team');
      expect(listed.map((b) => b.id)).not.toContain('bag_orphan');

      const order = await authed('post', '/checkout')
        .send(cart([{ foodBagId: 'bag_team', quantity: 1 }], { res_02: '20:30' }))
        .expect(201);
      expect(order.body.orders[0].money.total).toBe(45000);
      expect(await bagLeft('bag_team')).toBe(2);
    });

    it('refuses to seed anything but the in-memory database', async () => {
      const seed = new SeedService(app.get(getConnectionToken()), { seedAllowed: false } as AppConfig);
      await expect(seed.reset()).rejects.toMatchObject({ code: 'seed_not_allowed' });
      await seed.onApplicationBootstrap(); // no-op: does not throw, writes nothing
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
      await orders.updateOne({ _id: order.id }, { $set: { holdUntil: toBusinessIso(new Date(Date.now() - 1000)) } });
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
      for (const at of [...Object.values(done.statusHistory), done.createdAt, done.pickupQr.issuedAt, done.pickupQr.verifiedAt]) {
        expect(at).toMatch(VN_TIME);
      }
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
      const other = (await registerVerified('0388888888', 'b@b.com')).accessToken;
      await authed('get', `/orders/${order.id}`, other).expect(404);
      expect((await authed('get', '/orders', other)).body).toEqual([]);
      expect((await authed('get', '/orders')).body).toHaveLength(7);
    });
  });
});
