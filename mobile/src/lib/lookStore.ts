// Where the theme choice is kept (theme.ts): read synchronously at launch,
// before any screen builds its styles from C. The keychain's sync API is the
// one store the app can read that early; the web build has localStorage
// (lookStore.web.ts).
import * as SecureStore from "expo-secure-store";

const opts = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };

export const lookStore = {
  get(key: string): string | null {
    try {
      return SecureStore.getItem(key, opts);
    } catch {
      // Locked before the first unlock, or no keychain: the default theme.
      return null;
    }
  },
  set(key: string, value: string): void {
    SecureStore.setItem(key, value, opts);
  },
};
