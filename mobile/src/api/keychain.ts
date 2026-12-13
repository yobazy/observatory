// The iOS keychain, through expo-secure-store: tokens and the host list.
import * as SecureStore from "expo-secure-store";

export const keychain = {
  get: (key: string) => SecureStore.getItemAsync(key),
  set: (key: string, value: string) =>
    SecureStore.setItemAsync(key, value, { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY }),
  remove: (key: string) => SecureStore.deleteItemAsync(key),
};
