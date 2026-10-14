import { useEffect } from 'react';

import { getAuthState, subscribeAuth } from '@/features/auth/auth-store';
import { dispatchCart, getCart, subscribeCart } from '@/features/cart/cart-store';
import { getFavorites, setFavorites, subscribeFavorites } from '@/features/discovery/favorites-store';
import { accountStateService, type SavedCartLine } from '@/services/account-state';
import { api } from '@/services/api';
import type { Cart } from '@/types';

/**
 * Keeps each account's cart and favourites on the server (D-32), like a real app:
 * they are still there after the app is reloaded, after logging out and in again,
 * and on another device.
 *
 *  - signing in (or the remembered login at launch) loads the account's saved state
 *    into the session stores;
 *  - every later change of the cart or the favourites is saved for that account;
 *  - signing out only empties this device: the saved copy stays for the next login.
 *
 * The stores themselves stay plain session stores; nothing is written to the device.
 *
 * Other modules can have their own per-account data kept the same way by passing a
 * channel (`AccountSyncChannel`, D-37): the AI chat history does, without this file
 * knowing anything about AI.
 */

/** A session store whose content is kept per account on the server (D-37). */
export interface AccountSyncChannel {
  /** Name of the stored value (`PUT /api/me/extras/:name`). */
  name: string;
  /** A JSON-able snapshot of the store. */
  read(): unknown;
  /** Loads the account's saved value into the store (the store checks it). */
  write(value: unknown): void;
  /** Empties the store (logout: the next account must not see it). */
  reset(): void;
  subscribe(listener: () => void): () => void;
}

let channels: readonly AccountSyncChannel[] = [];
const savedExtras = new Map<string, string>();
let userId: string | null = null;
/** While the saved state is being loaded the stores change, but that is not the customer's edit. */
let restoring = false;
let queue: Promise<void> = Promise.resolve();
let savedCart = '[]';
let savedFavorites = '[]';

export const toSavedCart = (cart: Cart): SavedCartLine[] =>
  cart.items.map((i) => ({ foodBagId: i.foodBagId, quantity: i.quantity, ownBox: i.ownBox }));

const favoriteKeys = (): string[] => [...getFavorites()].sort();

/** One save after another, so an older request never lands after a newer one. A failed save is retried by the next change. */
const enqueue = (task: () => Promise<void>): void => {
  queue = queue.then(task).catch(() => undefined);
};

const saveCartIfChanged = (): void => {
  const owner = userId;
  if (!owner || restoring) return;
  const lines = toSavedCart(getCart());
  const next = JSON.stringify(lines);
  if (next === savedCart) return;
  savedCart = next;
  enqueue(async () => {
    try {
      await accountStateService.saveCart(owner, lines);
    } catch {
      if (savedCart === next) savedCart = ''; // not saved: the next change sends the cart again
    }
  });
};

const saveFavoritesIfChanged = (): void => {
  const owner = userId;
  if (!owner || restoring) return;
  const keys = favoriteKeys();
  const next = JSON.stringify(keys);
  if (next === savedFavorites) return;
  savedFavorites = next;
  enqueue(async () => {
    try {
      await accountStateService.saveFavorites(owner, keys);
    } catch {
      if (savedFavorites === next) savedFavorites = '';
    }
  });
};

const saveChannelIfChanged = (channel: AccountSyncChannel): void => {
  const owner = userId;
  if (!owner || restoring) return;
  const value = channel.read();
  const next = JSON.stringify(value);
  if (next === savedExtras.get(channel.name)) return;
  savedExtras.set(channel.name, next);
  enqueue(async () => {
    try {
      await accountStateService.saveExtra(owner, channel.name, value);
    } catch {
      if (savedExtras.get(channel.name) === next) savedExtras.delete(channel.name); // the next change sends it again
    }
  });
};

/**
 * Loads the account's saved cart and favourites into the session stores. Cart lines
 * go through the normal add rules against today's catalog: a bag that is gone or sold
 * out is dropped, a quantity above what is left is reduced, prices are today's.
 * Pickup times are not saved (they are chosen at checkout and belong to one day).
 */
async function restore(owner: string): Promise<void> {
  restoring = true;
  try {
    const state = await accountStateService.load(owner);
    if (userId !== owner) return; // signed out (or switched account) meanwhile
    setFavorites([...state.favorites, ...getFavorites()]);
    for (const line of state.cart) {
      const bag = await api.getFoodBag(line.foodBagId).catch(() => null);
      if (userId !== owner) return;
      if (!bag) continue;
      const inCart = getCart().items.find((i) => i.foodBagId === bag.id)?.quantity ?? 0;
      const quantity = Math.min(line.quantity, bag.left - inCart);
      if (quantity > 0) dispatchCart({ type: 'add', bag, quantity, ownBox: line.ownBox });
    }
    for (const channel of channels) {
      if (Object.hasOwn(state.extras, channel.name)) channel.write(state.extras[channel.name]);
      savedExtras.set(channel.name, JSON.stringify(Object.hasOwn(state.extras, channel.name) ? channel.read() : null));
    }
    savedCart = JSON.stringify(state.cart);
    savedFavorites = JSON.stringify([...state.favorites].sort());
  } catch {
    // Offline or server error: keep what is on screen; nothing is overwritten on the server until the customer changes something.
    savedCart = JSON.stringify(toSavedCart(getCart()));
    savedFavorites = JSON.stringify(favoriteKeys());
  } finally {
    if (userId === owner) {
      restoring = false;
      // lines dropped or reduced by today's stock, or added while loading: bring the saved copy in line
      saveCartIfChanged();
      saveFavoritesIfChanged();
      channels.forEach(saveChannelIfChanged);
    }
  }
}

const onAuthChange = (): void => {
  const next = getAuthState().account?.id ?? null;
  if (next === userId) return;
  const previous = userId;
  userId = next;
  restoring = false;
  savedExtras.clear();
  // signed out or another account: what the previous account had must not stay on screen
  if (previous) channels.forEach((channel) => channel.reset());
  if (next) enqueue(() => restore(next));
};

/** Starts following the auth, cart and favourites stores (and the given channels). Returns the function that stops it. */
export function startAccountSync(extra: readonly AccountSyncChannel[] = []): () => void {
  channels = extra;
  const stops = [
    subscribeAuth(onAuthChange),
    subscribeCart(saveCartIfChanged),
    subscribeFavorites(saveFavoritesIfChanged),
    ...extra.map((channel) => channel.subscribe(() => saveChannelIfChanged(channel))),
  ];
  onAuthChange();
  return () => {
    stops.forEach((stop) => stop());
    userId = null;
    restoring = false;
    channels = [];
    savedExtras.clear();
  };
}

/** Resolves when every load / save started so far has finished (verify script). */
export async function whenAccountSyncIdle(): Promise<void> {
  let seen: Promise<void> | null = null;
  while (seen !== queue) {
    seen = queue;
    await seen; // a load can queue a save: wait until nothing new was added
  }
}

/** Mounted once in the root layout; `extra` must be a constant list. */
export function useAccountSync(extra: readonly AccountSyncChannel[] = NO_CHANNELS): void {
  useEffect(() => startAccountSync(extra), [extra]);
}

const NO_CHANNELS: readonly AccountSyncChannel[] = [];
