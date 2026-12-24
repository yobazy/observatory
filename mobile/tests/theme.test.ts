// The phone's theme (theme.ts): the desktop's looks, read from the keychain
// once at launch, in the shade the appearance comes to.
import { beforeEach, expect, test, vi } from "vitest";

// iOS as the app's build sets it (app.json's userInterfaceStyle): dark.
vi.mock("react-native", () => ({
  Platform: { OS: "ios", select: (o: Record<string, unknown>) => o.ios ?? o.default },
  Appearance: { getColorScheme: () => "dark", setColorScheme: () => {} },
}));

const { items } = await import("./stubs/secureStore");
const { LOOKS, paletteOf, contrast } = await import("@shared/nebula/palettes");

/** theme.ts as a fresh launch with `stored` in the keychain sees it. */
async function launch(stored: Record<string, string>) {
  items.clear();
  for (const [k, v] of Object.entries(stored)) items.set(k, v);
  vi.resetModules();
  return await import("@/theme");
}

beforeEach(() => items.clear());

test("nothing chosen is Night watch, dark, as the app always looked", async () => {
  const t = await launch({});
  expect(t.LOOK).toBe("night");
  expect(t.APPEARANCE).toBe("system");
  expect(t.C.night).toBe("#0f1320");
  expect(t.C.accent).toBe("#f0a28b");
  expect(t.C.waiting).toBe("#f2917b");
  expect(t.C.accentInk).toBe("#121726");
});

test("a stored theme and appearance come back at launch", async () => {
  const t = await launch({ "observatory.look": "moss", "observatory.appearance": "light" });
  expect(t.LOOK).toBe("moss");
  expect(t.SHADE).toBe("light");
  expect(t.isLight).toBe(true);
  const p = paletteOf("moss", "light");
  expect(t.C).toMatchObject({ night: p.night, panel: p.panel, text: p.text });
  expect(t.C.accent).not.toBe(p.accent);
  expect(t.C.waiting).toBe("#984128");
  expect(t.C.accentInk).toBe("#ffffff");
});

test("black presses the theme to black", async () => {
  const t = await launch({ "observatory.look": "ember", "observatory.appearance": "black" });
  expect(t.SHADE).toBe("black");
  expect(t.C.night).toBe("#000000");
  expect(t.C.term).toBe("#000000");
  expect(t.C.text).toBe(LOOKS.find((l) => l.id === "ember")!.dark.text);
});

test("an unknown theme or appearance is the default", async () => {
  const t = await launch({ "observatory.look": "neon", "observatory.appearance": "sepia" });
  expect(t.LOOK).toBe("night");
  expect(t.APPEARANCE).toBe("system");
});

test("System is what iOS says", async () => {
  const { shadeOf, appearanceOf } = await launch({});
  expect(shadeOf("system", "light")).toBe("light");
  expect(shadeOf("system", "dark")).toBe("dark");
  expect(shadeOf("system", null)).toBe("dark");
  expect(shadeOf("black", "light")).toBe("black");
  expect(appearanceOf("light")).toBe("light");
});

test("every theme in every shade has every color the app draws with", async () => {
  const { colorsFor } = await launch({});
  const keys = Object.keys(colorsFor("night", "dark")).sort();
  for (const l of LOOKS)
    for (const s of ["dark", "black", "light"] as const) {
      const c = colorsFor(l.id, s);
      expect(Object.keys(c).sort()).toEqual(keys);
      for (const v of Object.values(c)) expect(v).toMatch(/^(#[0-9a-f]{6}|rgba\(.+\))$/);
    }
});

test("a light reply's bubble stands off the page", async () => {
  const { colorsFor } = await launch({});
  for (const l of LOOKS) {
    const c = colorsFor(l.id, "light");
    expect(contrast(c.bubble, c.night), l.id).toBeGreaterThanOrEqual(1.2);
  }
});

test("normal text meets AA on each mobile surface and filled actions", async () => {
  const { colorsFor } = await launch({});
  for (const look of LOOKS) {
    for (const shade of ["dark", "black", "light"] as const) {
      const c = colorsFor(look.id, shade);
      for (const bg of [c.night, c.panel, c.raised, c.press, c.bubble]) {
        for (const fg of [c.text, c.muted, c.faint, c.accent, c.waiting, c.running, c.idle, c.done, c.error, c.amber]) {
          expect(contrast(fg, bg), `${look.id} ${shade} ${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
        }
      }
      for (const fill of [c.accent, c.waiting]) expect(contrast(c.accentInk, fill)).toBeGreaterThanOrEqual(4.5);
    }
  }
});
