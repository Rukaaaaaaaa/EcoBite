import type { BagAvailableConfig } from './bag-available.types.js';
import { isValidTimeZone, parseTimeOfDay } from './local-time.js';

/**
 * PROVISIONAL defaults, copied from AI_NOTIFICATION_SPEC §C.3. Not approved by
 * the team (decisions D-N3 …): every value is a configurable proposal.
 */
export const DEFAULT_BAG_AVAILABLE_CONFIG: BagAvailableConfig = {
  timeZone: 'Asia/Ho_Chi_Minh',
  dailyCapPerUser: 2,
  cooldownMinutes: 120,
  perRestaurantCooldownMinutes: 360,
  quietHours: { start: '21:00', end: '07:00' },
  tokenStaleAfterDays: 60,
  bagAlertsDefault: false,
};

export const BAG_AVAILABLE_RULE_VERSION = 'bag-available-rules-0.1';

const isNonNegativeNumber = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v) && v >= 0;

/** Defaults overlaid with the given values. Unknown keys are ignored; `undefined` keeps the default. */
export const resolveBagAvailableConfig = (override: Partial<BagAvailableConfig> = {}): BagAvailableConfig => {
  const merged: Record<string, unknown> = { ...DEFAULT_BAG_AVAILABLE_CONFIG };
  for (const key of Object.keys(DEFAULT_BAG_AVAILABLE_CONFIG) as (keyof BagAvailableConfig)[]) {
    if (override[key] !== undefined) merged[key] = override[key];
  }
  return merged as unknown as BagAvailableConfig;
};

/** Names of the invalid settings (empty = valid). */
export const validateBagAvailableConfig = (config: BagAvailableConfig): string[] => {
  const invalid: string[] = [];
  if (!isValidTimeZone(config.timeZone)) invalid.push('timeZone');
  if (!Number.isInteger(config.dailyCapPerUser) || config.dailyCapPerUser < 0) invalid.push('dailyCapPerUser');
  if (!isNonNegativeNumber(config.cooldownMinutes)) invalid.push('cooldownMinutes');
  if (!isNonNegativeNumber(config.perRestaurantCooldownMinutes)) invalid.push('perRestaurantCooldownMinutes');
  if (!(typeof config.tokenStaleAfterDays === 'number' && Number.isFinite(config.tokenStaleAfterDays) && config.tokenStaleAfterDays > 0))
    invalid.push('tokenStaleAfterDays');
  if (typeof config.bagAlertsDefault !== 'boolean') invalid.push('bagAlertsDefault');
  if (config.quietHours !== null) {
    const q = config.quietHours as { start?: unknown; end?: unknown } | undefined;
    const start = parseTimeOfDay(q?.start);
    const end = parseTimeOfDay(q?.end);
    // start === end is ambiguous (empty or whole day): use `null` to disable instead.
    if (start === null || end === null || start === end) invalid.push('quietHours');
  }
  return invalid;
};
