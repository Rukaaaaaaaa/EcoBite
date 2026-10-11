import { useEffect, useSyncExternalStore } from 'react';

/** How long "Đã thêm vào giỏ hàng" stays on Food Bag Detail. */
export const CART_NOTICE_MS = 2500;

export const CART_ADDED_NOTICE = 'Đã thêm vào giỏ hàng';

/**
 * The short confirmation shown after the Add-to-Cart sheet closes. The sheet and
 * Food Bag Detail are two routes, so the message goes through this session store
 * (module singleton, no persistence) instead of route params.
 */
let notice: string | null = null;
const listeners = new Set<() => void>();

const setNotice = (next: string | null): void => {
  if (next === notice) return;
  notice = next;
  listeners.forEach((listener) => listener());
};

export const getCartNotice = (): string | null => notice;
export const announceAddedToCart = (): void => setNotice(CART_ADDED_NOTICE);
export const clearCartNotice = (): void => setNotice(null);

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** The notice to show, or `null`. It clears itself after `CART_NOTICE_MS` and when the screen is left. */
export function useCartNotice(): string | null {
  const current = useSyncExternalStore(subscribe, getCartNotice, getCartNotice);
  useEffect(() => {
    if (!current) return undefined;
    const timer = setTimeout(clearCartNotice, CART_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [current]);
  useEffect(() => clearCartNotice, []);
  return current;
}
