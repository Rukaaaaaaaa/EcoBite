import { BUSINESS_TIME_ZONE } from './policy.js';
import type { DateString, TimeOfDay } from './types/index.js';

const parts = (at: Date): Record<string, string> =>
  Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: BUSINESS_TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );

/** Business-local calendar date (Vietnam), `YYYY-MM-DD`. */
export const toBusinessDate = (at: Date): DateString => {
  const p = parts(at);
  return `${p.year}-${p.month}-${p.day}`;
};

/** Business-local `YYMM` of a moment, used in order codes (`EB-YYMM-NNN`). */
export const toBusinessYearMonth = (at: Date): string => {
  const p = parts(at);
  return `${p.year.slice(-2)}${p.month}`;
};

export const toMinutes = (time: TimeOfDay): number => {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + (m || 0);
};

export const fromMinutes = (minutes: number): TimeOfDay =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/** Minutes since midnight in business time (17:32 -> 1052). */
export const toBusinessMinutes = (at: Date): number => {
  const p = parts(at);
  return Number(p.hour) * 60 + Number(p.minute);
};

export const addMinutes = (at: Date, minutes: number): Date => new Date(at.getTime() + minutes * 60_000);

/** Vietnam is UTC+7 all year (no daylight saving). */
const BUSINESS_UTC_OFFSET_MS = 7 * 60 * 60_000;

/**
 * Timestamp as stored and returned by the API: Vietnam local time with its
 * offset, always `YYYY-MM-DDTHH:mm:ss.SSS+07:00`. One fixed format and offset,
 * so these strings sort and compare (`$lt`, `<`) in time order.
 */
export const toBusinessIso = (at: Date = new Date()): string =>
  new Date(at.getTime() + BUSINESS_UTC_OFFSET_MS).toISOString().replace('Z', '+07:00');
