import {
  BAG_AVAILABLE_RULE_VERSION,
  resolveBagAvailableConfig,
  validateBagAvailableConfig,
} from './bag-available.config.js';
import type {
  BagAvailableConfig,
  BagAvailableDecision,
  BagAvailableInput,
  DecisionMetadata,
  DecisionReason,
  PriorNotification,
  SuppressionReason,
} from './bag-available.types.js';
import { formatMinutes, isValidDate, isWithinWindow, parseTimeOfDay, toLocalParts } from './local-time.js';

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

const EXPLANATIONS: Record<DecisionReason, string> = {
  eligible: 'All rules passed: the user may be notified about the new bag.',
  bag_not_found: 'The bag does not exist.',
  bag_sold_out: 'The bag has no remaining stock.',
  bag_window_over: "Today's pickup window of the bag has ended.",
  restaurant_no_area: 'The restaurant is missing or has no area, so recipients cannot be matched.',
  duplicate: 'A notification about this bag was already decided for this user today.',
  user_no_area: 'The user has not selected an area.',
  area_mismatch: "The user's selected area differs from the restaurant's area.",
  opted_out: 'The user does not accept bag alerts.',
  no_active_token: 'The user has no active, recently seen device token.',
  quiet_hours: 'The reference time is inside quiet hours.',
  daily_cap_reached: "The user already received the day's maximum of marketing notifications.",
  cooldown_active: 'A recent notification (any, or about the same restaurant) is still within its cooldown.',
  invalid_config: 'The rule configuration is invalid; nothing is sent.',
  invalid_reference_time: 'The reference time is missing or invalid; nothing is sent.',
  invalid_input: 'Required input is missing or invalid; nothing is sent.',
};

const isNonEmptyString = (v: unknown): v is string => typeof v === 'string' && v !== '';
const isStringOrNull = (v: unknown): boolean => v === null || isNonEmptyString(v);

/** Names of missing/invalid input fields (values are never reported). `now` and the config are checked before. */
const findInvalidFields = (input: BagAvailableInput): string[] => {
  const bad: string[] = [];
  const { user, bag, restaurant, preferences, tokens, history, now } = input;

  if (typeof user !== 'object' || user === null || !isStringOrNull(user.selectedAreaId)) bad.push('user.selectedAreaId');

  if (bag !== null) {
    if (typeof bag !== 'object' || bag === undefined) bad.push('bag');
    else {
      if (!isNonEmptyString(bag.id)) bad.push('bag.id');
      if (!isNonEmptyString(bag.restaurantId)) bad.push('bag.restaurantId');
      if (!Number.isInteger(bag.left) || bag.left < 0) bad.push('bag.left');
      if (parseTimeOfDay(bag.pickupWindow?.end) === null) bad.push('bag.pickupWindow.end');
    }
  }
  if (restaurant !== null) {
    if (typeof restaurant !== 'object' || restaurant === undefined) bad.push('restaurant');
    else {
      if (!isNonEmptyString(restaurant.id)) bad.push('restaurant.id');
      if (!isStringOrNull(restaurant.areaId)) bad.push('restaurant.areaId');
      if (bag && isNonEmptyString(bag.restaurantId) && isNonEmptyString(restaurant.id) && bag.restaurantId !== restaurant.id)
        bad.push('restaurant.id');
    }
  }
  if (preferences !== null && (typeof preferences !== 'object' || typeof preferences?.bagAlerts !== 'boolean'))
    bad.push('preferences.bagAlerts');

  if (!Array.isArray(tokens)) bad.push('tokens');
  else if (tokens.some((t) => !['active', 'invalid', 'revoked'].includes(t?.status) || !isValidDate(t?.lastSeenAt)))
    bad.push('tokens');

  if (!Array.isArray(history)) bad.push('history');
  else if (
    history.some(
      (h) =>
        !['bag_available', 'recommendation', 'pickup_reminder'].includes(h?.kind) ||
        !['sent', 'suppressed'].includes(h?.outcome) ||
        !isValidDate(h?.decidedAt) ||
        h.decidedAt.getTime() > now.getTime(),
    )
  )
    bad.push('history');

  return [...new Set(bad)];
};

type Ctx = {
  input: BagAvailableInput;
  config: BagAvailableConfig;
  localDate: string;
  localMinutes: number;
};

/** Pickup reminders are transactional (spec D-N4, undecided): they never count as marketing here. */
const isMarketing = (n: PriorNotification): boolean => n.kind !== 'pickup_reminder';

const sentMarketing = (c: Ctx): PriorNotification[] =>
  c.input.history.filter((h) => h.outcome === 'sent' && isMarketing(h));

const isStale = (lastSeenAt: Date, c: Ctx): boolean =>
  c.input.now.getTime() - lastSeenAt.getTime() > c.config.tokenStaleAfterDays * DAY_MS;

const isToday = (at: Date, c: Ctx): boolean => toLocalParts(at, c.config.timeZone).date === c.localDate;

/** Spec §C.4 order. First failing rule = primary reason. Rules lacking the data they need are skipped. */
const RULES: readonly (readonly [SuppressionReason, (c: Ctx) => boolean])[] = [
  ['bag_not_found', ({ input }) => input.bag === null],
  ['bag_sold_out', ({ input }) => input.bag !== null && input.bag.left < 1],
  [
    'bag_window_over',
    (c) => c.input.bag !== null && c.localMinutes >= (parseTimeOfDay(c.input.bag.pickupWindow.end) as number),
  ],
  ['restaurant_no_area', ({ input }) => input.restaurant === null || input.restaurant.areaId === null],
  [
    'duplicate',
    (c) =>
      c.input.bag !== null &&
      c.input.history.some((h) => h.kind === 'bag_available' && h.bagId === c.input.bag?.id && isToday(h.decidedAt, c)),
  ],
  ['user_no_area', ({ input }) => input.user.selectedAreaId === null],
  [
    'area_mismatch',
    ({ input }) =>
      input.user.selectedAreaId !== null &&
      input.restaurant !== null &&
      input.restaurant.areaId !== null &&
      input.user.selectedAreaId !== input.restaurant.areaId,
  ],
  ['opted_out', ({ input, config }) => !(input.preferences?.bagAlerts ?? config.bagAlertsDefault)],
  [
    'no_active_token',
    (c) => !c.input.tokens.some((t) => t.status === 'active' && !isStale(t.lastSeenAt, c)),
  ],
  [
    'quiet_hours',
    ({ config, localMinutes }) =>
      config.quietHours !== null &&
      isWithinWindow(
        localMinutes,
        parseTimeOfDay(config.quietHours.start) as number,
        parseTimeOfDay(config.quietHours.end) as number,
      ),
  ],
  ['daily_cap_reached', (c) => sentMarketing(c).filter((h) => isToday(h.decidedAt, c)).length >= c.config.dailyCapPerUser],
  [
    'cooldown_active',
    (c) => {
      const now = c.input.now.getTime();
      const recent = (minutes: number, list: PriorNotification[]) =>
        list.some((h) => now - h.decidedAt.getTime() < minutes * MINUTE_MS);
      const sent = sentMarketing(c);
      return (
        recent(c.config.cooldownMinutes, sent) ||
        recent(
          c.config.perRestaurantCooldownMinutes,
          sent.filter((h) => h.restaurantId !== undefined && h.restaurantId === c.input.restaurant?.id),
        )
      );
    },
  ],
];

const decision = (
  base: Pick<BagAvailableDecision, 'status' | 'reasonCode' | 'reasons' | 'evaluatedAt' | 'metadata'>,
): BagAvailableDecision => ({
  ...base,
  explanation: EXPLANATIONS[base.reasonCode],
  notificationType: 'bag_available',
  ruleVersion: BAG_AVAILABLE_RULE_VERSION,
});

const invalid = (
  reasonCode: 'invalid_config' | 'invalid_reference_time' | 'invalid_input',
  evaluatedAt: string | null,
  invalidFields: string[],
): BagAvailableDecision =>
  decision({ status: 'INVALID_INPUT', reasonCode, reasons: [], evaluatedAt, metadata: { invalidFields } });

/**
 * Should this user get a "new bag available" notification?
 *
 * Pure and deterministic: same input, config and `input.now` give the same
 * decision. Never throws for bad data: it returns `INVALID_INPUT` (fail-closed).
 * Validation order: config, reference time, other fields.
 */
export const decideBagAvailable = (
  input: BagAvailableInput,
  configOverride: Partial<BagAvailableConfig> = {},
): BagAvailableDecision => {
  const config = resolveBagAvailableConfig(configOverride);
  const invalidConfig = validateBagAvailableConfig(config);
  if (invalidConfig.length > 0) return invalid('invalid_config', null, invalidConfig);

  if (!isValidDate(input?.now)) return invalid('invalid_reference_time', null, ['now']);
  const evaluatedAt = input.now.toISOString();

  const invalidFields = findInvalidFields(input);
  if (invalidFields.length > 0) return invalid('invalid_input', evaluatedAt, invalidFields);

  const local = toLocalParts(input.now, config.timeZone);
  const ctx: Ctx = { input, config, localDate: local.date, localMinutes: local.minutes };

  const metadata: DecisionMetadata = {
    businessDate: local.date,
    localTime: formatMinutes(local.minutes),
    ...(input.bag ? { bagId: input.bag.id } : {}),
    ...(input.restaurant ? { restaurantId: input.restaurant.id } : {}),
    sentToday: sentMarketing(ctx).filter((h) => isToday(h.decidedAt, ctx)).length,
  };

  const failing = RULES.filter(([, fails]) => fails(ctx)).map(([code]) => code);
  if (failing.length === 0) return decision({ status: 'SEND', reasonCode: 'eligible', reasons: [], evaluatedAt, metadata });
  return decision({ status: 'SUPPRESS', reasonCode: failing[0], reasons: failing, evaluatedAt, metadata });
};
