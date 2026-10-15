import type { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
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

  const slot = (start: string) => ({
    label: start,
    date: toBusinessDate(new Date()),
    start,
    end: start,
  });
  const cart = (
    items: { foodBagId: string; quantity: number; ownBox?: boolean }[],
    slots: Record<string, string>,
    promoCode: string | null = null,
  ) => ({
    cart: {
      items: items.map((i) => ({ ownBox: false, ...i })),
      pickupSlots: Object.fromEntries(
        Object.entries(slots).map(([r, s]) => [r, slot(s)]),
      ),
      promoCode,
    },
  });

  const bagLeft = async (id: string): Promise<number> =>
    (await http().get(`/api/food-bags/${id}`)).body.left;

  const login = async (
    identifier = 'duong.nguyen@email.com',
    password = 'EcoBite123',
  ) => {
    const res = await http()
      .post('/api/auth/login')
      .send({ identifier, password })
      .expect(200);
    return res.body.accessToken as string;
  };

  /** Checkout of 2 x bag_01 (res_01) and returns the order. */
  const placeOrder = async () => {
    const res = await authed('post', '/checkout')
      .send(cart([{ foodBagId: 'bag_01', quantity: 2 }], { res_01: '18:30' }))
      .expect(201);
    return res.body.orders[0] as {
      id: string;
      orderCode: string;
      status: string;
    };
  };

  const pay = async (
    orderId: string,
    outcome: 'success' | 'failed' | 'expired' = 'success',
  ) => {
    const session = (
      await authed('post', `/orders/${orderId}/payments`).send({}).expect(201)
    ).body;
    await http()
      .post(`/api/dev/payments/${session.id}/resolve`)
      .send({ outcome })
      .expect(200);
    return session as { id: string };
  };

  /** Pickup times depend on the time of day: the suite runs at 10:00 (Vietnam), before the first one. */
  const todayAt = (time: string) =>
    new Date(`${toBusinessDate(new Date())}T${time}:00+07:00`);

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
    vi.setSystemTime(todayAt('10:00'));
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(EmailCodeSender)
      .useValue({
        send: async (email: string, code: string) =>
          void outbox.push({ email, code }),
      })
      .compile();
    app = configureApp(
      moduleRef.createNestApplication(),
    ) as INestApplication<App>;
    await app.init();
  });

  afterAll(async () => {
    vi.useRealTimers();
    await app?.close();
  });

  beforeEach(async () => {
    await http().post('/api/dev/seed/reset').expect(204);
    token = await login();
  });

  /**
   * Register, step 1: the registration waits in `otpchallenges` (no account yet) and a code is emailed.
   * `users` survives the seed reset (shared collection), so every test uses its own phone / email.
   */
  const register = async (phone: string, email: string) => {
    const res = await http()
      .post('/api/auth/register')
      .send({ phone, email, password: 'Secret123' })
      .expect(201);
    return res.body as {
      email: string;
      resendAfterSeconds: number;
      expiresInSeconds: number;
    };
  };

  /** Register + the emailed code: the account now exists (verified) and is signed in. */
  const registerVerified = async (phone: string, email: string) => {
    const { email: registered } = await register(phone, email);
    const res = await http()
      .post('/api/auth/register/verify')
      .send({ email: registered, code: lastCode(registered) })
      .expect(200);
    return res.body as {
      accessToken: string;
      account: { id: string; email: string; emailVerified: boolean };
    };
  };

  const collection = (name: string) =>
    app.get<Model<Record<string, unknown>>>(getModelToken(name)).collection;
  const challenges = () => collection(Models.OtpChallenge);
  const emailCodes = () => collection(Models.EmailVerification);
  const expire = (col: ReturnType<typeof collection>, id: string) =>
    col.updateOne(
      { _id: id as never },
      { $set: { expiresAt: toBusinessIso(new Date(Date.now() - 1000)) } },
    );
  const endCooldown = (col: ReturnType<typeof collection>, id: string) =>
    col.updateOne(
      { _id: id as never },
      { $set: { resendAt: toBusinessIso(new Date(Date.now() - 1000)) } },
    );

  describe('auth', () => {
    it('register keeps a pending registration (no account); the right code creates the verified account; then login', async () => {
      const users = collection(Models.User);
      const sent = await register('0987 654 321', 'New@Email.com');
      expect(sent).toEqual({
        email: 'new@email.com',
        resendAfterSeconds: 60,
        expiresInSeconds: 300,
      });
      expect(await users.countDocuments({ email: 'new@email.com' })).toBe(0); // not an account yet

      const pending = await challenges().findOne({
        _id: 'new@email.com' as never,
      });
      expect(pending).toMatchObject({
        email: 'new@email.com',
        phone: '0987654321',
        emailVerified: false,
        attempts: 0,
      });
      expect(pending?.passwordHash).toMatch(/^\$2[aby]\$/); // bcrypt, never the password
      expect(pending?.codeHash).toMatch(/^[0-9a-f]{64}$/);
      expect(JSON.stringify(pending)).not.toContain(
        `"${lastCode('new@email.com')}"`,
      );
      expect(pending?.createdAt).toMatch(VN_TIME);
      expect(pending?.expiresAt).toMatch(VN_TIME);
      expect(pending?.resendAt).toMatch(VN_TIME);
      expect(
        Date.parse(pending?.expiresAt as string) -
          Date.parse(pending?.resendAt as string),
      ).toBe(4 * 60_000);
      expect(pending?.purgeAt).toBeInstanceOf(Date); // MongoDB's TTL index removes it after 5 minutes
      // a pending registration cannot log in
      await http()
        .post('/api/auth/login')
        .send({ identifier: 'new@email.com', password: 'Secret123' })
        .expect(401);

      const verified = await http()
        .post('/api/auth/register/verify')
        .send({ email: ' NEW@email.com ', code: lastCode('new@email.com') })
        .expect(200);
      expect(verified.body.accessToken).toBeTruthy();
      expect(verified.body.account).toMatchObject({
        phone: '0987654321',
        email: 'new@email.com',
        name: '',
        areaId: null,
        emailVerified: true,
      });
      expect(
        await challenges().countDocuments({ _id: 'new@email.com' as never }),
      ).toBe(0); // moved
      expect(await users.findOne({ email: 'new@email.com' })).toMatchObject({
        emailVerified: true,
        phone: '0987654321',
      });

      const me = await authed('patch', '/me', verified.body.accessToken)
        .send({ name: 'Trần An', areaId: 'area_dong_da' })
        .expect(200);
      expect(me.body).toMatchObject({
        name: 'Trần An',
        areaId: 'area_dong_da',
        emailVerified: true,
      });
      const again = (
        await http()
          .post('/api/auth/login')
          .send({ identifier: '0987 654 321', password: 'Secret123' })
          .expect(200)
      ).body;
      expect(again.account.emailVerified).toBe(true);
      // the code was used up
      await http()
        .post('/api/auth/register/verify')
        .send({ email: 'new@email.com', code: '0000' })
        .expect(410);
    });

    it('shares the users collection: foreign documents survive the seed and new accounts use the shared format', async () => {
      const users = collection(Models.User);
      // Documents written by the other backend (placeholder values, both `_id` types).
      await users.insertMany([
        {
          _id: 'ObjectId',
          phone: '0901111111',
          email: 'other@demo.vn',
          passwordHash: '...',
          fullName: 'Nguyễn Demo',
        },
        {
          phone: '0902222222',
          email: 'other2@demo.vn',
          passwordHash: 'hunter22',
          fullName: 'Nguyễn Demo',
        },
      ] as never[]);
      await http().post('/api/dev/seed/reset').expect(204);
      expect(
        await users.countDocuments({
          email: { $in: ['other@demo.vn', 'other2@demo.vn'] },
        }),
      ).toBe(2);
      expect(
        await users.countDocuments({ email: 'duong.nguyen@email.com' }),
      ).toBe(1); // not duplicated
      // Vietnam month, not UTC; the demo account is verified.
      expect((await authed('get', '/me')).body).toMatchObject({
        memberSince: '2026-08',
        emailVerified: true,
      });

      // Unreadable hashes are a wrong password, not a crash.
      await http()
        .post('/api/auth/login')
        .send({ identifier: 'other@demo.vn', password: '...' })
        .expect(401);
      await http()
        .post('/api/auth/login')
        .send({ identifier: 'other2@demo.vn', password: 'hunter22' })
        .expect(401);
      // Their email / phone count as taken.
      await http()
        .post('/api/auth/register')
        .send({
          phone: '0901111111',
          email: 'fresh@email.com',
          password: 'Secret123',
        })
        .expect(409);

      const created = await registerVerified('0903333333', 'fresh@email.com');
      await authed('patch', '/me', created.accessToken)
        .send({ name: 'Lê Mai', areaId: 'area_ba_dinh' })
        .expect(200);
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
      expect(
        (await authed('get', '/me', created.accessToken).expect(200)).body,
      ).toMatchObject({
        name: 'Lê Mai',
        areaId: 'area_ba_dinh',
      });
    });

    it('remembered login: a valid token is exchanged for a fresh 30-day one; expired / invalid tokens must log in again', async () => {
      const jwt = app.get(JwtService);
      const seconds = (t: string) => {
        const { iat, exp } = jwt.decode<{ iat: number; exp: number }>(t);
        return exp - iat;
      };
      expect(seconds(token)).toBe(30 * 24 * 3600); // a login lasts 30 days

      const refreshed = await authed('post', '/auth/refresh').expect(200);
      expect(refreshed.body.account).toMatchObject({
        id: 'usr_001',
        email: 'duong.nguyen@email.com',
        emailVerified: true,
      });
      expect(seconds(refreshed.body.accessToken)).toBe(30 * 24 * 3600); // full lifetime again (sliding)
      await authed('get', '/me', refreshed.body.accessToken).expect(200);

      await http().post('/api/auth/refresh').expect(401); // no token
      // not used for 30 days: the token has expired
      const expired = await jwt.signAsync(
        { sub: 'usr_001' },
        { expiresIn: -10 },
      );
      await authed('post', '/auth/refresh', expired).expect(401);
      await authed('post', '/auth/refresh', `${token}x`).expect(401); // tampered
      // a token of an account that no longer exists
      const ghost = await jwt.signAsync({ sub: 'usr_gone' });
      await authed('post', '/auth/refresh', ghost).expect(401);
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

  describe('registration code', () => {
    it('60 s resend cooldown; a new code replaces the old one', async () => {
      await register('0377777702', 'cool@email.com');
      const first = lastCode('cool@email.com');
      const tooSoon = await http()
        .post('/api/auth/register/resend')
        .send({ email: 'cool@email.com' })
        .expect(429);
      expect(tooSoon.body).toMatchObject({ code: 'email_code_too_soon' });
      expect(tooSoon.body.retryAfterSeconds).toBeGreaterThan(55);
      expect(tooSoon.body.retryAfterSeconds).toBeLessThanOrEqual(60);
      expect(outbox.filter((m) => m.email === 'cool@email.com')).toHaveLength(
        1,
      ); // nothing sent

      await endCooldown(challenges(), 'cool@email.com');
      await http()
        .post('/api/auth/register/resend')
        .send({ email: 'cool@email.com' })
        .expect(200);
      const second = lastCode('cool@email.com');
      if (second !== first) {
        await http()
          .post('/api/auth/register/verify')
          .send({ email: 'cool@email.com', code: first })
          .expect(400);
      }
      await http()
        .post('/api/auth/register/verify')
        .send({ email: 'cool@email.com', code: second })
        .expect(200);
    });

    it('max 5 attempts, then a new code is needed', async () => {
      await register('0377777703', 'tries@email.com');
      const code = lastCode('tries@email.com');
      const wrong = code === '0000' ? '1111' : '0000';
      for (const left of [4, 3, 2, 1, 0]) {
        const res = await http()
          .post('/api/auth/register/verify')
          .send({ email: 'tries@email.com', code: wrong })
          .expect(400);
        expect(res.body).toMatchObject({
          code: 'email_code_invalid',
          attemptsLeft: left,
        });
      }
      // Locked: even the right code is refused now.
      const locked = await http()
        .post('/api/auth/register/verify')
        .send({ email: 'tries@email.com', code })
        .expect(429);
      expect(locked.body).toMatchObject({
        code: 'email_code_locked',
        attemptsLeft: 0,
      });

      await endCooldown(challenges(), 'tries@email.com');
      await http()
        .post('/api/auth/register/resend')
        .send({ email: 'tries@email.com' })
        .expect(200);
      await http()
        .post('/api/auth/register/verify')
        .send({ email: 'tries@email.com', code: lastCode('tries@email.com') })
        .expect(200);
    });

    it('not verified within 5 minutes: the registration is gone and the same email / phone register again', async () => {
      await register('0377777704', 'late@email.com');
      await expire(challenges(), 'late@email.com');
      await http()
        .post('/api/auth/register/verify')
        .send({ email: 'late@email.com', code: lastCode('late@email.com') })
        .expect(410)
        .expect((res) => expect(res.body.code).toBe('registration_expired'));
      await http()
        .post('/api/auth/register/resend')
        .send({ email: 'late@email.com' })
        .expect(410)
        .expect((res) => expect(res.body.code).toBe('registration_expired'));
      expect(
        await collection(Models.User).countDocuments({
          email: 'late@email.com',
        }),
      ).toBe(0); // never an account
      await http()
        .post('/api/auth/login')
        .send({ identifier: 'late@email.com', password: 'Secret123' })
        .expect(401);

      await register('0377777704', 'late@email.com'); // register again: not "taken"
      await http()
        .post('/api/auth/register/verify')
        .send({ email: 'late@email.com', code: lastCode('late@email.com') })
        .expect(200);
    });

    it('registering again replaces the unfinished registration (also when only the phone repeats)', async () => {
      await register('0377777705', 'first.try@email.com');
      const oldCode = lastCode('first.try@email.com');
      await register('0377777705', 'second.try@email.com'); // same phone, corrected email
      expect(await challenges().countDocuments({ phone: '0377777705' })).toBe(
        1,
      );
      await http()
        .post('/api/auth/register/verify')
        .send({ email: 'first.try@email.com', code: oldCode })
        .expect(410);
      await http()
        .post('/api/auth/register/verify')
        .send({
          email: 'second.try@email.com',
          code: lastCode('second.try@email.com'),
        })
        .expect(200);
    });

    it('a refused email leaves no registration behind', async () => {
      const send = app.get(EmailCodeSender) as {
        send: (e: string, c: string) => Promise<void>;
      };
      const original = send.send;
      send.send = async () => {
        throw new Error('SMTP down');
      };
      try {
        await http()
          .post('/api/auth/register')
          .send({
            phone: '0377777706',
            email: 'smtp.down@email.com',
            password: 'Secret123',
          })
          .expect(502)
          .expect((res) => expect(res.body.code).toBe('email_send_failed'));
      } finally {
        send.send = original;
      }
      expect(
        await challenges().countDocuments({
          _id: 'smtp.down@email.com' as never,
        }),
      ).toBe(0);
    });
  });

  describe('email change verification', () => {
    it('needs a token', async () => {
      await http().post('/api/auth/email/send').expect(401);
      await http()
        .post('/api/auth/email/verify')
        .send({ code: '1234' })
        .expect(401);
    });

    it('changing the email resets emailVerified, blocks ordering, and an old code never verifies a newer address', async () => {
      const { accessToken } = await registerVerified(
        '0377777707',
        'old@email.com',
      );
      await authed('post', '/auth/email/send', accessToken)
        .expect(409)
        .expect((res) => expect(res.body.code).toBe('email_already_verified'));
      await authed('patch', '/me', accessToken)
        .send({ email: 'old@email.com' })
        .expect(200); // same address: no reset
      expect((await authed('get', '/me', accessToken)).body.emailVerified).toBe(
        true,
      );

      await authed('patch', '/me', accessToken)
        .send({ email: 'duong.nguyen@email.com' })
        .expect(409)
        .expect((res) => expect(res.body.code).toBe('email_taken'));
      await authed('patch', '/me', accessToken)
        .send({ email: 'bad-address' })
        .expect(400);

      const changed = await authed('patch', '/me', accessToken)
        .send({ email: ' New.Address@Email.com ' })
        .expect(200);
      expect(changed.body).toMatchObject({
        email: 'new.address@email.com',
        emailVerified: false,
      });
      await authed('post', '/checkout', accessToken)
        .send(cart([{ foodBagId: 'bag_01', quantity: 1 }], { res_01: '18:30' }))
        .expect(403)
        .expect((res) => expect(res.body.code).toBe('email_not_verified'));

      // a 4-digit code, stored hashed, 5 minutes
      const sent = await authed('post', '/auth/email/send', accessToken).expect(
        200,
      );
      expect(sent.body).toEqual({
        email: 'new.address@email.com',
        resendAfterSeconds: 60,
        expiresInSeconds: 300,
      });
      expect(lastCode('new.address@email.com')).toMatch(/^\d{4}$/);
      const stored = await emailCodes().findOne({});
      expect(stored?.codeHash).toMatch(/^[0-9a-f]{64}$/);
      expect(stored?.expiresAt).toMatch(VN_TIME);
      await authed('post', '/auth/email/send', accessToken).expect(429); // 60 s cooldown

      // A code sent before another change does not count for the newer address.
      await authed('patch', '/me', accessToken)
        .send({ email: 'third@email.com' })
        .expect(200);
      await authed('post', '/auth/email/verify', accessToken)
        .send({ code: lastCode('new.address@email.com') })
        .expect(400)
        .expect((res) => expect(res.body.code).toBe('email_code_missing'));
      await authed('post', '/auth/email/send', accessToken).expect(200); // new address: no cooldown carried over
      await authed('post', '/auth/email/verify', accessToken)
        .send({ code: lastCode('third@email.com') })
        .expect(200);
      expect((await authed('get', '/me', accessToken)).body).toMatchObject({
        email: 'third@email.com',
        emailVerified: true,
      });
      await authed('post', '/checkout', accessToken)
        .send(cart([{ foodBagId: 'bag_01', quantity: 1 }], { res_01: '18:30' }))
        .expect(201);
    });

    it('an email-change code expires after 5 minutes; 5 wrong tries lock it', async () => {
      const { accessToken } = await registerVerified(
        '0377777708',
        'change.rules@email.com',
      );
      await authed('patch', '/me', accessToken)
        .send({ email: 'changed.rules@email.com' })
        .expect(200);
      await authed('post', '/auth/email/send', accessToken).expect(200);
      const code = lastCode('changed.rules@email.com');
      const wrong = code === '0000' ? '1111' : '0000';
      for (const left of [4, 3, 2, 1, 0]) {
        const res = await authed('post', '/auth/email/verify', accessToken)
          .send({ code: wrong })
          .expect(400);
        expect(res.body.attemptsLeft).toBe(left);
      }
      await authed('post', '/auth/email/verify', accessToken)
        .send({ code })
        .expect(429);

      const users = collection(Models.User);
      const account = await users.findOne({ email: 'changed.rules@email.com' });
      await endCooldown(emailCodes(), String(account?._id));
      await authed('post', '/auth/email/send', accessToken).expect(200);
      await expire(emailCodes(), String(account?._id));
      await authed('post', '/auth/email/verify', accessToken)
        .send({ code: lastCode('changed.rules@email.com') })
        .expect(410)
        .expect((res) => expect(res.body.code).toBe('email_code_expired'));
      // an existing account is never deleted by the code rules
      expect(
        await users.countDocuments({ email: 'changed.rules@email.com' }),
      ).toBe(1);
    });
  });

  describe('catalog', () => {
    it('is public and serves the demo data', async () => {
      expect(
        (await http().get('/api/restaurants').expect(200)).body,
      ).toHaveLength(6);
      expect((await http().get('/api/areas').expect(200)).body).toHaveLength(4);
      expect(
        (await http().get('/api/food-bags?restaurantId=res_01').expect(200))
          .body,
      ).toHaveLength(3);
      await http().get('/api/restaurants/res_99').expect(404);
      const slots = (
        await http().get('/api/restaurants/res_01/pickup-slots').expect(200)
      ).body;
      expect(slots[0]).toMatchObject({ start: '16:30', left: 5 });
    });
  });

  describe('team data (read as stored, never seeded)', () => {
    it("serves the team's bag format with read-only defaults and can order it; hides bags of a missing restaurant", async () => {
      const bags = app.get<Model<Record<string, unknown>>>(
        getModelToken(Models.FoodBag),
      ).collection;
      // As the team stores bags today: no pickupWindow / summary / art, extra fields.
      const teamBag = {
        _id: 'bag_team',
        restaurantId: 'res_02',
        name: 'Túi cơm tấm',
        price: 45000,
        originalPrice: 90000,
        left: 3,
        contents: ['cơm', 'sườn', 'trứng'],
        allergens: {
          peanut: false,
          seafood: false,
          gluten: false,
          dairy: false,
          egg: true,
          spicy: 'maybe',
        },
        ingredients: null,
        dietTags: null,
        categoryTags: ['RICE', 'LUNCH'],
      };
      await bags.insertMany([
        teamBag,
        { ...teamBag, _id: 'bag_orphan', restaurantId: 'res_gone' },
      ] as never[]);

      const served = (await http().get('/api/food-bags/bag_team').expect(200))
        .body;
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
      const listed = (await http().get('/api/food-bags').expect(200)).body as {
        id: string;
      }[];
      expect(listed.map((b) => b.id)).toContain('bag_team');
      expect(listed.map((b) => b.id)).not.toContain('bag_orphan');

      const order = await authed('post', '/checkout')
        .send(
          cart([{ foodBagId: 'bag_team', quantity: 1 }], { res_02: '20:30' }),
        )
        .expect(201);
      expect(order.body.orders[0].money.total).toBe(45000);
      expect(await bagLeft('bag_team')).toBe(2);
    });

    it('refuses to seed anything but the in-memory database', async () => {
      const seed = new SeedService(app.get(getConnectionToken()), {
        seedAllowed: false,
      } as AppConfig);
      await expect(seed.reset()).rejects.toMatchObject({
        code: 'seed_not_allowed',
      });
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
      expect(first.money).toEqual({
        subtotal: 90000,
        bagSavings: 22000,
        promoDiscount: 10000,
        ownBoxDiscount: 4000,
        total: 76000,
      });
      expect(second.money.total).toBe(45000);
      expect(first).not.toHaveProperty('holdUntil');
      expect(await bagLeft('bag_01')).toBe(1);
      expect(await bagLeft('bag_04')).toBe(2);
    });

    it('D-32: an account keeps its cart and favourites; another account never sees them', async () => {
      expect((await authed('get', '/me/state').expect(200)).body).toEqual({
        cart: [],
        favorites: [],
        extras: {},
      });
      const saved = (
        await http()
          .put('/api/me/cart')
          .set('Authorization', `Bearer ${token}`)
          .send({
            // the app sends its whole cart: extra fields are dropped
            items: [
              { foodBagId: 'bag_01', quantity: 2, ownBox: true, name: 'x', unitPrice: 1 },
            ],
            pickupSlots: {},
          })
          .expect(200)
      ).body;
      expect(saved.cart).toEqual([
        { foodBagId: 'bag_01', quantity: 2, ownBox: true },
      ]);
      await http()
        .put('/api/me/favorites')
        .set('Authorization', `Bearer ${token}`)
        .send({ favorites: ['restaurant:res_02', 'restaurant:res_02'] })
        .expect(200);
      expect((await authed('get', '/me/state').expect(200)).body).toEqual({
        cart: [{ foodBagId: 'bag_01', quantity: 2, ownBox: true }],
        favorites: ['restaurant:res_02'],
        extras: {},
      });

      // D-37: named extras (the AI chat): kept as sent, unknown names and huge values refused
      const chat = { currentId: 'conv_1', conversations: [{ id: 'conv_1', startedAt: 'a', updatedAt: 'b', messages: [{ id: 'm1', role: 'user', text: 'Món cay?', createdAt: 'c' }] }] };
      await http()
        .put('/api/me/extras/aiConversations')
        .set('Authorization', `Bearer ${token}`)
        .send({ value: chat })
        .expect(200);
      expect((await authed('get', '/me/state').expect(200)).body.extras).toEqual({ aiConversations: chat });
      await http()
        .put('/api/me/extras/somethingElse')
        .set('Authorization', `Bearer ${token}`)
        .send({ value: {} })
        .expect(400);
      await http()
        .put('/api/me/extras/aiConversations')
        .set('Authorization', `Bearer ${token}`)
        .send({ value: 'text' })
        .expect(400);
      await http()
        .put('/api/me/extras/aiConversations')
        .set('Authorization', `Bearer ${token}`)
        .send({ value: { big: 'x'.repeat(300_001) } })
        .expect(400)
        .expect((res) => expect(res.body.code).toBe('account_data_too_large'));
      // a large but allowed history still fits through the JSON body limit
      await http()
        .put('/api/me/extras/aiConversations')
        .set('Authorization', `Bearer ${token}`)
        .send({ value: { big: 'x'.repeat(200_000) } })
        .expect(200);
      await http().put('/api/me/extras/aiConversations').send({ value: {} }).expect(401);

      // malformed input is refused, nothing changes
      await http()
        .put('/api/me/cart')
        .set('Authorization', `Bearer ${token}`)
        .send({ items: [{ foodBagId: 'bag_01', quantity: 0, ownBox: false }] })
        .expect(400);
      await http()
        .put('/api/me/favorites')
        .set('Authorization', `Bearer ${token}`)
        .send({ favorites: ['<script>'] })
        .expect(400);
      await http().get('/api/me/state').expect(401);

      // emptying is saved too
      await http()
        .put('/api/me/cart')
        .set('Authorization', `Bearer ${token}`)
        .send({ items: [] })
        .expect(200);
      expect((await authed('get', '/me/state').expect(200)).body.cart).toEqual([]);
    });

    it('real time: pickup times the clock has reached are not offered and cannot be ordered', async () => {
      const morning = todayAt('10:00');
      try {
        vi.setSystemTime(todayAt('17:32'));
        const slots = (
          await http().get('/api/restaurants/res_01/pickup-slots').expect(200)
        ).body as { start: string }[];
        expect(slots[0].start).toBe('18:00');
        // bag_01 can be collected 17:30-19:30: 17:30 has just passed, 18:00 is fine
        await authed('post', '/checkout')
          .send(cart([{ foodBagId: 'bag_01', quantity: 1 }], { res_01: '17:30' }))
          .expect(400)
          .expect((res) => expect(res.body.code).toBe('pickup_slot_passed'));
        expect(await bagLeft('bag_01')).toBe(3);
        await authed('post', '/checkout')
          .send(cart([{ foodBagId: 'bag_01', quantity: 1 }], { res_01: '18:00' }))
          .expect(201);
      } finally {
        vi.setSystemTime(morning);
      }
    });

    it('rejects sold-out bags, missing or out-of-window slots, and leaves stock untouched', async () => {
      const reject = async (body: object, code: string) =>
        authed('post', '/checkout')
          .send(body)
          .expect((res) => expect(res.body.code).toBe(code));

      await reject(
        cart([{ foodBagId: 'bag_07', quantity: 1 }], { res_02: '19:00' }),
        'bag_unavailable',
      );
      await reject(
        cart([{ foodBagId: 'bag_01', quantity: 4 }], { res_01: '18:30' }),
        'bag_unavailable',
      );
      await reject(
        cart([{ foodBagId: 'bag_01', quantity: 1 }], {}),
        'pickup_slot_missing',
      );
      await reject(
        cart([{ foodBagId: 'bag_01', quantity: 1 }], { res_01: '21:00' }),
        'pickup_slot_invalid',
      );
      // bag_01 (17:30-19:30) and bag_03 (20:00-21:30) never overlap.
      await reject(
        cart(
          [
            { foodBagId: 'bag_01', quantity: 1 },
            { foodBagId: 'bag_03', quantity: 1 },
          ],
          { res_01: '19:00' },
        ),
        'pickup_slot_invalid',
      );
      await reject(
        cart(
          [{ foodBagId: 'bag_01', quantity: 1 }],
          { res_01: '18:30' },
          'NOPE',
        ),
        'promo_not_found',
      );
      expect(await bagLeft('bag_01')).toBe(3);
    });

    it('never oversells under concurrent checkouts', async () => {
      const results = await Promise.all(
        [1, 2, 3].map(() =>
          authed('post', '/checkout').send(
            cart([{ foodBagId: 'bag_01', quantity: 2 }], { res_01: '18:30' }),
          ),
        ),
      );
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      expect(await bagLeft('bag_01')).toBe(1);
    });
  });

  describe('payment', () => {
    it('success marks the order paid and issues a pickup QR; the session is reused while pending', async () => {
      const order = await placeOrder();
      const first = (
        await authed('post', `/orders/${order.id}/payments`)
          .send({})
          .expect(201)
      ).body;
      expect(first).toMatchObject({
        status: 'pending',
        amount: 90000,
        qr: { kind: 'payment' },
      });
      const again = (
        await authed('post', `/orders/${order.id}/payments`)
          .send({})
          .expect(201)
      ).body;
      expect(again.id).toBe(first.id);

      await http()
        .post(`/api/dev/payments/${first.id}/resolve`)
        .send({ outcome: 'success' })
        .expect(200);
      expect(
        (await authed('get', `/payments/${first.id}`).expect(200)).body.status,
      ).toBe('success');
      const paid = (await authed('get', `/orders/${order.id}`).expect(200))
        .body;
      expect(paid).toMatchObject({
        status: 'paid',
        paymentStatus: 'success',
        pickupQr: { kind: 'pickup', orderCode: order.orderCode },
      });
      expect(paid.pickupQr.token).not.toContain(order.id);
      await authed('post', `/orders/${order.id}/payments`).send({}).expect(409);
    });

    it('only a QR bank transfer has a payment session (card is not offered, cash is paid at the counter)', async () => {
      const order = await placeOrder();
      await authed('post', `/orders/${order.id}/payments`)
        .send({ method: 'card' })
        .expect(400);
      await authed('post', `/orders/${order.id}/payments`)
        .send({ method: 'cash' })
        .expect(400);
      const methods = (await http().get('/api/payment-methods').expect(200))
        .body as { id: string; enabled: boolean }[];
      expect(methods.map((m) => [m.id, m.enabled])).toEqual([
        ['bank_qr', true],
        ['cash', true],
      ]);
    });

    it('D-33 cash: confirmed at checkout with a pickup QR, paid when the bags are received, nothing to refund on cancel', async () => {
      const left = await bagLeft('bag_01');
      const { orders } = (
        await authed('post', '/checkout')
          .send({
            ...cart(
              [
                { foodBagId: 'bag_01', quantity: 1 },
                { foodBagId: 'bag_04', quantity: 1 },
              ],
              { res_01: '18:30', res_03: '18:00' },
            ),
            paymentMethod: 'cash',
          })
          .expect(201)
      ).body;
      expect(orders).toHaveLength(2);
      for (const o of orders) {
        expect(o).toMatchObject({
          status: 'paid',
          paymentMethod: 'cash',
          paymentStatus: 'pending',
          pickupQr: { kind: 'pickup', verifiedAt: null },
        });
        expect(Object.keys(o.statusHistory)).toEqual(['placed', 'paid']);
        // no payment QR for a cash order
        await authed('post', `/orders/${o.id}/payments`).send({}).expect(409);
      }
      expect(await bagLeft('bag_01')).toBe(left - 1);

      const [first, second] = orders;
      await http().post(`/api/dev/orders/${first.id}/advance`).expect(200);
      await http().post(`/api/dev/orders/${first.id}/advance`).expect(200);
      await http()
        .post(`/api/dev/orders/${first.id}/staff-scan`)
        .send({})
        .expect(200);
      const done = (
        await authed('post', `/orders/${first.id}/confirm-received`).expect(200)
      ).body;
      expect(done).toMatchObject({ status: 'picked_up', paymentStatus: 'success' });

      // a cash order waits for its pickup time: it is never swept as an unpaid hold
      const cancelled = (
        await authed('post', `/orders/${second.id}/cancel`)
          .send({ reason: 'Tôi đổi ý' })
          .expect(200)
      ).body;
      expect(cancelled).toMatchObject({
        status: 'cancelled',
        cancellation: { refund: { status: 'none', amount: 0 } },
      });

      await authed('post', '/checkout')
        .send({
          ...cart([{ foodBagId: 'bag_01', quantity: 1 }], { res_01: '18:30' }),
          paymentMethod: 'card',
        })
        .expect(400);
    });

    it('failed keeps the order placed and allows a retry; expired ends the order and frees the bags', async () => {
      const order = await placeOrder();
      const failed = await pay(order.id, 'failed');
      expect((await authed('get', `/orders/${order.id}`)).body).toMatchObject({
        status: 'placed',
        paymentStatus: 'failed',
      });
      const retry = (
        await authed('post', `/payments/${failed.id}/retry`).expect(201)
      ).body;
      expect(retry.id).not.toBe(failed.id);

      await http()
        .post(`/api/dev/payments/${retry.id}/resolve`)
        .send({ outcome: 'expired' })
        .expect(200);
      expect((await authed('get', `/orders/${order.id}`)).body.status).toBe(
        'expired',
      );
      expect(await bagLeft('bag_01')).toBe(3);
    });

    it('an order whose hold ran out expires on the next read', async () => {
      const order = await placeOrder();
      const orders = app.get<Model<OrderDoc>>(getModelToken(Models.Order));
      await orders.updateOne(
        { _id: order.id },
        { $set: { holdUntil: toBusinessIso(new Date(Date.now() - 1000)) } },
      );
      expect((await authed('get', `/orders/${order.id}`)).body.status).toBe(
        'expired',
      );
      expect(await bagLeft('bag_01')).toBe(3);
    });
  });

  describe('SePay webhook (D-29)', () => {
    const KEY = 'Apikey test-sepay-key';
    let nextTxId = 1;
    const sepay = (
      fields: { content: string; transferAmount: number; transferType?: 'in' | 'out'; code?: string | null; id?: number },
      authorization = KEY,
    ) =>
      http()
        .post('/api/payments/webhook/sepay')
        .set('Authorization', authorization)
        .send({
          id: nextTxId++,
          gateway: 'MBBank',
          transactionDate: '2026-10-12 14:02:37',
          accountNumber: '0813910265',
          code: null,
          transferType: 'in',
          accumulated: 0,
          referenceCode: 'FT26285',
          description: fields.content,
          ...fields,
        });
    const note = (orderCode: string) => orderCode.replace(/-/g, '');
    const startPayment = async (orderId: string) =>
      (await authed('post', `/orders/${orderId}/payments`).send({}).expect(201)).body as { id: string; amount: number };
    const transactions = () => collection(Models.BankTransaction);

    it('needs the SePay API key', async () => {
      await sepay({ content: 'x', transferAmount: 1 }, 'Apikey wrong').expect(401);
      await sepay({ content: 'x', transferAmount: 1 }, '').expect(401);
      await http().post('/api/payments/webhook/sepay').set('Authorization', KEY).send({}).expect(400);
    });

    it('money with the transfer note and the full amount pays the order, once', async () => {
      const order = await placeOrder();
      const session = await startPayment(order.id);
      const id = 900001;
      const answer = (
        await sepay({ id, content: `MBVCB.1.${note(order.orderCode)} chuyen tien`, transferAmount: session.amount }).expect(200)
      ).body;
      expect(answer).toEqual({ success: true, result: 'paid' });

      expect((await authed('get', `/payments/${session.id}`)).body.status).toBe('success');
      const paid = (await authed('get', `/orders/${order.id}`)).body;
      expect(paid).toMatchObject({ status: 'paid', paymentStatus: 'success', pickupQr: { kind: 'pickup' } });

      const again = (await sepay({ id, content: note(order.orderCode), transferAmount: session.amount }).expect(200)).body;
      expect(again).toEqual({ success: true, result: 'paid', duplicate: true });
      expect(await transactions().findOne({ _id: `sepay_${id}` as never })).toMatchObject({
        result: 'paid',
        paymentId: session.id,
        orderId: order.id,
        transferNote: note(order.orderCode),
        receivedAt: expect.stringMatching(VN_TIME),
      });
    });

    it('too little money, an unknown note or an outgoing transfer change nothing', async () => {
      const order = await placeOrder();
      const session = await startPayment(order.id);

      expect(
        (await sepay({ code: note(order.orderCode), content: 'x', transferAmount: session.amount - 1000 })).body.result,
      ).toBe('underpaid');
      expect((await sepay({ content: 'chuyen tien an trua', transferAmount: session.amount })).body.result).toBe('unmatched');
      expect((await sepay({ content: 'EB2001999', transferAmount: session.amount })).body.result).toBe('unmatched');
      expect(
        (await sepay({ content: note(order.orderCode), transferAmount: session.amount, transferType: 'out' })).body.result,
      ).toBe('ignored');

      expect((await authed('get', `/payments/${session.id}`)).body.status).toBe('pending');
      expect((await authed('get', `/orders/${order.id}`)).body.status).toBe('placed');
    });

    it('only the webhook pays: no simulator timer, not even an old one or one set from the DevMenu', async () => {
      const scenario = (
        await http().put('/api/dev/payment-scenario').send({ outcome: 'success', resolveAfterMs: 1 }).expect(200)
      ).body;
      expect(scenario.resolveAfterMs).toBe(0);

      const order = await placeOrder();
      const session = await startPayment(order.id);
      await collection(Models.Payment).updateOne(
        { _id: session.id as never },
        { $set: { simulatedResolveAt: toBusinessIso(new Date(Date.now() - 1000)), simulatedOutcome: 'success' } },
      );
      expect((await authed('get', `/payments/${session.id}`)).body.status).toBe('pending');
      expect((await authed('get', `/orders/${order.id}`)).body.status).toBe('placed');

      await sepay({ content: note(order.orderCode), transferAmount: session.amount }).expect(200);
      expect((await authed('get', `/payments/${session.id}`)).body.status).toBe('success');
    });

    it('money that arrives after the hold ran out does not pay the expired order', async () => {
      const order = await placeOrder();
      const session = await startPayment(order.id);
      await collection(Models.Payment).updateOne(
        { _id: session.id as never },
        { $set: { holdExpiresAt: toBusinessIso(new Date(Date.now() - 1000)) } },
      );
      expect((await sepay({ content: note(order.orderCode), transferAmount: session.amount })).body.result).toBe('unmatched');
      expect((await authed('get', `/orders/${order.id}`)).body.status).toBe('expired');
    });
  });

  describe('pickup', () => {
    it('ready -> staff scan -> customer confirms -> picked_up', async () => {
      const order = await placeOrder();
      await pay(order.id);
      await http()
        .post(`/api/dev/orders/${order.id}/staff-scan`)
        .send({})
        .expect(409); // not ready yet
      await http().post(`/api/dev/orders/${order.id}/advance`).expect(200);
      await http().post(`/api/dev/orders/${order.id}/advance`).expect(200);

      // A PAYMENT QR payload (of another order) is never a valid pickup token.
      const other = (
        await authed('post', '/checkout').send(
          cart([{ foodBagId: 'bag_04', quantity: 1 }], { res_03: '18:00' }),
        )
      ).body;
      const payment = (
        await authed('post', `/orders/${other.orders[0].id}/payments`).send({})
      ).body;
      await http()
        .post(`/api/dev/orders/${order.id}/staff-scan`)
        .send({ token: payment.qr.payload })
        .expect(400);
      await http()
        .post(`/api/dev/orders/${order.id}/staff-scan`)
        .send({})
        .expect(200);
      await http()
        .post(`/api/dev/orders/${order.id}/staff-scan`)
        .send({})
        .expect(409); // already used

      const done = (
        await authed('post', `/orders/${order.id}/confirm-received`).expect(200)
      ).body;
      expect(done.status).toBe('picked_up');
      expect(Object.keys(done.statusHistory)).toEqual([
        'placed',
        'paid',
        'preparing',
        'ready',
        'qr_verified',
        'picked_up',
      ]);
      for (const at of [
        ...Object.values(done.statusHistory),
        done.createdAt,
        done.pickupQr.issuedAt,
        done.pickupQr.verifiedAt,
      ]) {
        expect(at).toMatch(VN_TIME);
      }
    });
  });

  describe('orders', () => {
    it('cancel a paid order: refund pending, bags back, QR gone; not once preparing', async () => {
      const order = await placeOrder();
      await pay(order.id);
      const cancelled = (
        await authed('post', `/orders/${order.id}/cancel`)
          .send({ reason: 'Đổi ý' })
          .expect(200)
      ).body;
      expect(cancelled).toMatchObject({
        status: 'cancelled',
        pickupQr: null,
        cancellation: { refund: { status: 'pending', amount: 90000 } },
      });
      expect(await bagLeft('bag_01')).toBe(3);

      await authed('post', '/orders/ord_2409_018/cancel')
        .send({ reason: 'x' })
        .expect(409); // preparing
    });

    it("another account's order is not found", async () => {
      const order = await placeOrder();
      const other = (await registerVerified('0388888888', 'b@b.com'))
        .accessToken;
      await authed('get', `/orders/${order.id}`, other).expect(404);
      expect((await authed('get', '/orders', other)).body).toEqual([]);
      expect((await authed('get', '/orders')).body).toHaveLength(7);
    });
  });
});
