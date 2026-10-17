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
  /** Other per-account data by name (D-37), e.g. `aiConversations`. */
  extras: Record<string, unknown>;
}

export interface AccountStateService {
  load(userId: string): Promise<AccountSavedState>;
  /** Replaces the saved cart (an empty list clears it). */
  saveCart(userId: string, lines: SavedCartLine[]): Promise<void>;
  saveFavorites(userId: string, favorites: string[]): Promise<void>;
  /** Replaces one named extra of the account. */
  saveExtra(userId: string, name: string, value: unknown): Promise<void>;
}

/** Backend: the account is the one of the access token, so `userId` is not sent. */
const httpAccountState: AccountStateService = {
  load: async () => {
    const state = await request<Partial<AccountSavedState>>('GET', '/me/state');
    return { cart: state.cart ?? [], favorites: state.favorites ?? [], extras: state.extras ?? {} };
  },
  saveCart: async (_userId, lines) => {
    await request('PUT', '/me/cart', { items: lines });
  },
  saveFavorites: async (_userId, favorites) => {
    await request('PUT', '/me/favorites', { favorites });
  },
  saveExtra: async (_userId, name, value) => {
    await request('PUT', `/me/extras/${encodeURIComponent(name)}`, { value });
  },
};

/** Mock: kept per account in memory (survives logout / login, not an app reload; nothing is written to the device). */
const saved = new Map<string, AccountSavedState>();
const read = (userId: string): AccountSavedState => saved.get(userId) ?? { cart: [], favorites: [], extras: {} };

const mockAccountState: AccountStateService = {
  load: async (userId) => {
    const state = read(userId);
    // a deep copy, like data that came back from a server
    return { cart: state.cart.map((l) => ({ ...l })), favorites: [...state.favorites], extras: JSON.parse(JSON.stringify(state.extras)) };
  },
  saveCart: async (userId, lines) => {
    saved.set(userId, { ...read(userId), cart: lines.map((l) => ({ ...l })) });
  },
  saveFavorites: async (userId, favorites) => {
    saved.set(userId, { ...read(userId), favorites: [...favorites] });
  },
  saveExtra: async (userId, name, value) => {
    const state = read(userId);
    saved.set(userId, { ...state, extras: { ...state.extras, [name]: JSON.parse(JSON.stringify(value)) } });
  },
};

/** Verify script only: forget every mock account's saved state. */
export const resetMockAccountState = (): void => saved.clear();

/** The backend when `EXPO_PUBLIC_API_URL` is set, the in-memory mock otherwise. */
export const accountStateService: AccountStateService = isBackendEnabled ? httpAccountState : mockAccountState;
