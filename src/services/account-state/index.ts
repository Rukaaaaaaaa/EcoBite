import { isBackendEnabled, request } from '../http/client';

/** One line of a saved cart: only what the customer chose. Name and prices are read from the catalog again. */
export interface SavedCartLine {
  foodBagId: string;
  quantity: number;
  ownBox: boolean;
}

/** What an account keeps between app launches and devices (D-32). */
export interface AccountSavedState {
  cart: SavedCartLine[];
  /** Favourite keys (`restaurant:res_02`, `food-bag:bag_04`). */
  favorites: string[];
}

export interface AccountStateService {
  load(userId: string): Promise<AccountSavedState>;
  /** Replaces the saved cart (an empty list clears it). */
  saveCart(userId: string, lines: SavedCartLine[]): Promise<void>;
  saveFavorites(userId: string, favorites: string[]): Promise<void>;
}

/** Backend: the account is the one of the access token, so `userId` is not sent. */
const httpAccountState: AccountStateService = {
  load: () => request<AccountSavedState>('GET', '/me/state'),
  saveCart: async (_userId, lines) => {
    await request('PUT', '/me/cart', { items: lines });
  },
  saveFavorites: async (_userId, favorites) => {
    await request('PUT', '/me/favorites', { favorites });
  },
};

/** Mock: kept per account in memory (survives logout / login, not an app reload; nothing is written to the device). */
const saved = new Map<string, AccountSavedState>();
const read = (userId: string): AccountSavedState => saved.get(userId) ?? { cart: [], favorites: [] };

const mockAccountState: AccountStateService = {
  load: async (userId) => {
    const state = read(userId);
    return { cart: state.cart.map((l) => ({ ...l })), favorites: [...state.favorites] };
  },
  saveCart: async (userId, lines) => {
    saved.set(userId, { ...read(userId), cart: lines.map((l) => ({ ...l })) });
  },
  saveFavorites: async (userId, favorites) => {
    saved.set(userId, { ...read(userId), favorites: [...favorites] });
  },
};

/** Verify script only: forget every mock account's saved state. */
export const resetMockAccountState = (): void => saved.clear();

/** The backend when `EXPO_PUBLIC_API_URL` is set, the in-memory mock otherwise. */
export const accountStateService: AccountStateService = isBackendEnabled ? httpAccountState : mockAccountState;
