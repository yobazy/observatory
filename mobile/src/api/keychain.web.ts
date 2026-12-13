// The web build (the dev loop and screenshots) has no keychain: the page's
// own storage stands in.
const store = () => (typeof localStorage === "undefined" ? null : localStorage);

export const keychain = {
  get: async (key: string) => store()?.getItem(key) ?? null,
  set: async (key: string, value: string) => store()?.setItem(key, value),
  remove: async (key: string) => store()?.removeItem(key),
};
