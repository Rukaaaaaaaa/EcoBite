import type { INestApplication } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import type { Model } from 'mongoose';
import request from 'supertest';
import type { App } from 'supertest/types.js';

import { AiModels } from '../src/ai-data/ai-data.constants.js';
import type { ImpressionDoc, NotificationDoc, PreferenceDoc, UserEventDoc } from '../src/ai-data/ai-data.schemas.js';
import { ImpressionsService } from '../src/ai-data/impressions.service.js';
import { NotificationPlannerService } from '../src/ai-data/notification-planner.service.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { EmailCodeSender } from '../src/auth/email-code-sender.js';
import { Models as DbModels } from '../src/database/schemas.js';
import { toBusinessDate } from '../src/domain/index.js';

/**
 * The shared AI data through the whole backend (HTTP + JWT + the demo seed in an in-memory MongoDB): authenticated, idempotent event
 * tracking; impressions of the assistant; orders linked to what was shown; taste by rules; the notification plan; the funnel.
 * Nothing here contacts Atlas, the AI service or a push provider.
 */
describe('AI data (e2e)', () => {
  let app: INestApplication<App>;
  let token: string;
  let userId: string;
  let otherToken: string;
  let otherId: string;
  const outbox: { email: string; code: string }[] = [];

  const http = () => request(app.getHttpServer());
  const authed = (method: 'get' | 'post' | 'patch', url: string, as = token) => http()[method](`/api${url}`).set('Authorization', `Bearer ${as}`);
  const model = <T>(name: string) => app.get<Model<T>>(getModelToken(name));
  const events = () => model<UserEventDoc>(AiModels.UserEvent);
  const impressions = () => model<ImpressionDoc>(AiModels.Impression);
  const notifications = () => model<NotificationDoc>(AiModels.Notification);
  const preferences = () => model<PreferenceDoc>(AiModels.Preference);

  let seq = 0;
  const id = () => `evt_${Date.now().toString(36)}_${(seq++).toString(36).padStart(4, '0')}`;
  const ev = (patch: Record<string, unknown> = {}) => ({ eventId: id(), type: 'BAG_VIEWED', occurredAt: new Date().toISOString(), bagId: 'bag_01', surface: 'home', ...patch });
  const track = (list: unknown[], as = token) => authed('post', '/ai-data/events', as).send({ events: list });

  const slot = (start: string) => ({ label: start, date: toBusinessDate(new Date()), start, end: start });
  const placeAndPay = async (as = token) => {
    const res = await authed('post', '/checkout', as)
      .send({ cart: { items: [{ foodBagId: 'bag_01', quantity: 1, ownBox: false }], pickupSlots: { res_01: slot('18:30') }, promoCode: null } })
      .expect(201);
    const order = res.body.orders[0] as { id: string };
    const session = (await authed('post', `/orders/${order.id}/payments`, as).send({}).expect(201)).body as { id: string };
    await http().post(`/api/dev/payments/${session.id}/resolve`).send({ outcome: 'success' }).expect(200);
    return order.id;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(EmailCodeSender)
      .useValue({ send: async (email: string, code: string) => void outbox.push({ email, code }) })
      .compile();
    app = configureApp(moduleRef.createNestApplication()) as INestApplication<App>;
    await app.init();
    const login = await http().post('/api/auth/login').send({ identifier: 'duong.nguyen@email.com', password: 'EcoBite123' }).expect(200);
    token = login.body.accessToken as string;
    userId = login.body.account.id as string;
    // A second, verified account. Works with both registration flows: the old one returns the session at once, the newer one
    // (`/auth/register` then `/auth/register/verify`) needs the emailed code, which the test sender below keeps.
    const email = 'aidata.other@email.com';
    const created = await http().post('/api/auth/register').send({ phone: '0377770099', email, password: 'Secret123' }).expect(201);
    const other = created.body.accessToken
      ? created
      : await http().post('/api/auth/register/verify').send({ email, code: outbox.filter((m) => m.email === email).at(-1)!.code }).expect(200);
    otherToken = other.body.accessToken as string;
    otherId = other.body.account.id as string;
  });

  afterAll(async () => {
    delete process.env.AI_EVENTS_REQUIRE_CONSENT;
    await app?.close();
  });

  beforeEach(async () => {
    delete process.env.AI_EVENTS_REQUIRE_CONSENT;
    await http().post('/api/dev/seed/reset').expect(204);
    await Promise.all([events().deleteMany({}), impressions().deleteMany({}), notifications().deleteMany({}), preferences().deleteMany({})]);
    // The demo seed has no AI tags; give two bags some, as the real catalog has.
    await model<Record<string, unknown>>(DbModels.FoodBag).collection.updateOne({ _id: 'bag_01' as never }, { $set: { categoryTags: ['RICE', 'LUNCH'] } });
  });

  describe('authentication', () => {
    it('every route needs a token', async () => {
      await http().post('/api/ai-data/events').send({ events: [] }).expect(401);
      await http().get('/api/ai-data/preferences').expect(401);
      await http().patch('/api/ai-data/preferences').send({ bagAlerts: true }).expect(401);
      await http().post('/api/ai-data/preferences/refresh').expect(401);
    });

    it('the user is the token subject: an id in the body is rejected, never trusted', async () => {
      const res = await track([ev({ userId: otherId })]).expect(200);
      expect(res.body).toEqual({ accepted: 0, duplicates: 0, rejected: [{ eventId: expect.any(String), reason: 'unexpected_field' }] });
      expect(await events().countDocuments()).toBe(0);
    });
  });

  describe('events', () => {
    it('stores valid events for the signed-in user with server-side fields', async () => {
      const res = await track([ev(), ev({ type: 'ADDED_TO_CART', props: { quantity: 2 } }), ev({ type: 'RESTAURANT_VIEWED', bagId: undefined, restaurantId: 'res_02' })]).expect(200);
      expect(res.body).toMatchObject({ accepted: 3, duplicates: 0, rejected: [] });
      const rows = await events().find().lean();
      expect(rows).toHaveLength(3);
      for (const row of rows) {
        expect(row.userId).toBe(userId);
        expect(row._id).toBe(`${userId}:${row.eventId}`);
        expect(row.receivedAt).toBeInstanceOf(Date);
        expect(row.purgeAt.getTime()).toBeGreaterThan(Date.now() + 170 * 86_400_000); // retention is set at write time
      }
      expect(rows.find((r) => r.type === 'BAG_VIEWED')).toMatchObject({ bagId: 'bag_01', restaurantId: 'res_01', surface: 'home' }); // restaurant filled from the bag
    });

    it('DEDUPE: the same events sent again (a retry) create nothing; duplicates inside one batch count once', async () => {
      const batch = [ev(), ev()];
      expect((await track(batch).expect(200)).body).toMatchObject({ accepted: 2, duplicates: 0 });
      expect((await track(batch).expect(200)).body).toMatchObject({ accepted: 0, duplicates: 2, rejected: [] });
      expect(await events().countDocuments()).toBe(2);
      const one = ev();
      expect((await track([one, one]).expect(200)).body).toMatchObject({ accepted: 1, duplicates: 1 });
      expect(await events().countDocuments()).toBe(3);
    });

    it('DEDUPE: an event id is scoped to the user, so nobody can block or overwrite another user\'s event', async () => {
      const shared = ev();
      expect((await track([shared]).expect(200)).body.accepted).toBe(1);
      expect((await track([{ ...shared, bagId: 'bag_02' }], otherToken).expect(200)).body.accepted).toBe(1);
      const rows = await events().find({ eventId: shared.eventId }).sort({ userId: 1 }).lean();
      expect(rows).toHaveLength(2);
      expect(rows.find((r) => r.userId === userId)?.bagId).toBe('bag_01'); // the first user's row is untouched
    });

    it('rejects events about things that do not exist, each on its own, and keeps the good ones', async () => {
      const res = await track([ev(), ev({ bagId: 'bag_nope' }), ev({ type: 'RESTAURANT_VIEWED', bagId: undefined, restaurantId: 'res_nope' }), ev({ restaurantId: 'res_02' })]).expect(200);
      expect(res.body.accepted).toBe(1);
      expect(res.body.rejected.map((r: { reason: string }) => r.reason)).toEqual(['unknown_bag', 'unknown_restaurant', 'bag_restaurant_mismatch']);
    });

    it('PRIVACY: raw text and order events are rejected and nothing is stored', async () => {
      const res = await track([ev({ query: 'tôi dị ứng đậu phộng' }), ev({ message: 'xin chào' }), ev({ type: 'ORDER_PAID' }), ev({ props: { text: 'x' } })]).expect(200);
      expect(res.body.accepted).toBe(0);
      expect(res.body.rejected.map((r: { reason: string }) => r.reason)).toEqual(['unexpected_field', 'unexpected_field', 'invalid_type', 'invalid_props']);
      expect(await events().countDocuments()).toBe(0);
    });

    it('limits a batch to 50 events and needs an array', async () => {
      await track(Array.from({ length: 51 }, () => ev())).expect(400);
      await authed('post', '/ai-data/events').send({ events: 'nope' }).expect(400);
      await authed('post', '/ai-data/events').send({}).expect(400);
    });

    it('CONSENT (open decision, off by default): when the switch is on, nothing is stored until the user consents', async () => {
      process.env.AI_EVENTS_REQUIRE_CONSENT = 'true';
      expect((await track([ev()]).expect(200)).body).toMatchObject({ accepted: 0, rejected: [{ reason: 'consent_required' }] });
      await authed('post', '/ai-data/preferences/refresh').expect(403);
      await authed('patch', '/ai-data/preferences').send({ personalizationConsent: true }).expect(200);
      expect((await track([ev()]).expect(200)).body.accepted).toBe(1);
    });
  });

  describe('impressions and the funnel', () => {
    const shown = (at = new Date(), as = userId) =>
      app.get(ImpressionsService).recordShown({ userId: as, surface: 'ai_assistant', requestId: `cnv_test:${Math.floor(at.getTime() / 1000)}`, algoVersion: 'test', now: at, items: [{ bagId: 'bag_01', restaurantId: 'res_01', reasonCodes: ['ai_match'] }] });

    it('recording the same request twice is one impression', async () => {
      const at = new Date();
      expect(await shown(at)).toBe(1);
      expect(await shown(at)).toBe(0);
      expect(await impressions().countDocuments()).toBe(1);
    });

    it('a view and an add-to-cart of a shown bag fill the impression; an explicit ref of someone else\'s impression is refused', async () => {
      await shown();
      const imp = (await impressions().findOne().lean())!;
      expect(imp.clickedAt).toBeNull();
      await track([ev(), ev({ type: 'ADDED_TO_CART', props: { quantity: 1 } })]).expect(200);
      const after = (await impressions().findOne().lean())!;
      expect(after.clickedAt).toBeInstanceOf(Date);
      expect(after.addedToCartAt).toBeInstanceOf(Date);
      expect(after.orderId).toBeNull();

      const foreign = await track([ev({ ref: { impressionId: imp._id } })], otherToken).expect(200);
      expect(foreign.body.rejected).toEqual([{ eventId: expect.any(String), reason: 'unknown_impression' }]);
    });

    it('an impression of ANOTHER bag, or of another user, is not touched by a view', async () => {
      await shown(new Date(), otherId);
      await track([ev()]).expect(200);
      expect((await impressions().findOne().lean())!.clickedAt).toBeNull();
    });

    it('ORDERS: a paid order is linked to the bag impression shown before it, once; an impression older than 24h is not', async () => {
      await shown(new Date(Date.now() - 25 * 3_600_000)); // too old to be credited
      await shown(new Date(Date.now() - 60_000)); // 1 minute before the payment
      const orderId = await placeAndPay();
      await track([ev()]).expect(200); // any event runs the user's attribution
      const rows = await impressions().find().sort({ shownAt: 1 }).lean();
      expect(rows[0].orderId).toBeNull();
      expect(rows[1]).toMatchObject({ orderId, attributionRule: 'last_touch_24h' });
      expect(rows[1].orderedAt).toBeInstanceOf(Date);

      const orderedAt = rows[1].orderedAt!.getTime();
      await track([ev()]).expect(200); // again: nothing changes
      const again = await impressions().find().sort({ shownAt: 1 }).lean();
      expect(again[1].orderedAt!.getTime()).toBe(orderedAt);
      expect(again[0].orderId).toBeNull();
    });

    it('ORDERS: an unpaid order is never credited, and the order itself is not copied anywhere', async () => {
      await shown();
      await authed('post', '/checkout')
        .send({ cart: { items: [{ foodBagId: 'bag_01', quantity: 1, ownBox: false }], pickupSlots: { res_01: slot('18:30') }, promoCode: null } })
        .expect(201);
      await track([ev()]).expect(200);
      expect((await impressions().findOne().lean())!.orderId).toBeNull();
      expect(Object.keys((await impressions().findOne().lean())!)).not.toContain('money');
    });

    it('the dev funnel counts shown -> viewed -> added to cart -> ordered without exposing users', async () => {
      await shown();
      await track([ev(), ev({ type: 'ADDED_TO_CART', props: { quantity: 1 } })]).expect(200);
      await placeAndPay();
      const res = await http().get('/api/dev/ai-data/funnel').expect(200);
      expect(res.body.surfaces.find((s: { surface: string }) => s.surface === 'ai_assistant')).toEqual({ surface: 'ai_assistant', shown: 1, viewed: 1, addedToCart: 1, ordered: 1, users: 1 });
      expect(res.body.surfaces.find((s: { surface: string }) => s.surface === 'personalized_feed').shown).toBe(0);
      expect(JSON.stringify(res.body)).not.toContain(userId);
    });
  });

  describe('preferences and taste', () => {
    it('defaults: marketing alerts are opt-in, reminders on, no consent recorded, no taste', async () => {
      const res = await authed('get', '/ai-data/preferences').expect(200);
      expect(res.body).toMatchObject({ _id: userId, notif: { bagAlerts: false, pickupReminders: true }, consent: { personalization: null, notifications: null }, taste: null });
    });

    it('PATCH changes only the owner\'s own flags', async () => {
      await authed('patch', '/ai-data/preferences').send({ bagAlerts: true, personalizationConsent: true }).expect(200);
      expect((await authed('get', '/ai-data/preferences').expect(200)).body).toMatchObject({ notif: { bagAlerts: true }, consent: { personalization: true } });
      expect((await authed('get', '/ai-data/preferences', otherToken).expect(200)).body.notif.bagAlerts).toBe(false);
      await authed('patch', '/ai-data/preferences').send({ bagAlerts: 'yes' }).expect(400);
    });

    it('refresh derives the taste from events and paid orders, deterministically, and stores nothing sensitive', async () => {
      await track([ev(), ev({ type: 'ADDED_TO_CART', props: { quantity: 1 } })]).expect(200);
      await placeAndPay();
      const first = (await authed('post', '/ai-data/preferences/refresh').expect(200)).body as PreferenceDoc;
      expect(first.taste).toMatchObject({ signalCount: 3, topRestaurantIds: ['res_01'], areaIds: expect.arrayContaining(['area_cau_giay']), algoVersion: 'taste-rules-0.1' });
      expect(Object.keys(first.taste!.categoryScores).sort()).toEqual(['LUNCH', 'RICE']);
      expect(first.taste!.priceBand).toEqual({ min: 41000, max: 50000 });
      const stored = (await preferences().findById(userId).lean())!;
      expect(Object.keys(stored).sort()).toEqual(['_id', 'consent', 'notif', 'taste', 'updatedAt']); // no health / allergy / chat fields
      const second = (await authed('post', '/ai-data/preferences/refresh').expect(200)).body as PreferenceDoc;
      expect(second.taste!.categoryScores).toEqual(first.taste!.categoryScores);
    });

    it('a user with no signals gets no taste (cold start), not an invented one', async () => {
      expect((await authed('post', '/ai-data/preferences/refresh', otherToken).expect(200)).body.taste).toBeNull();
    });
  });

  describe('notification plan (nothing is sent)', () => {
    const NOON = new Date(`${toBusinessDate(new Date())}T12:00:00+07:00`);
    const optIn = async () => {
      await authed('patch', '/me').send({ areaId: 'area_cau_giay' }).expect(200);
      await authed('patch', '/ai-data/preferences').send({ bagAlerts: true }).expect(200);
      await track([ev(), ev({ type: 'ADDED_TO_CART', props: { quantity: 1 } })]).expect(200);
      await authed('post', '/ai-data/preferences/refresh').expect(200);
    };

    it('plans a notification for an opted-in user whose area and taste fit, and is idempotent', async () => {
      await optIn();
      const planner = app.get(NotificationPlannerService);
      const run = await planner.planForBag('bag_01', NOON);
      expect(run).toMatchObject({ considered: 1, planned: 1, suppressed: 0, written: 1 });
      const row = (await notifications().findOne().lean())!;
      expect(row).toMatchObject({ userId, kind: 'bag_available', status: 'planned', reasonCode: 'eligible', tokenAssumed: true, bagId: 'bag_01', restaurantId: 'res_01', providerAcceptedAt: null, openedAt: null });
      expect(row._id).toBe(`bag_available:bag_01:${userId}:${toBusinessDate(NOON)}`);
      expect((await planner.planForBag('bag_01', NOON)).written).toBe(0);
      expect(await notifications().countDocuments()).toBe(1);
    });

    it('does not consider users who did not opt in, and suppresses with a reason when the area, the stock or the taste does not fit', async () => {
      const planner = app.get(NotificationPlannerService);
      expect((await planner.planForBag('bag_01', NOON)).considered).toBe(0);
      await optIn();
      await authed('patch', '/me').send({ areaId: 'area_dong_da' }).expect(200);
      expect((await planner.planForBag('bag_01', NOON)).byReason).toEqual({ area_mismatch: 1 });
      expect((await notifications().findOne().lean())!.status).toBe('suppressed');
      expect((await planner.planForBag('bag_gone', NOON)).byReason).toEqual({ bag_not_found: 1 });
    });

    it('an opted-in user without any taste yet is suppressed ("no_taste_yet"), not spammed', async () => {
      await authed('patch', '/me', otherToken).send({ areaId: 'area_cau_giay' }).expect(200);
      await authed('patch', '/ai-data/preferences', otherToken).send({ bagAlerts: true }).expect(200);
      const run = await app.get(NotificationPlannerService).planForBag('bag_01', NOON);
      expect(run.byReason).toEqual({ no_taste_yet: 1 });
    });

    it('the dev route plans too, and the funnel shows the plan counts', async () => {
      await optIn();
      const plan = await http().post('/api/dev/ai-data/notifications/plan/bag_01').expect(200);
      expect(plan.body.considered).toBe(1);
      const funnel = await http().get('/api/dev/ai-data/funnel').expect(200);
      expect(funnel.body.notifications.planned + funnel.body.notifications.suppressed).toBe(1);
    });

    it('opening a notification records it, but only the owner\'s', async () => {
      await optIn();
      await app.get(NotificationPlannerService).planForBag('bag_01', NOON);
      const nid = (await notifications().findOne().lean())!._id;
      const foreign = await track([ev({ type: 'NOTIFICATION_OPENED', bagId: undefined, ref: { notificationId: nid } })], otherToken).expect(200);
      expect(foreign.body.rejected[0].reason).toBe('unknown_notification');
      expect((await track([ev({ type: 'NOTIFICATION_OPENED', bagId: undefined, ref: { notificationId: nid } })]).expect(200)).body.accepted).toBe(1);
      expect((await notifications().findById(nid).lean())!.openedAt).toBeInstanceOf(Date);
    });
  });
});
