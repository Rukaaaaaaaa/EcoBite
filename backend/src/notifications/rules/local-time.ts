/** Local-time helpers for the rule engine. Pure; the zone is a parameter, the clock is never read. */

export interface LocalParts {
  /** `YYYY-MM-DD` */
  date: string;
  /** Minutes since local midnight. */
  minutes: number;
}

export const isValidTimeZone = (timeZone: unknown): timeZone is string => {
  if (typeof timeZone !== 'string' || timeZone === '') return false;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone });
    return true;
  } catch {
    return false;
  }
};

export const isValidDate = (value: unknown): value is Date => value instanceof Date && Number.isFinite(value.getTime());

const TIME_OF_DAY = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** `HH:mm` (00:00–23:59) → minutes since midnight, or `null` when malformed. */
export const parseTimeOfDay = (value: unknown): number | null => {
  if (typeof value !== 'string') return null;
  const match = TIME_OF_DAY.exec(value);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};

export const formatMinutes = (minutes: number): string =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

export const toLocalParts = (at: Date, timeZone: string): LocalParts => {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone,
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
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
};

/** Start inclusive, end exclusive; handles a window that crosses midnight. `start === end` is not a valid window. */
export const isWithinWindow = (minutes: number, start: number, end: number): boolean =>
  start < end ? minutes >= start && minutes < end : minutes >= start || minutes < end;
