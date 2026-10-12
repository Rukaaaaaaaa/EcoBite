/**
 * The current moment, read through one seam so the time-of-day rules (pickup
 * times that have already passed) can be checked against a fixed clock in
 * `npm run verify`. Production code never replaces it.
 */
let provider: () => Date = () => new Date();

export const getNow = (): Date => provider();

/** Verify script only: pin "now", or pass nothing to go back to the real clock. */
export const setClock = (next?: () => Date): void => {
  provider = next ?? (() => new Date());
};

/** Vietnam is UTC+7 all year (no daylight saving). */
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

/** Minutes since midnight in Vietnam time (17:32 -> 1052), independent of the device timezone. */
export const getBusinessMinutes = (at: Date = getNow()): number => {
  const local = new Date(at.getTime() + VN_OFFSET_MS);
  return local.getUTCHours() * 60 + local.getUTCMinutes();
};
