// The web build's theme choice (lookStore.ts): the page's own storage.
const store = () => (typeof localStorage === "undefined" ? null : localStorage);

export const lookStore = {
  get: (key: string): string | null => store()?.getItem(key) ?? null,
  set: (key: string, value: string): void => store()?.setItem(key, value),
};
