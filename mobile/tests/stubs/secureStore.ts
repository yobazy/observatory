// expo-secure-store for the node tests: the keychain as a map. The real one
// needs the native module, which isn't there in node.
export const AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY = 0;
// On globalThis, so a test that reloads modules (a fresh launch) still sees
// what it stored.
const g = globalThis as { __secureStore?: Map<string, string> };
// The tests start with the app as it looked before themes: Night watch, dark
// (react-native-web says "light" in node, with no screen to ask).
export const items = (g.__secureStore ??= new Map([["observatory.appearance", "dark"]]));
export const getItem = (key: string) => items.get(key) ?? null;
export const setItem = (key: string, value: string) => void items.set(key, value);
export const getItemAsync = async (key: string) => getItem(key);
export const setItemAsync = async (key: string, value: string) => setItem(key, value);
export const deleteItemAsync = async (key: string) => void items.delete(key);
