import { useSyncExternalStore } from 'react';

import { ALL_CATEGORY_ID } from '@/utils/restaurant-listing';

/**
 * The category Home is filtered by. Session-level (module singleton, no
 * persistence, like the other discovery stores) so the "Danh mục món ăn" screen
 * can choose a category and Home shows it when the customer comes back.
 */
let categoryId: string = ALL_CATEGORY_ID;
const listeners = new Set<() => void>();

export const getHomeCategoryId = (): string => categoryId;

export const setHomeCategoryId = (next: string): void => {
  if (next === categoryId) return;
  categoryId = next;
  listeners.forEach((listener) => listener());
};

/** Back to "Tất cả" (logout, tests). */
export const resetHomeCategory = (): void => setHomeCategoryId(ALL_CATEGORY_ID);

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export function useHomeCategoryId(): string {
  return useSyncExternalStore(subscribe, getHomeCategoryId, getHomeCategoryId);
}
