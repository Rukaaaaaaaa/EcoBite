import { decideBagAvailable } from '../bag-available.rules.js';
import type { BagAvailableConfig, BagAvailableDecision, BagAvailableInput, DecisionStatus } from '../bag-available.types.js';
import {
  SIMULATION_RUNS,
  SIMULATION_TIME_ZONE,
  SYNTHETIC_BAGS,
  SYNTHETIC_RESTAURANTS,
  SYNTHETIC_USERS,
  type SimulationRun,
  type SyntheticBag,
  type SyntheticUser,
} from './synthetic-fixtures.js';

export const SIMULATION_DISCLAIMER =
  'SYNTHETIC SIMULATION. All users, bags, tokens and history are invented. A SEND decision means "the rules would allow a send": ' +
  'nothing was sent, delivered, opened or purchased, and no engagement is implied.';

export interface SimulationExample {
  user: string;
  bag: string;
  status: DecisionStatus;
  reasonCode: string;
  reasons: string[];
  explanation: string;
}

export interface SimulationSummary {
  label: string;
  /** ISO, UTC. */
  referenceTime: string;
  totals: { candidates: number } & Record<DecisionStatus, number>;
  /** Primary reason code → count, keys sorted alphabetically. */
  byReason: Record<string, number>;
  /** One example per distinct primary reason code, in fixture order. Synthetic labels only. */
  examples: SimulationExample[];
}

export interface SimulationReport {
  synthetic: true;
  disclaimer: string;
  timeZone: string;
  runs: SimulationSummary[];
  /** All runs added together. */
  combined: Pick<SimulationSummary, 'totals' | 'byReason'>;
}

interface Fixtures {
  users: readonly SyntheticUser[];
  bags: readonly SyntheticBag[];
}

const emptyTotals = (): SimulationSummary['totals'] => ({ candidates: 0, SEND: 0, SUPPRESS: 0, INVALID_INPUT: 0 });

const sortKeys = (counts: Record<string, number>): Record<string, number> =>
  Object.fromEntries(Object.entries(counts).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

/** Builds the engine input for one user/bag pair. Defensive copies keep fixtures untouched. */
const buildInput = (now: Date, user: SyntheticUser, { bag }: SyntheticBag): BagAvailableInput => ({
  now,
  user: { selectedAreaId: user.selectedAreaId },
  bag: { ...bag, pickupWindow: { ...bag.pickupWindow } },
  restaurant: SYNTHETIC_RESTAURANTS.find((r) => r.id === bag.restaurantId) ?? null,
  preferences: user.preferences,
  tokens: user.tokens.map((t) => ({ ...t })),
  history: user.history.map((h) => ({ ...h })),
});

const tally = (decisions: { decision: BagAvailableDecision; user: string; bag: string }[], run: SimulationRun) => {
  const totals = emptyTotals();
  const byReason: Record<string, number> = {};
  const examples: SimulationExample[] = [];
  const seen = new Set<string>();
  for (const { decision, user, bag } of decisions) {
    totals.candidates += 1;
    totals[decision.status] += 1;
    byReason[decision.reasonCode] = (byReason[decision.reasonCode] ?? 0) + 1;
    if (!seen.has(decision.reasonCode)) {
      seen.add(decision.reasonCode);
      examples.push({
        user,
        bag,
        status: decision.status,
        reasonCode: decision.reasonCode,
        reasons: [...decision.reasons],
        explanation: decision.explanation,
      });
    }
  }
  return { label: run.label, referenceTime: run.now.toISOString(), totals, byReason: sortKeys(byReason), examples };
};

/**
 * Runs every synthetic user against every synthetic bag, for each fixed
 * reference time, through the existing `decideBagAvailable`. Each pair is
 * decided independently from its fixture history (decisions do not accumulate
 * into later pairs). Pure and deterministic.
 */
export const runBagAvailableSimulation = (
  config: Partial<BagAvailableConfig> = {},
  fixtures: Fixtures = { users: SYNTHETIC_USERS, bags: SYNTHETIC_BAGS },
  runs: readonly SimulationRun[] = SIMULATION_RUNS,
): SimulationReport => {
  const summaries = runs.map((run) =>
    tally(
      fixtures.users.flatMap((user) =>
        fixtures.bags.map((syntheticBag) => ({
          decision: decideBagAvailable(buildInput(run.now, user, syntheticBag), config),
          user: user.label,
          bag: syntheticBag.label,
        })),
      ),
      run,
    ),
  );

  const totals = emptyTotals();
  const byReason: Record<string, number> = {};
  for (const s of summaries) {
    for (const key of Object.keys(totals) as (keyof typeof totals)[]) totals[key] += s.totals[key];
    for (const [code, n] of Object.entries(s.byReason)) byReason[code] = (byReason[code] ?? 0) + n;
  }

  return {
    synthetic: true,
    disclaimer: SIMULATION_DISCLAIMER,
    timeZone: SIMULATION_TIME_ZONE,
    runs: summaries,
    combined: { totals, byReason: sortKeys(byReason) },
  };
};
