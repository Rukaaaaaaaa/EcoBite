import {
  type BagAvailableConfig,
  type BagAvailableInput,
  decideBagAvailable,
  DEFAULT_BAG_AVAILABLE_CONFIG,
  type PriorNotification,
} from './index.js';

/** Local (Asia/Ho_Chi_Minh, UTC+7, no DST) time on 2026-10-10 unless a date is given. */
const at = (time: string, date = '2026-10-10') => new Date(`${date}T${time}:00+07:00`);

const input = (over: Partial<BagAvailableInput> = {}): BagAvailableInput => ({
  now: at('15:00'),
  user: { selectedAreaId: 'area_cau_giay' },
  bag: { id: 'bag_01', restaurantId: 'res_01', left: 3, pickupWindow: { end: '21:30' } },
  restaurant: { id: 'res_01', areaId: 'area_cau_giay' },
  preferences: { bagAlerts: true },
  tokens: [{ status: 'active', lastSeenAt: at('09:00', '2026-10-09') }],
  history: [],
  ...over,
});

/** A bag whose window is still open late in the evening, for the quiet-hours tests. */
const lateBag = { id: 'bag_01', restaurantId: 'res_01', left: 3, pickupWindow: { end: '23:59' } };

const prior = (over: Partial<PriorNotification> = {}): PriorNotification => ({
  kind: 'bag_available',
  outcome: 'sent',
  decidedAt: at('08:00'),
  bagId: 'bag_other',
  restaurantId: 'res_other',
  ...over,
});

/** Asserts the status and the primary reason code, returns the decision. */
const expectDecision = (
  result: ReturnType<typeof decideBagAvailable>,
  status: 'SEND' | 'SUPPRESS' | 'INVALID_INPUT',
  reasonCode: string,
) => {
  expect(result.status).toBe(status);
  expect(result.reasonCode).toBe(reasonCode);
  expect(result.notificationType).toBe('bag_available');
  expect(result.explanation.length).toBeGreaterThan(0);
  return result;
};

describe('decideBagAvailable', () => {
  describe('eligible', () => {
    it('T-B-01: eligible user and available bag are sent', () => {
      const r = expectDecision(decideBagAvailable(input()), 'SEND', 'eligible');
      expect(r.reasons).toEqual([]);
      expect(r.evaluatedAt).toBe('2026-10-10T08:00:00.000Z');
      expect(r.metadata).toMatchObject({ businessDate: '2026-10-10', localTime: '15:00', bagId: 'bag_01', sentToday: 0 });
    });

    it('T-B-06: the last bag (left = 1) is still sent', () => {
      expectDecision(
        decideBagAvailable(input({ bag: { id: 'bag_01', restaurantId: 'res_01', left: 1, pickupWindow: { end: '21:30' } } })),
        'SEND',
        'eligible',
      );
    });

    it('a pickup reminder sent today does not count as marketing', () => {
      const history = [prior({ kind: 'pickup_reminder' }), prior({ kind: 'pickup_reminder', decidedAt: at('14:30') })];
      expectDecision(decideBagAvailable(input({ history })), 'SEND', 'eligible');
    });

    it('a suppressed earlier row does not count towards cap or cooldown', () => {
      const history = [prior({ outcome: 'suppressed', decidedAt: at('14:59') }), prior({ outcome: 'suppressed', decidedAt: at('14:58') })];
      expectDecision(decideBagAvailable(input({ history })), 'SEND', 'eligible');
    });
  });

  describe('bag and restaurant', () => {
    it('T-B-19: unknown bag is suppressed', () => {
      expectDecision(decideBagAvailable(input({ bag: null })), 'SUPPRESS', 'bag_not_found');
    });

    it('T-B-05: sold-out bag is suppressed', () => {
      expectDecision(
        decideBagAvailable(input({ bag: { id: 'bag_01', restaurantId: 'res_01', left: 0, pickupWindow: { end: '21:30' } } })),
        'SUPPRESS',
        'bag_sold_out',
      );
    });

    it('T-B-07/08: pickup window end is exclusive', () => {
      const bag = { id: 'bag_01', restaurantId: 'res_01', left: 3, pickupWindow: { end: '16:00' } };
      expectDecision(decideBagAvailable(input({ bag, now: at('16:00') })), 'SUPPRESS', 'bag_window_over');
      expectDecision(decideBagAvailable(input({ bag, now: at('15:59') })), 'SEND', 'eligible');
    });

    it('T-B-04: restaurant without an area is suppressed', () => {
      expectDecision(
        decideBagAvailable(input({ restaurant: { id: 'res_01', areaId: null } })),
        'SUPPRESS',
        'restaurant_no_area',
      );
    });

    it('a missing restaurant is suppressed as restaurant_no_area', () => {
      expectDecision(decideBagAvailable(input({ restaurant: null })), 'SUPPRESS', 'restaurant_no_area');
    });
  });

  describe('area', () => {
    it('T-B-02: area mismatch is suppressed', () => {
      expectDecision(decideBagAvailable(input({ user: { selectedAreaId: 'area_dong_da' } })), 'SUPPRESS', 'area_mismatch');
    });

    it('T-B-03: user without an area is suppressed', () => {
      expectDecision(decideBagAvailable(input({ user: { selectedAreaId: null } })), 'SUPPRESS', 'user_no_area');
    });
  });

  describe('preference and tokens', () => {
    it('notifications disabled are suppressed', () => {
      expectDecision(decideBagAvailable(input({ preferences: { bagAlerts: false } })), 'SUPPRESS', 'opted_out');
    });

    it('T-B-10: no preference document follows the configurable default (opt-in)', () => {
      expectDecision(decideBagAvailable(input({ preferences: null })), 'SUPPRESS', 'opted_out');
      expectDecision(decideBagAvailable(input({ preferences: null }), { bagAlertsDefault: true }), 'SEND', 'eligible');
    });

    it('T-B-11: no token is suppressed', () => {
      expectDecision(decideBagAvailable(input({ tokens: [] })), 'SUPPRESS', 'no_active_token');
    });

    it('T-B-12: invalid or revoked tokens are suppressed', () => {
      const tokens = [
        { status: 'invalid' as const, lastSeenAt: at('09:00') },
        { status: 'revoked' as const, lastSeenAt: at('09:00') },
      ];
      expectDecision(decideBagAvailable(input({ tokens })), 'SUPPRESS', 'no_active_token');
    });

    it('T-B-13: a stale token is not usable; exactly 60 days is still fresh', () => {
      const stale = [{ status: 'active' as const, lastSeenAt: new Date(at('15:00').getTime() - 60 * 86_400_000 - 1) }];
      const fresh = [{ status: 'active' as const, lastSeenAt: new Date(at('15:00').getTime() - 60 * 86_400_000) }];
      expectDecision(decideBagAvailable(input({ tokens: stale })), 'SUPPRESS', 'no_active_token');
      expectDecision(decideBagAvailable(input({ tokens: fresh })), 'SEND', 'eligible');
    });

    it('one valid token is enough among invalid ones', () => {
      const tokens = [
        { status: 'invalid' as const, lastSeenAt: at('09:00') },
        { status: 'active' as const, lastSeenAt: at('09:00') },
      ];
      expectDecision(decideBagAvailable(input({ tokens })), 'SEND', 'eligible');
    });
  });

  describe('duplicates', () => {
    it('same bag already decided today is a duplicate (even when it was suppressed)', () => {
      const history = [prior({ bagId: 'bag_01', outcome: 'suppressed', decidedAt: at('09:00') })];
      expectDecision(decideBagAvailable(input({ history })), 'SUPPRESS', 'duplicate');
    });

    it('T-DUP-04: same bag on an earlier local day is not a duplicate', () => {
      const history = [prior({ bagId: 'bag_01', decidedAt: at('20:00', '2026-10-09') })];
      expectDecision(decideBagAvailable(input({ history })), 'SEND', 'eligible');
    });

    it('a different bag is not a duplicate', () => {
      const history = [prior({ bagId: 'bag_02', restaurantId: 'res_01', decidedAt: at('06:00') })];
      expectDecision(decideBagAvailable(input({ history })), 'SEND', 'eligible');
    });

    it('"today" is the local day: 00:30 +07 is not the previous UTC day', () => {
      const history = [prior({ bagId: 'bag_01', decidedAt: at('00:10') })];
      expectDecision(decideBagAvailable(input({ history, now: at('08:00') })), 'SUPPRESS', 'duplicate');
    });
  });

  describe('daily cap', () => {
    it('T-B-15: reaching the cap is suppressed', () => {
      const history = [prior({ decidedAt: at('08:00') }), prior({ decidedAt: at('11:00'), restaurantId: 'res_x' })];
      const r = expectDecision(decideBagAvailable(input({ history })), 'SUPPRESS', 'daily_cap_reached');
      expect(r.metadata.sentToday).toBe(2);
    });

    it('T-B-16: below the cap is sent', () => {
      expectDecision(decideBagAvailable(input({ history: [prior({ decidedAt: at('08:00') })] })), 'SEND', 'eligible');
    });

    it('yesterday does not count', () => {
      const history = [prior({ decidedAt: at('20:00', '2026-10-09') }), prior({ decidedAt: at('21:00', '2026-10-09') })];
      expectDecision(decideBagAvailable(input({ history })), 'SEND', 'eligible');
    });

    it('T-B-22: the cap is configurable, and 0 blocks every marketing notification', () => {
      expectDecision(decideBagAvailable(input({ history: [prior()] }), { dailyCapPerUser: 1 }), 'SUPPRESS', 'daily_cap_reached');
      expectDecision(decideBagAvailable(input(), { dailyCapPerUser: 0 }), 'SUPPRESS', 'daily_cap_reached');
    });
  });

  describe('cooldown', () => {
    it('T-B-17: 119 minutes after the last one is suppressed, 120 is allowed', () => {
      const last = (minutesAgo: number) => [
        prior({ decidedAt: new Date(at('15:00').getTime() - minutesAgo * 60_000), restaurantId: 'res_other' }),
      ];
      expectDecision(decideBagAvailable(input({ history: last(119) })), 'SUPPRESS', 'cooldown_active');
      expectDecision(decideBagAvailable(input({ history: last(120) })), 'SEND', 'eligible');
    });

    it('T-B-18: same restaurant 359 minutes ago is suppressed, 360 is allowed', () => {
      const dayStart = { now: at('23:00'), config: { quietHours: null, dailyCapPerUser: 5 } as Partial<BagAvailableConfig> };
      const last = (minutesAgo: number) => [
        prior({ decidedAt: new Date(dayStart.now.getTime() - minutesAgo * 60_000), restaurantId: 'res_01', bagId: 'bag_old' }),
      ];
      expectDecision(
        decideBagAvailable(input({ bag: lateBag, now: dayStart.now, history: last(359) }), dayStart.config),
        'SUPPRESS',
        'cooldown_active',
      );
      expectDecision(decideBagAvailable(input({ bag: lateBag, now: dayStart.now, history: last(360) }), dayStart.config),
        'SEND',
        'eligible',
      );
    });
  });

  describe('quiet hours', () => {
    it('T-B-14: boundaries of 21:00-07:00 (start inclusive, end exclusive)', () => {
      expectDecision(decideBagAvailable(input({ now: at('21:00') })), 'SUPPRESS', 'quiet_hours');
      expectDecision(decideBagAvailable(input({ now: at('20:59') })), 'SEND', 'eligible');
      expectDecision(decideBagAvailable(input({ now: at('07:00') })), 'SEND', 'eligible');
      expectDecision(decideBagAvailable(input({ now: at('06:59') })), 'SUPPRESS', 'quiet_hours');
    });

    it('crosses midnight: 23:30 and 02:00 are quiet, noon is not', () => {
      expectDecision(decideBagAvailable(input({ bag: lateBag, now: at('23:30') })), 'SUPPRESS', 'quiet_hours');
      expectDecision(decideBagAvailable(input({ bag: lateBag, now: at('02:00') })), 'SUPPRESS', 'quiet_hours');
      expectDecision(decideBagAvailable(input({ now: at('12:00') })), 'SEND', 'eligible');
    });

    it('a same-day window (13:00-14:00) is handled without wrapping', () => {
      const config = { quietHours: { start: '13:00', end: '14:00' } };
      expectDecision(decideBagAvailable(input({ now: at('13:30') }), config), 'SUPPRESS', 'quiet_hours');
      expectDecision(decideBagAvailable(input({ now: at('14:00') }), config), 'SEND', 'eligible');
      expectDecision(decideBagAvailable(input({ bag: lateBag, now: at('23:00') }), config), 'SEND', 'eligible');
    });

    it('T-B-21: quiet hours use the configured zone, not UTC', () => {
      // 2026-10-09T18:00Z = 01:00 on 10-10 in Hanoi (quiet) but 18:00 in UTC (not quiet).
      const now = new Date('2026-10-09T18:00:00Z');
      const r = expectDecision(decideBagAvailable(input({ now })), 'SUPPRESS', 'quiet_hours');
      expect(r.metadata).toMatchObject({ businessDate: '2026-10-10', localTime: '01:00' });
      expectDecision(decideBagAvailable(input({ now }), { timeZone: 'UTC' }), 'SEND', 'eligible');
    });

    it('quiet hours can be disabled with null', () => {
      expectDecision(decideBagAvailable(input({ bag: lateBag, now: at('23:30') }), { quietHours: null }), 'SEND', 'eligible');
    });
  });

  describe('explainability', () => {
    it('T-B-20: several failures give the first in spec order as primary and all in reasons', () => {
      const r = expectDecision(
        decideBagAvailable(
          input({
            user: { selectedAreaId: 'area_dong_da' },
            bag: { id: 'bag_01', restaurantId: 'res_01', left: 0, pickupWindow: { end: '21:30' } },
            tokens: [],
          }),
        ),
        'SUPPRESS',
        'bag_sold_out',
      );
      expect(r.reasons).toEqual(['bag_sold_out', 'area_mismatch', 'no_active_token']);
    });

    it('the decision carries no tokens, user ids or area ids', () => {
      const json = JSON.stringify(decideBagAvailable(input({ user: { selectedAreaId: 'area_secret_marker' } })));
      expect(json).not.toContain('area_secret_marker');
      expect(json).not.toContain('lastSeenAt');
    });
  });

  describe('invalid input (fail-closed)', () => {
    it('invalid reference time', () => {
      for (const now of [new Date('nope'), undefined, '2026-10-10T08:00:00Z', null] as unknown[]) {
        const r = expectDecision(decideBagAvailable(input({ now: now as Date })), 'INVALID_INPUT', 'invalid_reference_time');
        expect(r.evaluatedAt).toBeNull();
      }
    });

    it('missing required fields', () => {
      const cases: [Partial<BagAvailableInput>, string][] = [
        [{ user: {} as never }, 'user.selectedAreaId'],
        [{ bag: undefined as never }, 'bag'],
        [{ bag: { id: '', restaurantId: 'res_01', left: 3, pickupWindow: { end: '21:30' } } }, 'bag.id'],
        [{ bag: { id: 'bag_01', restaurantId: 'res_01', left: undefined as never, pickupWindow: { end: '21:30' } } }, 'bag.left'],
        [{ bag: { id: 'bag_01', restaurantId: 'res_01', left: -1, pickupWindow: { end: '21:30' } } }, 'bag.left'],
        [{ bag: { id: 'bag_01', restaurantId: 'res_01', left: 1, pickupWindow: undefined as never } }, 'bag.pickupWindow.end'],
        [{ bag: { id: 'bag_01', restaurantId: 'res_01', left: 1, pickupWindow: { end: '25:99' } } }, 'bag.pickupWindow.end'],
        [{ restaurant: { id: 'res_01', areaId: undefined as never } }, 'restaurant.areaId'],
        [{ restaurant: { id: 'res_99', areaId: 'area_cau_giay' } }, 'restaurant.id'],
        [{ preferences: {} as never }, 'preferences.bagAlerts'],
        [{ tokens: undefined as never }, 'tokens'],
        [{ history: undefined as never }, 'history'],
      ];
      for (const [over, field] of cases) {
        const r = expectDecision(decideBagAvailable(input(over)), 'INVALID_INPUT', 'invalid_input');
        expect(r.metadata.invalidFields).toContain(field);
      }
    });

    it('invalid timestamps in tokens and history', () => {
      expectDecision(
        decideBagAvailable(input({ tokens: [{ status: 'active', lastSeenAt: new Date('x') }] })),
        'INVALID_INPUT',
        'invalid_input',
      );
      expectDecision(
        decideBagAvailable(input({ history: [prior({ decidedAt: new Date('x') })] })),
        'INVALID_INPUT',
        'invalid_input',
      );
      // A notification "from the future" means a clock/data problem: do not guess.
      expectDecision(
        decideBagAvailable(input({ history: [prior({ decidedAt: at('15:01') })] })),
        'INVALID_INPUT',
        'invalid_input',
      );
    });

    it('reports field names only, never values', () => {
      const r = decideBagAvailable(input({ bag: { id: 'SECRET_VALUE', restaurantId: 'res_01', left: -5, pickupWindow: { end: '21:30' } } }));
      expect(JSON.stringify(r)).not.toContain('SECRET_VALUE');
    });
  });

  describe('invalid configuration', () => {
    const bad: [Partial<BagAvailableConfig>, string][] = [
      [{ timeZone: 'Mars/Phobos' }, 'timeZone'],
      [{ timeZone: '' }, 'timeZone'],
      [{ dailyCapPerUser: -1 }, 'dailyCapPerUser'],
      [{ dailyCapPerUser: 1.5 }, 'dailyCapPerUser'],
      [{ dailyCapPerUser: Number.NaN }, 'dailyCapPerUser'],
      [{ cooldownMinutes: -5 }, 'cooldownMinutes'],
      [{ cooldownMinutes: Number.POSITIVE_INFINITY }, 'cooldownMinutes'],
      [{ perRestaurantCooldownMinutes: Number.NaN }, 'perRestaurantCooldownMinutes'],
      [{ tokenStaleAfterDays: 0 }, 'tokenStaleAfterDays'],
      [{ quietHours: { start: '25:00', end: '07:00' } }, 'quietHours'],
      [{ quietHours: { start: '21:00', end: '7am' } }, 'quietHours'],
      [{ quietHours: { start: '08:00', end: '08:00' } }, 'quietHours'],
      [{ bagAlertsDefault: 'yes' as never }, 'bagAlertsDefault'],
    ];

    it.each(bad)('rejects %j and sends nothing', (config, field) => {
      const r = expectDecision(decideBagAvailable(input(), config), 'INVALID_INPUT', 'invalid_config');
      expect(r.metadata.invalidFields).toContain(field);
    });

    it('invalid config wins even when the input is otherwise eligible', () => {
      expectDecision(decideBagAvailable(input(), { dailyCapPerUser: -1 }), 'INVALID_INPUT', 'invalid_config');
    });

    it('the defaults are valid and are the documented provisional values', () => {
      expect(DEFAULT_BAG_AVAILABLE_CONFIG).toEqual({
        timeZone: 'Asia/Ho_Chi_Minh',
        dailyCapPerUser: 2,
        cooldownMinutes: 120,
        perRestaurantCooldownMinutes: 360,
        quietHours: { start: '21:00', end: '07:00' },
        tokenStaleAfterDays: 60,
        bagAlertsDefault: false,
      });
      expectDecision(decideBagAvailable(input()), 'SEND', 'eligible');
    });
  });

  describe('determinism and purity', () => {
    it('the same input and reference time give identical decisions', () => {
      const i = input({ history: [prior()] });
      expect(decideBagAvailable(i)).toEqual(decideBagAvailable(i));
      expect(decideBagAvailable(input())).toEqual(decideBagAvailable(input()));
    });

    it('does not read the system clock', () => {
      vi.useFakeTimers();
      try {
        vi.setSystemTime(new Date('2030-01-01T00:00:00Z'));
        const a = decideBagAvailable(input());
        vi.setSystemTime(new Date('1999-01-01T03:00:00Z'));
        expect(decideBagAvailable(input())).toEqual(a);
      } finally {
        vi.useRealTimers();
      }
    });

    it('does not mutate its input', () => {
      const i = input({ history: [prior()] });
      const copy = structuredClone(i);
      decideBagAvailable(i);
      expect(i).toEqual(copy);
    });
  });
});
