import { afterEach, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({
  Platform: { OS: "ios", select: (o: Record<string, unknown>) => o.ios ?? o.default },
  Appearance: { getColorScheme: () => "dark", setColorScheme: (s: string) => void put.push(s) },
  AppState: { addEventListener: () => ({ remove() {} }) },
  DevSettings: {},
}));
vi.mock("expo-router", () => ({ usePathname: () => "/", router: {} }));
vi.mock("expo-updates", () => ({}));
vi.mock("@/lib/restart", () => ({ restart() {} }));
vi.mock("@/nebula/homeDesk", () => ({ homeDraft: () => "", homeOut: { current: [] } }));
const put = vi.hoisted(() => [] as string[]);

/** The app's launch in a build that can ask iOS, set to `os`. */
async function launch(os: "light" | "dark", appearance?: string) {
  put.length = 0;
  const { items } = await import("./stubs/secureStore");
  items.clear();
  if (appearance) items.set("observatory.appearance", appearance);
  (globalThis as { expo?: unknown }).expo = { modules: { ObservatoryPhone: { systemStyle: () => os } } };
  vi.resetModules();
  return await import("@/theme");
}
afterEach(() => void delete (globalThis as { expo?: unknown }).expo);

it("System is what iOS is set to at launch, and its windows keep that shade", async () => {
  expect((await launch("light")).SHADE).toBe("light");
  expect(put).toEqual(["light"]);
  expect((await launch("dark")).SHADE).toBe("dark");
  expect(put).toEqual(["dark"]);
});

it("one you picked is that, whatever iOS is set to", async () => {
  expect((await launch("light", "black")).SHADE).toBe("black");
  expect(put).toEqual(["dark"]);
});

it("starts again by itself only back on Home after a while, with nothing on its way", async () => {
  const { follow } = await import("@/lib/followSystem");
  const was = { choice: "system", os: "light" as const, light: false, away: 3600_000, home: true, busy: false };
  expect(follow(was)).toBe("restart");
  expect(follow({ ...was, away: 5_000 })).toBe("offer");
  expect(follow({ ...was, home: false })).toBe("offer");
  expect(follow({ ...was, busy: true })).toBe("offer");
  expect(follow({ ...was, light: true })).toBe("nothing");
  expect(follow({ ...was, choice: "dark" })).toBe("nothing");
  expect(follow({ ...was, os: null })).toBe("nothing");
});
