import { toBusinessYearMonth } from './time.js';

/** `EB-YYMM-NNN`, e.g. `EB-2409-017`. Month is Vietnam-local (the app uses device time). */
export const formatOrderCode = (date: Date, sequence: number): string =>
  `EB-${toBusinessYearMonth(date)}-${String(sequence).padStart(3, '0')}`;

/** Bank transfer note is the order code without dashes: `EB-2409-017` -> `EB2409017`. */
export const orderCodeToTransferNote = (orderCode: string): string => orderCode.replace(/-/g, '');
