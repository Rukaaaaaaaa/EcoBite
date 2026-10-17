import { useSyncExternalStore } from 'react';

/**
 * The favourites behind the heart buttons (module singleton, emptied on logout).
 * The store itself holds no persistence: `features/account/account-sync` saves it
 * for the signed-in account and loads it back at login (D-32). There is no
 * saved-restaurants screen yet (reference 3.10 is not built).
 */
/** Only restaurants have a heart (bags lost theirs). */
export type FavoriteKind = 'restaurant';

let favorites: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();

export const favoriteKey = (kind: FavoriteKind, id: string): string => `${kind}:${id}`;
export const getFavorites = (): ReadonlySet<string> => favorites;
export const subscribeFavorites = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export function toggleFavorite(kind: FavoriteKind, id: string): boolean {
  const key = favoriteKey(kind, id);
  const next = new Set(favorites);
  const on = !next.delete(key);
  if (on) next.add(key);
  favorites = next;
  listeners.forEach((l) => l());
  return on;
}

/** Replaces the favourites (the account's saved ones, loaded at login). */
export function setFavorites(keys: Iterable<string>): void {
  favorites = new Set(keys);
  listeners.forEach((l) => l());
}

export function resetFavoritesStore() {
  favorites = new Set();
  listeners.forEach((l) => l());
}

export function useFavorites() {
  const current = useSyncExternalStore(subscribeFavorites, getFavorites, getFavorites);
  return { isFavorite: (kind: FavoriteKind, id: string) => current.has(favoriteKey(kind, id)), toggle: toggleFavorite };
}
