import { runBagAvailableSimulation, SIMULATION_DISCLAIMER } from './simulate.js';
import {
  SIMULATION_RUNS,
  SIMULATION_TIME_ZONE,
  SYNTHETIC_BAGS,
  SYNTHETIC_USERS,
  type SyntheticUser,
} from './synthetic-fixtures.js';

const sum = (counts: Record<string, number>) => Object.values(counts).reduce((a, b) => a + b, 0);

describe('bag-available simulation (synthetic data)', () => {
  const report = runBagAvailableSimulation();
  const [afternoon, night] = report.runs;

  it('is labelled synthetic and says nothing was sent', () => {
    expect(report.synthetic).toBe(true);
    expect(report.disclaimer).toBe(SIMULATION_DISCLAIMER);
    expect(report.disclaimer).toMatch(/SYNTHETIC/);
    expect(report.disclaimer).toMatch(/nothing was sent/);
    expect(report.timeZone).toBe(SIMULATION_TIME_ZONE);
  });

  it('runs every user against every bag for each fixed reference time', () => {
    const perRun = SYNTHETIC_USERS.length * SYNTHETIC_BAGS.length;
    expect(perRun).toBe(72);
    expect(report.runs).toHaveLength(SIMULATION_RUNS.length);
    for (const run of report.runs) expect(run.totals.candidates).toBe(perRun);
    expect(report.combined.totals.candidates).toBe(perRun * SIMULATION_RUNS.length);
  });

  it('afternoon run matches the hand-calculated counts', () => {
    expect(afternoon.referenceTime).toBe('2026-10-10T08:00:00.000Z');
    expect(afternoon.totals).toEqual({ candidates: 72, SEND: 4, SUPPRESS: 62, INVALID_INPUT: 6 });
    expect(afternoon.byReason).toEqual({
      area_mismatch: 11,
      bag_sold_out: 11,
      bag_window_over: 11,
      cooldown_active: 2,
      daily_cap_reached: 2,
      duplicate: 1,
      eligible: 4,
      invalid_input: 6,
      no_active_token: 6,
      opted_out: 4,
      restaurant_no_area: 11,
      user_no_area: 3,
    });
  });

  it('night run: quiet hours replace the sends and come before cap and cooldown', () => {
    expect(night.referenceTime).toBe('2026-10-10T15:00:00.000Z');
    expect(night.totals).toEqual({ candidates: 72, SEND: 0, SUPPRESS: 66, INVALID_INPUT: 6 });
    expect(night.byReason).toEqual({
      area_mismatch: 11,
      bag_sold_out: 11,
      bag_window_over: 11,
      duplicate: 1,
      invalid_input: 6,
      no_active_token: 6,
      opted_out: 4,
      quiet_hours: 8,
      restaurant_no_area: 11,
      user_no_area: 3,
    });
  });

  it('combined totals are the sum of the runs', () => {
    expect(report.combined.totals).toEqual({ candidates: 144, SEND: 4, SUPPRESS: 128, INVALID_INPUT: 12 });
    expect(report.combined.byReason).toMatchObject({ area_mismatch: 22, eligible: 4, quiet_hours: 8, invalid_input: 12 });
  });

  it('summary invariants hold for every run', () => {
    for (const run of [...report.runs, report.combined]) {
      expect(run.totals.SEND + run.totals.SUPPRESS + run.totals.INVALID_INPUT).toBe(run.totals.candidates);
      expect(sum(run.byReason)).toBe(run.totals.candidates);
    }
    expect(Object.keys(afternoon.byReason)).toEqual(Object.keys(afternoon.byReason).sort());
  });

  it('covers every scenario required by the brief', () => {
    const codes = Object.keys(report.combined.byReason);
    for (const code of [
      'eligible', // eligible users
      'opted_out', // opt-outs and missing preferences
      'area_mismatch',
      'bag_sold_out', // unavailable bags
      'bag_window_over',
      'duplicate',
      'daily_cap_reached',
      'cooldown_active',
      'quiet_hours',
      'no_active_token',
      'invalid_input',
    ])
      expect(codes).toContain(code);
  });

  it('examples: one per primary reason, sanitized, synthetic labels only', () => {
    expect(afternoon.examples.map((e) => e.reasonCode).sort()).toEqual(Object.keys(afternoon.byReason).sort());
    expect(afternoon.examples.length).toBeLessThanOrEqual(15);
    const json = JSON.stringify(report);
    expect(json).not.toMatch(/syn_/); // no fixture ids, tokens or area ids leak into the report
    expect(json).not.toContain('lastSeenAt');
    const send = afternoon.examples.find((e) => e.status === 'SEND');
    expect(send).toMatchObject({ reasonCode: 'eligible', reasons: [] });
    expect(afternoon.examples.find((e) => e.reasonCode === 'invalid_input')?.status).toBe('INVALID_INPUT');
  });

  it('is deterministic: repeated runs are identical', () => {
    expect(runBagAvailableSimulation()).toEqual(report);
    expect(JSON.stringify(runBagAvailableSimulation())).toBe(JSON.stringify(report));
  });

  it('does not depend on the system clock', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2035-05-05T05:05:05Z'));
      expect(runBagAvailableSimulation()).toEqual(report);
      vi.setSystemTime(new Date('2001-01-01T00:00:00Z'));
      expect(runBagAvailableSimulation()).toEqual(report);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not mutate the fixtures', () => {
    const before = structuredClone(SYNTHETIC_USERS);
    runBagAvailableSimulation();
    expect(SYNTHETIC_USERS).toEqual(before);
  });

  it('passes the engine configuration through: a different cap changes the summary', () => {
    const strict = runBagAvailableSimulation({ dailyCapPerUser: 1 });
    // The user with one prior send (cooldown fixture) and the duplicate user now hit the cap before the cooldown.
    expect(strict.runs[0].byReason.daily_cap_reached).toBeGreaterThan(afternoon.byReason.daily_cap_reached);
    expect(strict.runs[0].totals.SEND).toBeLessThan(afternoon.totals.SEND);
  });

  it('an invalid configuration turns every candidate into INVALID_INPUT', () => {
    const bad = runBagAvailableSimulation({ dailyCapPerUser: -1 });
    expect(bad.combined.totals).toEqual({ candidates: 144, SEND: 0, SUPPRESS: 0, INVALID_INPUT: 144 });
    expect(bad.combined.byReason).toEqual({ invalid_config: 144 });
  });

  it('summary arithmetic on a tiny custom fixture', () => {
    const one: SyntheticUser = {
      label: 'only user',
      selectedAreaId: 'syn_area_a',
      preferences: { bagAlerts: true },
      tokens: [{ status: 'active', lastSeenAt: new Date('2026-10-09T09:00:00+07:00') }],
      history: [],
    };
    const tiny = runBagAvailableSimulation({}, { users: [one], bags: SYNTHETIC_BAGS.slice(0, 4) }, [SIMULATION_RUNS[0]]);
    // bag 1 and bag 2 send, bag 3 is another area, the sold-out bag is unavailable.
    expect(tiny.combined.totals).toEqual({ candidates: 4, SEND: 2, SUPPRESS: 2, INVALID_INPUT: 0 });
    expect(tiny.combined.byReason).toEqual({ area_mismatch: 1, bag_sold_out: 1, eligible: 2 });
  });
});
