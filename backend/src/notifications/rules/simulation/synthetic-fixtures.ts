/**
 * SYNTHETIC DATA ONLY. Every id and label here is invented for the simulation:
 * none of it is, or was copied from, real users, bags, restaurants, tokens or
 * notification history. Fixed values only: no randomness, no current clock.
 */
import type {
  BagAlertPreferences,
  BagAvailableBag,
  BagAvailableRestaurant,
  DeviceTokenInfo,
  PriorNotification,
} from '../bag-available.types.js';

/** Explicit zone for every reference time below (UTC+7, no DST). */
export const SIMULATION_TIME_ZONE = 'Asia/Ho_Chi_Minh';

export interface SimulationRun {
  label: string;
  /** Fixed reference time handed to the engine as `now`. */
  now: Date;
}

/** Two fixed reference times, same synthetic day: an afternoon and a quiet-hours night. */
export const SIMULATION_RUNS: readonly SimulationRun[] = [
  { label: 'afternoon 15:00', now: new Date('2026-10-10T15:00:00+07:00') },
  { label: 'night 22:00 (quiet hours)', now: new Date('2026-10-10T22:00:00+07:00') },
];

export interface SyntheticUser {
  /** Synthetic label used in reports instead of any id. */
  label: string;
  selectedAreaId: string | null;
  preferences: BagAlertPreferences | null;
  tokens: DeviceTokenInfo[];
  history: PriorNotification[];
}

export interface SyntheticBag {
  label: string;
  bag: BagAvailableBag;
}

const at = (time: string, date = '2026-10-10') => new Date(`${date}T${time}:00+07:00`);
const freshToken = (): DeviceTokenInfo => ({ status: 'active', lastSeenAt: at('09:00', '2026-10-09') });
const OPTED_IN: BagAlertPreferences = { bagAlerts: true };

/** Synthetic areas. `syn_area_c` has no restaurant and no user: the empty-area case. */
export const SYNTHETIC_AREAS = ['syn_area_a', 'syn_area_b', 'syn_area_c'] as const;

export const SYNTHETIC_RESTAURANTS: readonly BagAvailableRestaurant[] = [
  { id: 'syn_res_1', areaId: 'syn_area_a' },
  { id: 'syn_res_2', areaId: 'syn_area_a' },
  { id: 'syn_res_3', areaId: 'syn_area_b' },
  { id: 'syn_res_4', areaId: null }, // restaurant without an area
];

const bag = (id: string, restaurantId: string, left: number, end = '23:30'): BagAvailableBag => ({
  id,
  restaurantId,
  left,
  pickupWindow: { end },
});

export const SYNTHETIC_BAGS: readonly SyntheticBag[] = [
  { label: 'bag available, area A (res 1)', bag: bag('syn_bag_1', 'syn_res_1', 5) },
  { label: 'bag available, area A (res 2)', bag: bag('syn_bag_2', 'syn_res_2', 2) },
  { label: 'bag available, area B (res 3)', bag: bag('syn_bag_3', 'syn_res_3', 4) },
  { label: 'sold-out bag (res 1)', bag: bag('syn_bag_sold_out', 'syn_res_1', 0) },
  { label: 'bag whose window ended 14:00 (res 2)', bag: bag('syn_bag_closed', 'syn_res_2', 3, '14:00') },
  { label: 'bag of a restaurant with no area (res 4)', bag: bag('syn_bag_no_area', 'syn_res_4', 3) },
];

/** `sent` earlier today (local) about a restaurant/bag the candidate bags do not share, unless stated. */
const sent = (time: string, restaurantId: string, bagId: string): PriorNotification => ({
  kind: 'bag_available',
  outcome: 'sent',
  decidedAt: at(time),
  restaurantId,
  bagId,
});

export const SYNTHETIC_USERS: readonly SyntheticUser[] = [
  { label: 'user eligible, area A', selectedAreaId: 'syn_area_a', preferences: OPTED_IN, tokens: [freshToken()], history: [] },
  { label: 'user opted out', selectedAreaId: 'syn_area_a', preferences: { bagAlerts: false }, tokens: [freshToken()], history: [] },
  { label: 'user without a preference record', selectedAreaId: 'syn_area_a', preferences: null, tokens: [freshToken()], history: [] },
  { label: 'user without an area', selectedAreaId: null, preferences: OPTED_IN, tokens: [freshToken()], history: [] },
  { label: 'user eligible, area B', selectedAreaId: 'syn_area_b', preferences: OPTED_IN, tokens: [freshToken()], history: [] },
  { label: 'user with no device token', selectedAreaId: 'syn_area_a', preferences: OPTED_IN, tokens: [], history: [] },
  {
    label: 'user with only an invalid token',
    selectedAreaId: 'syn_area_a',
    preferences: OPTED_IN,
    tokens: [{ status: 'invalid', lastSeenAt: at('09:00', '2026-10-09') }],
    history: [],
  },
  {
    label: 'user with a stale token (90 days)',
    selectedAreaId: 'syn_area_a',
    preferences: OPTED_IN,
    tokens: [{ status: 'active', lastSeenAt: at('09:00', '2026-07-12') }],
    history: [],
  },
  {
    label: 'user already notified about bag 1 today',
    selectedAreaId: 'syn_area_a',
    preferences: OPTED_IN,
    tokens: [freshToken()],
    history: [sent('09:00', 'syn_res_1', 'syn_bag_1')],
  },
  {
    label: 'user at the daily cap (2 sent today)',
    selectedAreaId: 'syn_area_a',
    preferences: OPTED_IN,
    tokens: [freshToken()],
    history: [sent('07:30', 'syn_res_3', 'syn_bag_x'), sent('10:00', 'syn_res_3', 'syn_bag_y')],
  },
  {
    label: 'user in cooldown (1 sent 14:00)',
    selectedAreaId: 'syn_area_a',
    preferences: OPTED_IN,
    tokens: [freshToken()],
    history: [sent('14:00', 'syn_res_3', 'syn_bag_x')],
  },
  {
    label: 'user with malformed data (invalid token timestamp)',
    selectedAreaId: 'syn_area_a',
    preferences: OPTED_IN,
    tokens: [{ status: 'active', lastSeenAt: new Date('not-a-date') }],
    history: [],
  },
];
