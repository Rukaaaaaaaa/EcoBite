import type { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { hashSync } from 'bcryptjs';
import type { Model } from 'mongoose';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { Models, type UserDoc } from '../src/database/schemas.js';
import { toBusinessDate } from '../src/domain/index.js';
import { GeocodingService } from '../src/location/location.module.js';

describe('Restaurant dashboard integration', () => {
  let app: INestApplication;
  let customer: string;
  let owner: string;
  let otherOwner: string;
  const previousAccess = process.env.RESTAURANT_ACCESS;
  const api = () => request(app.getHttpServer());
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    process.env.RESTAURANT_ACCESS = JSON.stringify({
      usr_merchant: 'res_01',
      usr_other_merchant: 'res_02',
    });
    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
    vi.setSystemTime(new Date(`${toBusinessDate(new Date())}T10:00:00+07:00`));
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = configureApp(module.createNestApplication());
    await app.init();
    const jwt = app.get(JwtService);
    owner = await jwt.signAsync({ sub: 'usr_merchant' });
    otherOwner = await jwt.signAsync({ sub: 'usr_other_merchant' });
    await app.get<Model<UserDoc>>(getModelToken(Models.User)).create({
      _id: 'usr_merchant',
      phone: '0988888888',
      email: 'owner@example.test',
      fullName: 'Restaurant Owner',
      passwordHash: hashSync('OwnerTest123', 10),
      emailVerified: true,
    });
  });

  beforeEach(async () => {
    vi.spyOn(app.get(GeocodingService), 'search')
      .mockReset()
      .mockResolvedValue([]);
    await api().post('/api/dev/seed/reset').expect(204);
    const login = await api()
      .post('/api/auth/login')
      .send({ identifier: 'duong.nguyen@email.com', password: 'EcoBite123' })
      .expect(200);
    customer = login.body.accessToken;
  });

  afterAll(async () => {
    vi.useRealTimers();
    if (previousAccess === undefined) delete process.env.RESTAURANT_ACCESS;
    else process.env.RESTAURANT_ACCESS = previousAccess;
    await app?.close();
  });

  describe('Customer and restaurant locations', () => {
    it('automatically resolves missing coordinates for merchant-created restaurants, without trusting sample pins', async () => {
      const registered = await api()
        .post('/api/merchant/register')
        .send({
          fullName: 'Located Owner',
          phone: '0977000096',
          password: 'Merchant123',
          restaurantName: 'Real kitchen',
          address: '123 Real Street, Hanoi',
        })
        .expect(201);
      await api()
        .post('/api/merchant/manage/products')
        .set(as(registered.body.accessToken))
        .send({
          kind: 'bag',
          category: '',
          contents: [],
          name: 'Live bag',
          description: '',
          image: '',
          originalPrice: 60000,
          price: 30000,
          quantity: 2,
          perCustomerLimit: null,
          status: 'live',
          windows: [{ start: '17:00', end: '18:00', quantity: 2 }],
          repeatDays: [],
        })
        .expect(201);
      vi.spyOn(app.get(GeocodingService), 'search').mockResolvedValue([
        {
          point: { latitude: 21.03, longitude: 105.83 },
          label: '123 Real Street, Hanoi',
          kind: 'house',
        },
      ]);
      const row = (
        await api()
          .get(`/api/restaurants/${registered.body.restaurant.id}`)
          .expect(200)
      ).body;
      expect(row.location).toEqual({ latitude: 21.03, longitude: 105.83 });
      expect(row.locationVerified).toBe(true);
      expect(row.locationSource).toBe('address_lookup');
      expect(
        (await api().get('/api/restaurants/res_02')).body.locationVerified,
      ).toBe(false);
    });
    it('does not trust seeded coordinates or confirm them through unrelated profile edits', async () => {
      expect(
        (await api().get('/api/restaurants/res_02')).body.locationVerified,
      ).toBe(false);
      await api()
        .post('/api/merchant/manage/profile')
        .set(as(otherOwner))
        .send({ name: 'Edited name only' })
        .expect(201);
      expect(
        (await api().get('/api/restaurants/res_02')).body.locationVerified,
      ).toBe(false);
      await api()
        .post('/api/merchant/manage/profile')
        .set(as(otherOwner))
        .send({ lat: 21.03, lng: 105.83 })
        .expect(201);
      expect(
        (await api().get('/api/restaurants/res_02')).body.locationVerified,
      ).toBe(true);
    });
    it('stores exact locations per account and prefers them over the saved district', async () => {
      const saved = {
        address: '123 Test Street, Hanoi',
        point: { latitude: 21.03, longitude: 105.83 },
        userId: 'usr_other_merchant',
      };
      await api()
        .post('/api/location/saved')
        .set(as(customer))
        .send(saved)
        .expect(201);
      expect(
        (await api().get('/api/location/saved').set(as(customer))).body.point,
      ).toEqual(saved.point);
      expect(
        (await api().get('/api/location/saved').set(as(owner))).body.address,
      ).toBeUndefined();
      const origin = await api()
        .get('/api/location/origin')
        .set(as(customer))
        .expect(200);
      expect(origin.body).toMatchObject({
        source: 'account_address',
        point: saved.point,
      });
      await api()
        .post('/api/location/saved')
        .set(as(customer))
        .send({ ...saved, point: { latitude: 999, longitude: 1 } })
        .expect(400);
      await api().post('/api/location/saved').send(saved).expect(401);
      await api()
        .post('/api/location/saved')
        .set(as(customer))
        .send({ address: '', point: null })
        .expect(201);
      const geocoder = vi
        .spyOn(app.get(GeocodingService), 'search')
        .mockResolvedValue([
          {
            point: { latitude: 21.04, longitude: 105.79 },
            label: 'District centre',
          },
        ]);
      try {
        await api()
          .patch('/api/me')
          .set(as(customer))
          .send({ areaId: 'area_cau_giay' })
          .expect(200);
        const fallback = await api()
          .get('/api/location/origin')
          .set(as(customer))
          .expect(200);
        expect(fallback.body.source).toBe('account_area');
        expect(fallback.body.label).toContain('ước tính');
        expect(geocoder).toHaveBeenCalledOnce();
      } finally {
        geocoder.mockRestore();
      }
    });
    it('projects restaurant coordinates and clears stale coordinates when the address changes', async () => {
      const point = { latitude: 21.03, longitude: 105.83 };
      await api()
        .post('/api/merchant/manage/profile')
        .set(as(owner))
        .send({
          street: '123 New Street',
          lat: point.latitude,
          lng: point.longitude,
        })
        .expect(201);
      expect(
        (await api().get('/api/restaurants/res_01')).body.location,
      ).toEqual(point);
      await api()
        .post('/api/merchant/manage/profile')
        .set(as(owner))
        .send({ lat: 21, lng: null })
        .expect(400);
      await api()
        .post('/api/merchant/manage/profile')
        .set(as(owner))
        .send({ street: '456 Other Street' })
        .expect(201);
      expect(
        (await api().get('/api/restaurants/res_01')).body.location,
      ).toBeUndefined();
    });
  });

  describe('Persistent dashboard management', () => {
    it('publishes a newly registered restaurant with a usable catalog and pickup identity', async () => {
      const registration = await api()
        .post('/api/merchant/register')
        .send({
          fullName: 'New Merchant',
          phone: '0977000099',
          password: 'Merchant123',
          restaurantName: 'New Kitchen',
          address: '123 New Street',
        })
        .expect(201);
      const token = registration.body.accessToken;
      const profile = await api()
        .get('/api/merchant/manage/profile')
        .set(as(token))
        .expect(200);
      expect(profile.body.openingHours).toHaveLength(7);
      await api()
        .post('/api/merchant/manage/products')
        .set(as(token))
        .send({
          kind: 'bag',
          category: '',
          contents: [],
          name: 'New bag',
          description: 'Fresh food',
          image: '',
          originalPrice: 100000,
          price: 50000,
          quantity: 8,
          perCustomerLimit: null,
          status: 'live',
          windows: [{ start: '16:30', end: '21:30', quantity: 8 }],
          repeatDays: [],
        })
        .expect(201);
      const restaurant = (
        await api()
          .get(`/api/restaurants/${registration.body.restaurant.id}`)
          .expect(200)
      ).body;
      expect(restaurant.pickupLocationId).toBeTruthy();
      expect(restaurant.areaId).toBeTruthy();
      expect(restaurant.distanceKm).toBeNull();
      expect(restaurant.walkMinutes).toBeNull();
      expect(restaurant.rating).toBe(0);
      const publicList = await api().get('/api/restaurants').expect(200);
      expect(
        publicList.body.find((r: { id: string }) => r.id === restaurant.id)
          .distanceKm,
      ).toBeNull();
      await api()
        .get(`/api/pickup-locations/${restaurant.pickupLocationId}`)
        .expect(200);
      const products = await api()
        .get(`/api/food-bags?restaurantId=${restaurant.id}`)
        .expect(200);
      expect(products.body).toHaveLength(1);
      const expectedAllergens = {
        peanut: 'maybe',
        seafood: 'maybe',
        gluten: 'maybe',
        dairy: 'maybe',
        egg: 'maybe',
        spicy: 'maybe',
      };
      expect(products.body[0].allergens).toEqual(expectedAllergens);
      const detail = await api()
        .get(`/api/food-bags/${products.body[0].id}`)
        .expect(200);
      expect(detail.body.allergens).toEqual(expectedAllergens);
      const stored = await app
        .get<Model<Record<string, unknown>>>(getModelToken(Models.FoodBag))
        .findById(products.body[0].id)
        .lean();
      expect(stored?.allergens).toEqual(expectedAllergens);
    });
    const product = {
      kind: 'bag',
      category: '',
      contents: ['Private recipe'],
      name: 'Saved product',
      description: 'Fresh food',
      image: '/images/ph-rice.jpg',
      originalPrice: 100000,
      price: 50000,
      quantity: 8,
      perCustomerLimit: null,
      status: 'draft',
      windows: [{ start: '16:30', end: '21:30', quantity: 8 }],
      repeatDays: [],
    };
    it('persists profile and bank details, rejects malformed data and unauthorized access', async () => {
      await api()
        .post('/api/merchant/manage/profile')
        .set(as(owner))
        .send({
          name: 'Saved restaurant',
          street: '123 Main Street',
          phone: '0988888888',
        })
        .expect(201);
      await api()
        .post('/api/merchant/manage/bank')
        .set(as(owner))
        .send({
          bankName: 'VCB',
          accountNumber: '123456789',
          accountHolder: 'NGUYEN VAN A',
        })
        .expect(201);
      const saved = await api()
        .get('/api/merchant/manage/profile')
        .set(as(owner))
        .expect(200);
      expect(saved.body.name).toBe('Saved restaurant');
      expect(saved.body.bank.accountNumber).toBe('123456789');
      expect(
        (await api().get('/api/merchant/manage/profile').set(as(otherOwner)))
          .body.name,
      ).not.toBe('Saved restaurant');
      await api()
        .post('/api/merchant/manage/profile')
        .set(as(customer))
        .send({ name: 'Hijacked' })
        .expect(403);
      await api()
        .post('/api/merchant/manage/bank')
        .set(as(owner))
        .send({ bankName: 'X', accountNumber: '$bad', accountHolder: 'A' })
        .expect(400);
    });
    it('creates, publishes and pauses real catalog products without leaking internal metadata', async () => {
      const created = await api()
        .post('/api/merchant/manage/products')
        .set(as(owner))
        .send(product)
        .expect(201);
      const id = created.body.id;
      expect(
        (
          await api().get('/api/merchant/manage/products').set(as(owner))
        ).body.some((b: { id: string }) => b.id === id),
      ).toBe(true);
      await api()
        .post(`/api/merchant/manage/products/${id}`)
        .set(as(otherOwner))
        .send(product)
        .expect(404);
      await api()
        .post(`/api/merchant/manage/products/${id}/status`)
        .set(as(owner))
        .send({ status: 'live' })
        .expect(201);
      const publicRows = (
        await api().get('/api/merchant/products').set(as(owner))
      ).body;
      expect(
        publicRows.find((b: { id: string }) => b.id === id),
      ).not.toHaveProperty('dashboard');
      await api()
        .post(`/api/merchant/manage/products/${id}/status`)
        .set(as(owner))
        .send({ status: 'paused' })
        .expect(201);
      expect(
        (await api().get('/api/merchant/products').set(as(owner))).body.some(
          (b: { id: string }) => b.id === id,
        ),
      ).toBe(false);
      await api()
        .post('/api/merchant/manage/products')
        .set(as(owner))
        .send({ ...product, price: -1 })
        .expect(400);
    });
    it('preserves reserved stock when editing product metadata and offered quantity', async () => {
      const created = await api()
        .post('/api/merchant/manage/products')
        .set(as(owner))
        .send(product)
        .expect(201);
      const id = created.body.id;
      const bags = app.get<Model<Record<string, unknown>>>(
        getModelToken(Models.FoodBag),
      );
      await bags.updateOne({ _id: id }, { $inc: { left: -3 } });
      const edited = await api()
        .post(`/api/merchant/manage/products/${id}`)
        .set(as(owner))
        .send({ ...product, name: 'Edited' })
        .expect(201);
      expect(edited.body.left).toBe(5);
      const restocked = await api()
        .post(`/api/merchant/manage/products/${id}`)
        .set(as(owner))
        .send({
          ...product,
          quantity: 10,
          windows: [{ start: '16:30', end: '21:30', quantity: 10 }],
        })
        .expect(201);
      expect(restocked.body.left).toBe(7);
      await api()
        .post(`/api/merchant/manage/products/${id}`)
        .set(as(owner))
        .send({
          ...product,
          quantity: 2,
          windows: [{ start: '16:30', end: '21:30', quantity: 2 }],
        })
        .expect(409);
    });
    it('saves notification preferences per account', async () => {
      const prefs = {
        newOrder: false,
        cancelled: true,
        expiring: false,
        weekly: true,
      };
      await api()
        .post('/api/merchant/manage/preferences')
        .set(as(owner))
        .send(prefs)
        .expect(201);
      expect(
        (await api().get('/api/merchant/manage/preferences').set(as(owner)))
          .body,
      ).toEqual(prefs);
      expect(
        (
          await api()
            .get('/api/merchant/manage/preferences')
            .set(as(otherOwner))
        ).body.newOrder,
      ).toBe(true);
    });
    it('never includes cash in wallet balance or accepts withdrawals from an empty wallet', async () => {
      const wallet = await api()
        .get('/api/merchant/manage/wallet')
        .set(as(owner))
        .expect(200);
      expect(wallet.body.available).toBe(0);
      await api()
        .post('/api/merchant/manage/withdrawals')
        .set(as(owner))
        .send({ amount: 10000 })
        .expect(400);
      await api()
        .get('/api/merchant/manage/wallet')
        .set(as(customer))
        .expect(403);
    });
    it('changes stored passwords only after verifying the current password', async () => {
      await api()
        .post('/api/merchant/manage/password')
        .set(as(owner))
        .send({ current: 'Wrong123', next: 'NewPassword123' })
        .expect(401);
      await api()
        .post('/api/merchant/manage/password')
        .set(as(owner))
        .send({ current: 'OwnerTest123', next: 'NewPassword123' })
        .expect(201);
      await api()
        .post('/api/merchant/login')
        .send({ identifier: '0988888888', password: 'NewPassword123' })
        .expect(201);
      await api()
        .post('/api/merchant/manage/password')
        .set(as(owner))
        .send({ current: 'NewPassword123', next: 'OwnerTest123' })
        .expect(201);
    });
    it('checks scheduled capacity and per-customer limits at checkout, and restores capacity on cancellation', async () => {
      const created = await api()
        .post('/api/merchant/manage/products')
        .set(as(owner))
        .send({ ...product, status: 'live', perCustomerLimit: 1 })
        .expect(201);
      const orderInput = {
        paymentMethod: 'bank_qr',
        cart: {
          items: [{ foodBagId: created.body.id, quantity: 1, ownBox: false }],
          pickupSlots: {
            res_01: {
              date: toBusinessDate(new Date()),
              start: '17:00',
              end: '17:30',
            },
          },
        },
      };
      const first = await api()
        .post('/api/checkout')
        .set(as(customer))
        .send(orderInput)
        .expect(201);
      await api()
        .post('/api/checkout')
        .set(as(customer))
        .send(orderInput)
        .expect(409);
      const badTime = structuredClone(orderInput);
      badTime.cart.pickupSlots.res_01.start = '15:00';
      badTime.cart.pickupSlots.res_01.end = '15:30';
      await api()
        .post('/api/checkout')
        .set(as(customer))
        .send(badTime)
        .expect(400);
      await api()
        .post(`/api/orders/${first.body.orders[0].id}/cancel`)
        .set(as(customer))
        .send({ reason: 'Changed plans' })
        .expect(200);
      await api()
        .post('/api/checkout')
        .set(as(customer))
        .send(orderInput)
        .expect(201);
    });
    it('prevents concurrent withdrawal requests from spending the same balance twice', async () => {
      const order = await checkout();
      const orders = app.get<Model<Record<string, unknown>>>(
        getModelToken(Models.Order),
      );
      await orders.updateOne(
        { _id: order.id },
        {
          $set: {
            status: 'picked_up',
            paymentStatus: 'success',
            'statusHistory.picked_up': new Date().toISOString(),
          },
        },
      );
      await api()
        .post('/api/merchant/manage/bank')
        .set(as(owner))
        .send({
          bankName: 'VCB',
          accountNumber: '123456789',
          accountHolder: 'NGUYEN VAN A',
        })
        .expect(201);
      const available = (
        await api().get('/api/merchant/manage/wallet').set(as(owner))
      ).body.available;
      expect(available).toBeGreaterThan(0);
      const one = await api()
        .post('/api/merchant/manage/withdrawals')
        .set(as(owner))
        .send({ amount: available })
        .expect(201);
      const two = await api()
        .post('/api/merchant/manage/withdrawals')
        .set(as(owner))
        .send({ amount: available })
        .expect(201);
      await api()
        .post(`/api/merchant/manage/withdrawals/${one.body.code}/confirm`)
        .set(as(owner))
        .send({ password: 'Wrong123' })
        .expect(401);
      await api()
        .get(`/api/merchant/manage/withdrawals/${one.body.code}`)
        .set(as(otherOwner))
        .expect(404);
      const responses = await Promise.all(
        [one, two].map((r) =>
          api()
            .post(`/api/merchant/manage/withdrawals/${r.body.code}/confirm`)
            .set(as(owner))
            .send({ password: 'OwnerTest123' }),
        ),
      );
      expect(responses.filter((r) => r.status === 201)).toHaveLength(1);
      expect(
        responses.filter((r) => [400, 409].includes(r.status)),
      ).toHaveLength(1);
      expect(
        (await api().get('/api/merchant/manage/wallet').set(as(owner))).body
          .available,
      ).toBe(0);
      const done = responses.find((r) => r.status === 201)!;
      await api()
        .post(`/api/merchant/manage/withdrawals/${done.body.code}/confirm`)
        .set(as(owner))
        .send({ password: 'OwnerTest123' })
        .expect(201);
      expect(
        (
          await api()
            .get('/api/merchant/manage/wallet/transactions')
            .set(as(owner))
        ).body.filter((r: { kind: string }) => r.kind === 'out'),
      ).toHaveLength(1);
    });
  });

  async function checkout(method = 'bank_qr') {
    const result = await api()
      .post('/api/checkout')
      .set(as(customer))
      .send({
        paymentMethod: method,
        cart: {
          items: [
            { foodBagId: 'bag_01', quantity: 1, ownBox: true },
            { foodBagId: 'bag_02', quantity: 1, ownBox: false },
          ],
          pickupSlots: {
            res_01: {
              date: toBusinessDate(new Date()),
              label: '18:30',
              start: '18:30',
              end: '18:30',
            },
          },
        },
      })
      .expect(201);
    return result.body.orders[0];
  }

  it('authenticates an assigned owner; denies ordinary customer accounts and anonymous requests', async () => {
    await api().get('/api/merchant/orders').expect(401);
    await api().get('/api/merchant/orders').set(as(customer)).expect(403);
    await api()
      .post('/api/merchant/login')
      .send({ identifier: '0912345678', password: 'EcoBite123' })
      .expect(403);
    const result = await api()
      .post('/api/merchant/login')
      .send({ identifier: '0988888888', password: 'OwnerTest123' })
      .expect(201);
    expect(result.body.restaurant.id).toBe('res_01');
    expect(result.body.accessToken).toBeTypeOf('string');
    expect(result.body.account.id).toBe('usr_merchant');
    await api()
      .post('/api/merchant/login')
      .send({ identifier: '0988888888', password: 'wrong' })
      .expect(401);
  });

  it('shares multi-item orders and status changes between customer and restaurant; requires the real pickup secret', async () => {
    const order = await checkout();
    const url = `/api/merchant/orders/${order.id}`;
    const list = await api()
      .get('/api/merchant/orders')
      .set(as(owner))
      .expect(200);
    const read = list.body.find((o: { id: string }) => o.id === order.id);
    expect(read.items).toHaveLength(2);
    expect(read.money).toEqual(order.money);
    expect(read.status).toBe('placed');
    expect(read).not.toHaveProperty('pickupQr');
    expect(read).not.toHaveProperty('userId');
    expect(read.phoneMasked).not.toBe('0912345678');

    await api().get(url).set(as(otherOwner)).expect(404);
    await api()
      .post(`${url}/advance`)
      .set(as(otherOwner))
      .send({ expectedStatus: 'paid' })
      .expect(404);
    await api()
      .post(`${url}/advance`)
      .set(as(owner))
      .send({ expectedStatus: 'paid' })
      .expect(409);
    await api().post(`/api/dev/orders/${order.id}/mark-paid`).expect(200);
    await api()
      .post(`${url}/advance`)
      .set(as(owner))
      .send({ expectedStatus: 'paid' })
      .expect(201);
    expect(
      (await api().get(`/api/orders/${order.id}`).set(as(customer)).expect(200))
        .body.status,
    ).toBe('preparing');
    await api()
      .post(`${url}/advance`)
      .set(as(owner))
      .send({ expectedStatus: 'paid' })
      .expect(409);
    await api()
      .post(`${url}/advance`)
      .set(as(owner))
      .send({ expectedStatus: 'preparing' })
      .expect(201);

    const qr = (
      await api()
        .get(`/api/orders/${order.id}/pickup-qr`)
        .set(as(customer))
        .expect(200)
    ).body;
    await api()
      .post('/api/merchant/pickup/lookup')
      .set(as(owner))
      .send({ token: order.orderCode })
      .expect(400);
    await api()
      .post('/api/merchant/pickup/lookup')
      .set(as(otherOwner))
      .send({ token: qr.token })
      .expect(400);
    await api()
      .post(`${url}/verify-pickup`)
      .set(as(otherOwner))
      .send({ token: qr.token })
      .expect(404);
    await api()
      .post(`${url}/verify-pickup`)
      .set(as(owner))
      .send({ token: 'wrong' })
      .expect(400);
    await api()
      .post('/api/merchant/pickup/lookup')
      .set(as(owner))
      .send({ token: qr.token })
      .expect(201);
    const verified = await api()
      .post(`${url}/verify-pickup`)
      .set(as(owner))
      .send({ token: qr.token })
      .expect(201);
    expect(verified.body.status).toBe('qr_verified');
    expect(verified.body).not.toHaveProperty('pickupQr');
    await api()
      .post(`${url}/verify-pickup`)
      .set(as(owner))
      .send({ token: qr.token })
      .expect(409);
    expect(
      (await api().get(`/api/orders/${order.id}`).set(as(customer))).body
        .status,
    ).toBe('qr_verified');
    await api()
      .post(`/api/orders/${order.id}/confirm-received`)
      .set(as(customer))
      .expect(200);
    expect((await api().get(url).set(as(owner))).body.status).toBe('picked_up');
  });

  it('keeps cash pending until customer confirms receipt', async () => {
    const order = await checkout('cash');
    const url = `/api/merchant/orders/${order.id}`;
    const read = await api().get(url).set(as(owner)).expect(200);
    expect(read.body.paymentMethod).toBe('cash');
    expect(read.body.paymentStatus).toBe('pending');
    await api()
      .post(`${url}/advance`)
      .set(as(owner))
      .send({ expectedStatus: 'paid' })
      .expect(201);
    await api()
      .post(`${url}/advance`)
      .set(as(owner))
      .send({ expectedStatus: 'preparing' })
      .expect(201);
    await api()
      .post(`${url}/verify-pickup`)
      .set(as(owner))
      .send({ token: order.pickupQr.token })
      .expect(201);
    await api()
      .post(`/api/orders/${order.id}/confirm-received`)
      .set(as(customer))
      .expect(200);
    expect((await api().get(url).set(as(owner))).body.paymentStatus).toBe(
      'success',
    );
  });

  it('exposes customer cancellations to the restaurant', async () => {
    const cancelled = await checkout('cash');
    await api()
      .post(`/api/orders/${cancelled.id}/cancel`)
      .set(as(customer))
      .send({ reason: 'Changed plans' })
      .expect(200);
    expect(
      (await api().get(`/api/merchant/orders/${cancelled.id}`).set(as(owner)))
        .body.status,
    ).toBe('cancelled');
  });

  it('validates action bodies and isolates products and lists by restaurant', async () => {
    const order = await checkout('cash');
    await api()
      .post(`/api/merchant/orders/${order.id}/advance`)
      .set(as(owner))
      .send({ expectedStatus: 'ready' })
      .expect(400);
    await api()
      .post(`/api/merchant/orders/${order.id}/verify-pickup`)
      .set(as(owner))
      .send({})
      .expect(400);
    const list = await api()
      .get('/api/merchant/orders?restaurantId=res_01')
      .set(as(otherOwner))
      .expect(200);
    expect(
      list.body.every(
        (o: { restaurantId: string }) => o.restaurantId === 'res_02',
      ),
    ).toBe(true);
    const products = await api()
      .get('/api/merchant/products')
      .set(as(otherOwner))
      .expect(200);
    expect(products.body.length).toBeGreaterThan(0);
    expect(
      products.body.every(
        (p: { restaurantId: string }) => p.restaurantId === 'res_02',
      ),
    ).toBe(true);
  });

  describe('self-service restaurant registration', () => {
    const signup = (phone = '0977000001') => ({
      fullName: 'Nguyễn Chủ Quán',
      phone,
      password: 'Restaurant123',
      restaurantName: 'Bếp Mới',
      address: '12 Cầu Giấy, Hà Nội',
    });

    it('creates an isolated restaurant account, signs in, and allows login again without an environment assignment', async () => {
      const users = app.get<Model<UserDoc>>(getModelToken(Models.User));
      const before = await users.countDocuments();
      const result = await api()
        .post('/api/merchant/register')
        .send({
          ...signup(),
          restaurantId: 'res_01',
          role: 'admin',
          userId: 'usr_merchant',
        })
        .expect(201);
      expect(result.body.account.name).toBe('Nguyễn Chủ Quán');
      expect(result.body.account.id).toMatch(/^merchant_/);
      expect(result.body.account.phone).toBe('0977000001');
      expect(result.body.restaurant.id).not.toBe('res_01');
      expect(result.body.restaurant.published).toBe(false);
      expect(result.body.restaurant.name).toBe('Bếp Mới');
      expect(result.body.restaurant.address).toBe('12 Cầu Giấy, Hà Nội');
      expect(result.body).not.toHaveProperty('passwordHash');
      expect(JSON.stringify(result.body)).not.toContain('Restaurant123');
      expect(await users.countDocuments()).toBe(before);
      const token = result.body.accessToken;
      const session = await api()
        .get('/api/merchant/session')
        .set(as(token))
        .expect(200);
      expect(session.body.restaurant.id).toBe(result.body.restaurant.id);
      expect(
        (
          await api()
            .get('/api/merchant/orders?restaurantId=res_01')
            .set(as(token))
            .expect(200)
        ).body,
      ).toEqual([]);
      expect(
        (await api().get('/api/merchant/products').set(as(token)).expect(200))
          .body,
      ).toEqual([]);
      const otherOrder = await checkout('cash');
      await api()
        .get(`/api/merchant/orders/${otherOrder.id}`)
        .set(as(token))
        .expect(404);
      await api()
        .post(`/api/merchant/orders/${otherOrder.id}/advance`)
        .set(as(token))
        .send({ expectedStatus: 'paid' })
        .expect(404);
      const login = await api()
        .post('/api/merchant/login')
        .send({ identifier: '+84 977 000 001', password: 'Restaurant123' })
        .expect(201);
      expect(login.body.account.id).toBe(result.body.account.id);
      expect(login.body.restaurant.id).toBe(result.body.restaurant.id);
      await api()
        .post('/api/merchant/login')
        .send({ identifier: '0977000001', password: 'Wrong123' })
        .expect(401);
      const stored = await app
        .get<Model<Record<string, unknown>>>(getModelToken('MerchantAccount'))
        .findById(result.body.account.id)
        .lean();
      expect(stored?.passwordHash).toMatch(/^\$2/);
      expect(stored).not.toHaveProperty('password');
    });

    it('rejects duplicate phones atomically, including concurrent registration', async () => {
      const responses = await Promise.all([
        api().post('/api/merchant/register').send(signup('0977000002')),
        api().post('/api/merchant/register').send(signup('+84 977 000 002')),
      ]);
      expect(responses.map((r) => r.status).sort((a, b) => a - b)).toEqual([
        201, 409,
      ]);
      expect(responses.find((r) => r.status === 409)?.body.code).toBe(
        'phone_taken',
      );
      const accounts = app.get<Model<Record<string, unknown>>>(
        getModelToken('MerchantAccount'),
      );
      expect(await accounts.countDocuments({ phone: '0977000002' })).toBe(1);
      await api()
        .post('/api/merchant/register')
        .send(signup('0912345678'))
        .expect(409);
    });

    it('validates names, address, phone, password, and required fields before creating accounts', async () => {
      const accounts = app.get<Model<Record<string, unknown>>>(
        getModelToken('MerchantAccount'),
      );
      const before = await accounts.countDocuments();
      for (const patch of [
        { fullName: '  ' },
        { restaurantName: '  ' },
        { address: '     ' },
        { phone: '12345' },
        { password: 'abcdefgh' },
        { password: 'a'.repeat(129) },
      ]) {
        await api()
          .post('/api/merchant/register')
          .send({ ...signup('0977000003'), ...patch })
          .expect(400);
      }
      await api()
        .post('/api/merchant/register')
        .send({ phone: '0977000003' })
        .expect(400);
      expect(await accounts.countDocuments()).toBe(before);
    });
  });
});
