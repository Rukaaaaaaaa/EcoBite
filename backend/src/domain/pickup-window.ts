import {
  PICKUP_SLOT_CAPACITY,
  PICKUP_SLOT_FIRST,
  PICKUP_SLOT_LAST,
  PICKUP_SLOT_STEP_MINUTES,
} from './policy.js';
import { fromMinutes, toMinutes } from './time.js';
import type { DateString, FoodBag, PickupSlot, PickupSlotOption } from './types/index.js';

/** Same rules as the app's `features/checkout/checkout-logic.ts`. */
export interface PickupWindowBounds {
  start: string;
  end: string;
}

/** Times at which every given bag can be collected: the intersection of their windows. `null` if they never overlap. */
export function getPickupWindow(bags: Pick<FoodBag, 'pickupWindow'>[]): PickupWindowBounds | null {
  if (bags.length === 0) return null;
  const start = Math.max(...bags.map((b) => toMinutes(b.pickupWindow.start)));
  const end = Math.min(...bags.map((b) => toMinutes(b.pickupWindow.end)));
  if (start >= end) return null;
  return { start: fromMinutes(start), end: fromMinutes(end) };
}

export const isSlotWithinWindow = (
  slot: Pick<PickupSlot, 'start' | 'end'>,
  window: PickupWindowBounds | null,
): boolean =>
  window !== null && toMinutes(slot.start) >= toMinutes(window.start) && toMinutes(slot.end) <= toMinutes(window.end);

/**
 * A pickup time has passed once the business clock reaches it (at 17:32, 16:30 and
 * 17:30 are gone). Same rule as the app's `isSlotPassed`.
 */
export const isSlotPassed = (slot: Pick<PickupSlot, 'start'>, nowMinutes: number): boolean =>
  toMinutes(slot.start) <= nowMinutes;

/** Every pickup time of a day (`start === end === label`, "18:30"), before capacity is applied. */
export const buildDaySlots = (date: DateString, used: Map<string, number> = new Map()): PickupSlotOption[] => {
  const slots: PickupSlotOption[] = [];
  for (let m = toMinutes(PICKUP_SLOT_FIRST); m <= toMinutes(PICKUP_SLOT_LAST); m += PICKUP_SLOT_STEP_MINUTES) {
    const time = fromMinutes(m);
    slots.push({
      id: `slot_${time.replace(':', '')}`,
      label: time,
      date,
      start: time,
      end: time,
      left: Math.max(0, PICKUP_SLOT_CAPACITY - (used.get(time) ?? 0)),
    });
  }
  return slots;
};
