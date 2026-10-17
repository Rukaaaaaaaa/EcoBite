# Simulation — new bag available (Phase B2)

A harness that runs the existing `decideBagAvailable` over **synthetic** data to show how the current rules behave.
It reuses the engine as-is (no rule is re-implemented) and has no database, network, provider, endpoint or UI.

> **Everything here is synthetic.** Users, bags, tokens and history are invented (`syn_…` ids, readable labels).
> A `SEND` result only means "the rules would allow a send". Nothing is sent, delivered, opened or purchased,
> and the numbers say nothing about real user engagement.

## Files

| File | Role |
| --- | --- |
| `synthetic-fixtures.ts` | fixed users, token states, areas, restaurants, bags, preferences, history; fixed reference times; time zone |
| `simulate.ts` | `runBagAvailableSimulation(config?, fixtures?, runs?)` → `SimulationReport` |
| `run-simulation.ts` | prints the report as JSON |
| `simulation.spec.ts` | tests: counts, invariants, determinism, clock independence, config pass-through |

## Run

```bash
cd backend
npx nest build && node dist/notifications/rules/simulation/run-simulation.js   # prints the report (same pattern as `npm run seed`)
npm test -- src/notifications                                                  # simulation + rule-engine tests
```

`dist/` is git-ignored. No dependency or `package.json` change was needed.

## What is simulated

- **Reference times (fixed, zone `Asia/Ho_Chi_Minh`):** `2026-10-10 15:00` (afternoon) and `22:00` (quiet hours).
- **Candidates:** every synthetic user × every synthetic bag, per reference time (12 users × 6 bags × 2 times = 144).
- **Users:** eligible (area A / B), opted out, no preference record, no area, no token, invalid token, stale token (90 days),
  already notified about the bag today, at the daily cap, in cooldown, and one with malformed data (invalid timestamp).
- **Bags:** two available in area A, one in area B, sold out, window already ended, restaurant without an area.
- Each pair is decided independently from its fixture history; earlier simulated decisions do not feed later ones
  (no cap/cooldown accumulation across candidates).

## Report

`synthetic: true`, `disclaimer`, `timeZone`, `runs[]` (`label`, `referenceTime`, `totals` {candidates, SEND, SUPPRESS, INVALID_INPUT},
`byReason` by primary reason code, `examples`), and `combined` (`totals`, `byReason`).
`examples` holds one decision per distinct primary reason, using synthetic labels only (no ids, tokens, timestamps).

## Result with the provisional defaults (also asserted in the tests)

| Run | Candidates | SEND | SUPPRESS | INVALID_INPUT |
| --- | --- | --- | --- | --- |
| afternoon 15:00 | 72 | 4 | 62 | 6 |
| night 22:00 | 72 | 0 | 66 | 6 |
| combined | 144 | 4 | 128 | 12 |

Observations: at night every would-be send becomes `quiet_hours` (8), and quiet hours is evaluated before the cap and cooldown,
so those two reasons disappear at night. Area mismatch is the largest user-level reason because the cross product pairs every user with every bag.
The defaults are the unapproved proposals from the spec; change them via the first argument of `runBagAvailableSimulation`.

## Limitations

Synthetic scale and mix are chosen to exercise rules, not to mirror real distributions. No pickup reminders, recommendations,
persistence, sending or metrics. The expected counts in the tests were calculated by hand from the fixtures, so changing a fixture or a default requires updating them.
