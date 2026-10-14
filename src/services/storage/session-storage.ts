/**
 * Where the remembered login is kept between app launches.
 *
 *  - iOS / Android: `expo-secure-store` (encrypted: Keychain / Keystore)
 *  - web: the browser's `localStorage` (SecureStore does not exist there)
 *  - anywhere else (Node: `npm run verify`): memory only
 *
 * Storage problems never break the app: a failed read means "not remembered",
 * a failed write means the customer logs in again next time.
 */
const isWeb = typeof document !== 'undefined';
const isNative = typeof navigator !== 'undefined' && navigator.product === 'ReactNative';

const memory = new Map<string, string>();

/** Loaded only on a device, so Node (tests) never touches the native module. */
// eslint-disable-next-line @typescript-eslint/no-require-imports -- lazy on purpose (see above)
const secureStore = (): typeof import('expo-secure-store') => require('expo-secure-store');

export const sessionStorage = {
  /** Keys may contain letters, digits, `.`, `-` and `_` (SecureStore's rule). */
  async get(key: string): Promise<string | null> {
    try {
      if (isNative) return await secureStore().getItemAsync(key);
      if (isWeb) return window.localStorage.getItem(key);
    } catch {
      return null;
    }
    return memory.get(key) ?? null;
  },

  async set(key: string, value: string): Promise<void> {
    try {
      if (isNative) await secureStore().setItemAsync(key, value);
      else if (isWeb) window.localStorage.setItem(key, value);
      else memory.set(key, value);
    } catch {
      // Not remembered this time.
    }
  },

  async remove(key: string): Promise<void> {
    try {
      if (isNative) await secureStore().deleteItemAsync(key);
      else if (isWeb) window.localStorage.removeItem(key);
      else memory.delete(key);
    } catch {
      // Nothing to do.
    }
  },
};
