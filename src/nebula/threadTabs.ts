// The open threads as tabs over the thread pane, as a browser has pages. A
// tab is a thread or shell by its key (types.ts sessionKey). Opening a thread
// from a list turns the open tab to it, unless it has a tab already; "Open in
// new tab" adds one. The rules are here, free of the app, so the tests run
// under plain Node (threadTabsStore.ts keeps them).

/** The tabs once `now` is open where `was` was: its own tab if it has one,
 *  else in `was`'s place. */
export function follow(tabs: readonly string[], was: string | null, now: string): string[] {
  if (tabs.includes(now)) return [...tabs];
  const at = was ? tabs.indexOf(was) : -1;
  return at < 0 ? [...tabs, now] : tabs.map((t, i) => (i === at ? now : t));
}

/** `key` in a tab of its own, right of the open one. */
export function added(tabs: readonly string[], open: string | null, key: string): string[] {
  if (tabs.includes(key)) return [...tabs];
  const at = open ? tabs.indexOf(open) : -1;
  return at < 0 ? [...tabs, key] : [...tabs.slice(0, at + 1), key, ...tabs.slice(at + 1)];
}

/** `key`'s tab closed, and what to open: the tab after it, else the one
 *  before, or null when another was open and stays so. */
export function closed(tabs: readonly string[], open: string | null, key: string): { tabs: string[]; next: string | null } {
  const at = tabs.indexOf(key);
  if (at < 0) return { tabs: [...tabs], next: null };
  const rest = tabs.filter((t) => t !== key);
  return { tabs: rest, next: key === open ? (rest[Math.min(at, rest.length - 1)] ?? null) : null };
}

/** The tab `by` along from the open one, round the ends; null with no other. */
export function step(tabs: readonly string[], open: string | null, by: 1 | -1): string | null {
  const at = open ? tabs.indexOf(open) : -1;
  if (tabs.length < 2 || at < 0) return null;
  return tabs[(at + by + tabs.length) % tabs.length];
}

/** The saved tabs: thread and shell keys, each once. */
export function parseTabs(text: string | null): string[] {
  try {
    const raw: unknown = JSON.parse(text ?? "[]");
    return Array.isArray(raw) ? [...new Set(raw.filter((k): k is string => typeof k === "string" && /^[at]:./.test(k)))] : [];
  } catch {
    return [];
  }
}
