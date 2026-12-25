// A record Decisions keeps in this app's storage, told to whoever shows it.
import { useSyncExternalStore } from "react";

export class Kept<T> {
  private value: T;
  private readonly subs = new Set<() => void>();
  private readonly key: string;

  constructor(key: string, read: (raw: string | null) => T) {
    this.key = key;
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(key);
    } catch {
      // Nothing kept.
    }
    this.value = read(raw);
  }

  get = () => this.value;

  set(next: T | ((was: T) => T)) {
    const to = typeof next === "function" ? (next as (was: T) => T)(this.value) : next;
    if (to === this.value) return;
    this.value = to;
    try {
      localStorage.setItem(this.key, JSON.stringify(to));
    } catch {
      // Kept while the app runs.
    }
    this.subs.forEach((f) => f());
  }

  subscribe = (f: () => void) => {
    this.subs.add(f);
    return () => void this.subs.delete(f);
  };

  use = (): T => useSyncExternalStore(this.subscribe, this.get);
}

/** An object as it was stored, or an empty one. */
export function record<T>(ok: (v: T) => boolean): (raw: string | null) => Record<string, T> {
  return (raw) => {
    try {
      const got: unknown = JSON.parse(raw ?? "{}");
      if (!got || typeof got !== "object" || Array.isArray(got)) return {};
      return Object.fromEntries(Object.entries(got as Record<string, T>).filter(([, v]) => !!v && typeof v === "object" && ok(v)));
    } catch {
      return {};
    }
  };
}
