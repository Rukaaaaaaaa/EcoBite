import type { Cart } from '@/types';

import { EMPTY_CART } from './cart-logic';
import { cartReducer, type CartAction } from './cart-reducer';

/**
 * Session cart store (module singleton, same model as the auth store). Read
 * through `useCart`; write through `cart-actions`. The store itself holds no
 * persistence: `features/account/account-sync` saves the cart for the signed-in
 * account and loads it back at login / app launch (D-32).
 */
let cart: Cart = EMPTY_CART;
const listeners = new Set<() => void>();

export const getCart = (): Cart => cart;

export function dispatchCart(action: CartAction): Cart {
  const next = cartReducer(cart, action);
  if (next !== cart) {
    cart = next;
    listeners.forEach((l) => l());
  }
  return cart;
}

export function subscribeCart(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Test / dev helper: empties the cart. */
export function resetCartStore(): void {
  cart = EMPTY_CART;
  listeners.forEach((l) => l());
}
