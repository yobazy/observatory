// S111: the iPhone app's chat moves on the shared numbers. The spring and
// its config for Animated, where rows glide from (and that they glide on
// that spring, rows off screen and Reduce Motion left still), the pill's
// word steps, and the reply box's frame kept for your message's bubble.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MORPH_MS, SEEN_DELAY_MS, SPRING, SWEEP_MS, WIDEN_MS, WORD_STEP_MS, springAt, springCss, springSettle } from "@shared/nebula/motion";
import { chipDelay, glideOffsets, offsetNow, followOffsets, springConfig, springEase, wordTimes } from "@/lib/glide";
import { keepFrom, takeFrom } from "@/lib/morph";

const m = vi.hoisted(() => ({ springs: [] as { from: number; toValue: number; stiffness: number; damping: number }[] }));

vi.mock("react-native", () => {
  class Value {
    constructor(public v: number) {}
    setValue(v: number) {
      this.v = v;
    }
    stopAnimation() {}
  }
  return {
    Animated: {
      Value,
      View: () => null,
      spring: (v: Value, c: { toValue: number; stiffness: number; damping: number }) => ({
        start() {
          m.springs.push({ from: v.v, ...c });
        },
      }),
      timing: () => ({ start() {} }),
    },
    Dimensions: { get: () => ({ width: 390, height: 844 }) },
  };
});
vi.mock("@/lib/motion", () => ({ native: true, useReduceMotion: () => false }));

const { makeGlider, JUMP } = await import("@/components/Glide");

beforeEach(() => {
  m.springs = [];
});

describe("the shared spring", () => {
  it("starts at 0, rises without overshoot and is 99.5% there at springSettle", () => {
    expect(springAt(0)).toBe(0);
    // Seconds, as the shared module counts.
    const settle = springSettle(SPRING.omega);
    expect(settle).toBeCloseTo(0.464, 3);
    expect(springAt(settle)).toBeCloseTo(0.995, 3);
    let was = 0;
    for (let t = 0.01; t <= 1; t += 0.01) {
      const v = springAt(t);
      expect(v).toBeGreaterThanOrEqual(was);
      expect(v).toBeLessThanOrEqual(1);
      was = v;
    }
  });

  it("gives a CSS linear() easing from 0 to 1", () => {
    const css = springCss(16);
    expect(css).toMatch(/^linear\(0, [\d., ]+, 1\)$/);
  });

  it("has the numbers agreed for S109 to S111", () => {
    expect([SPRING.omega, MORPH_MS, SEEN_DELAY_MS, WORD_STEP_MS, WIDEN_MS, SWEEP_MS]).toEqual([16, 200, 500, 80, 150, 250]);
  });

  it("is critically damped as Animated's spring: stiffness ω², damping 2ω", () => {
    const c = springConfig(16);
    expect(c).toMatchObject({ stiffness: 256, damping: 32, mass: 1 });
    // Stepped through, the config's spring follows springAt.
    let x = 1;
    let v = 0;
    const dt = 0.0005;
    for (let t = 0; t < 0.2; t += dt) {
      v += (-c.stiffness * x - c.damping * v) * dt;
      x += v * dt;
    }
    expect(1 - x).toBeCloseTo(springAt(0.2), 2);
  });

  it("squeezes into a fixed time for the send morph, ending on 1", () => {
    const ease = springEase();
    expect(ease(0)).toBe(0);
    expect(ease(1)).toBe(1);
    expect(ease(0.25)).toBeGreaterThan(0.5); // fast start, long soft tail
  });
});

describe("the glide", () => {
  const view = { top: 0, bottom: 844 };

  it("puts each row that moved back where it was, rows off screen and still ones left be", () => {
    const before = new Map([
      ["a", 500],
      ["b", 560],
      ["c", -900],
      ["d", 700],
    ]);
    const after = new Map([
      ["a", { top: 430, height: 50 }],
      ["b", { top: 490, height: 50 }],
      ["c", { top: -970, height: 50 }],
      ["d", { top: 700, height: 40 }],
      ["new", { top: 760, height: 40 }],
    ]);
    expect([...glideOffsets(before, after, view, 0)]).toEqual([
      ["a", 70],
      ["b", 70],
    ]);
  });

  it("adds what's left of a glide part way through", () => {
    const run = { from: 70, at: 0 };
    const left = offsetNow(run, 100);
    expect(left).toBeCloseTo(70 * (1 - springAt(0.1)), 6);
    const out = glideOffsets(new Map([["a", 430]]), new Map([["a", { top: 400, height: 50 }]]), view, 100, new Map([["a", run]]));
    expect(out.get("a")).toBeCloseTo(30 + left, 6);
  });

  it("lets each row go from its old place on the shared spring, on screen only, and not under Reduce Motion", () => {
    let still = false;
    const g = makeGlider(() => still, () => 1_000);
    const tops: Record<string, number> = { a: 500, b: -900 };
    for (const id of ["a", "b"]) g.row(id).node = { getBoundingClientRect: () => ({ top: tops[id], height: 50 }) };
    g.play();
    expect(m.springs).toEqual([]);
    tops.a = 430;
    tops.b = -970;
    g.play();
    expect(m.springs).toEqual([expect.objectContaining({ from: 0, toValue: -70, stiffness: 256, damping: 32 })]);

    m.springs = [];
    still = true;
    tops.a = 360;
    g.play();
    expect(m.springs).toEqual([]);
  });

  it("holds a row where it was in plain style, and slides it on from there", () => {
    let at = 1_000;
    const g = makeGlider(() => false, () => at);
    let top = 500;
    const r = g.row("a");
    r.node = { getBoundingClientRect: () => ({ top, height: 50 }) };
    g.play();
    const y = r.y;
    let drawn = 0;
    r.draw = () => void drawn++;
    top = 430;
    g.play();
    // Drawn 70 off with the layout; its value isn't set, which iOS shows at another time.
    expect([drawn, r.hold, r.y === y]).toEqual([1, 70, true]);
    expect(m.springs).toEqual([]);
    r.starts.splice(0).forEach((start) => start());
    expect(m.springs).toEqual([expect.objectContaining({ from: 0, toValue: -70 })]);
    // Moved again part way: the hold takes in what's left, so it's drawn where it was.
    const left = offsetNow({ from: 70, at }, at + 100);
    at += 100;
    top = 400;
    g.play();
    const value = left - 70;
    expect(r.hold + value).toBeCloseTo(30 + left, 6);
  });

  it("keeps a row's place while the list draws its cell anew", () => {
    const g = makeGlider(() => false, () => 1_000);
    const r = g.row("a");
    const box = (top: number) => ({ getBoundingClientRect: () => ({ top, height: 50 }) });
    r.node = box(513);
    g.play();
    r.node = null;
    g.play();
    // The new cell takes the row before the old one's cleanup drops it.
    r.node = box(478);
    g.drop("a");
    g.play();
    expect(g.row("a")).toBe(r);
    expect(m.springs).toEqual([expect.objectContaining({ from: 0, toValue: -35 })]);
  });

  it("glides your message's own copy from the place of the one on its way", () => {
    const g = makeGlider(() => false, () => 1_000);
    const box = (top: number, height: number) => ({ getBoundingClientRect: () => ({ top, height }) });
    g.row("o1").node = box(640, 60);
    g.play();
    g.alias("2", "o1");
    // The one on its way is gone before the look that places the new one.
    g.row("o1").node = null;
    g.drop("o1");
    g.row("2").node = box(600, 80);
    g.play();
    // Top to top, where the bubble is: what's under it (Sending…) isn't there now.
    expect(m.springs).toEqual([expect.objectContaining({ from: 0, toValue: -40 })]);
  });

  it("goes on from where the one on its way had got to", () => {
    const g = makeGlider(() => false, () => 1_000);
    const box = (top: number) => ({ getBoundingClientRect: () => ({ top, height: 60 }) });
    const out = g.row("o1");
    out.node = box(640);
    g.play();
    out.node = box(600);
    g.play(); // drawn at 640 still, 40 to go
    out.node = null;
    g.alias("2", "o1");
    g.row("2").node = box(600);
    m.springs = [];
    g.row("x").node = box(0);
    g.play();
    expect(m.springs).toEqual([]);
    g.alias("3", "o1");
    g.row("3").node = box(580);
    g.play();
    expect(m.springs).toEqual([expect.objectContaining({ from: 0, toValue: -60 })]);
  });

  it("leaves out the time over it as it takes that place", () => {
    const g = makeGlider(() => false, () => 1_000);
    const box = (top: number, height: number) => ({ getBoundingClientRect: () => ({ top, height }) });
    g.row("o1").node = box(640, 60);
    g.play();
    g.alias("2", "o1");
    g.row("o1").node = null;
    g.row("2").node = box(580, 90);
    g.row("2").above = box(580, 30);
    g.play();
    // Its bubble was at 640 and is at 610.
    expect(m.springs).toEqual([expect.objectContaining({ from: 0, toValue: -30 })]);
  });

  it("brings a new row up with the one over it, but not one that comes its own way", () => {
    const moves = new Map([["a", 70]]);
    const after = new Map([["a", { top: 400, height: 50 }], ["b", { top: 460, height: 40 }], ["c", { top: 510, height: 40 }], ["foot", { top: 560, height: 30 }]]);
    expect([...followOffsets(["b", "c"], after, moves)]).toEqual([["b", 70], ["c", 70]]);
    expect(followOffsets(["b"], after, new Map()).size).toBe(0);
    expect(followOffsets(["c"], new Map([...after, ["z", { top: 505, height: 2 }]]), moves).size).toBe(0);
    const g = makeGlider(() => false, () => 1_000);
    let top = 600;
    g.row("a").node = { getBoundingClientRect: () => ({ top, height: 50 }) };
    g.play();
    top = 540;
    const own = g.row("b");
    own.own = MORPH_MS;
    own.node = { getBoundingClientRect: () => ({ top: 600, height: 50 }) };
    g.play();
    // Its message is in its bubble in MORPH_MS: "a" is off that by then too.
    expect(m.springs).toEqual([]);
    expect(g.row("a").run).toEqual({ from: 60, at: 1_000, ms: MORPH_MS });
    expect(g.row("b").run).toBeNull();
  });

  it("keeps pace with what it makes way for", () => {
    const run = { from: 100, at: 0, ms: MORPH_MS };
    expect(offsetNow(run, 0)).toBe(100);
    expect(offsetNow(run, MORPH_MS / 2)).toBeCloseTo(100 * (1 - springEase()(0.5)), 5);
    expect(offsetNow(run, MORPH_MS)).toBe(0);
  });

  it("measures from the mark at the foot, so a scroll moves nothing", () => {
    const g = makeGlider(() => false, () => 1_000);
    let scrolled = 0;
    const at = (top: number, height: number) => ({ getBoundingClientRect: () => ({ top: top + scrolled, height }) });
    g.frame({ getBoundingClientRect: () => ({ top: 100, height: 660 }) });
    g.base(at(746, 0));
    g.row("a").node = at(600, 50);
    g.play();
    scrolled = 240;
    g.play();
    expect(m.springs).toEqual([]);
  });

  it("looks once for all the rows that ask in one draw", async () => {
    const g = makeGlider(() => false, () => 1_000);
    let looks = 0;
    g.row("a").node = { getBoundingClientRect: () => (looks++, { top: 0, height: 50 }) };
    g.soon();
    g.soon();
    g.soon();
    expect(looks).toBe(0);
    await Promise.resolve();
    expect(looks).toBe(1);
  });

  it("only notes new places when the list scrolls", () => {
    const g = makeGlider(() => false, () => 1_000);
    let top = 500;
    g.row("a").node = { getBoundingClientRect: () => ({ top, height: 50 }) };
    g.play();
    top = 300;
    g.rebase();
    g.play();
    expect(m.springs).toEqual([]);
  });

  it("lets nothing glide when the list's frame moves with its rows (the keyboard, the reply box growing)", () => {
    const g = makeGlider(() => false, () => 1_000);
    let foot = 760;
    g.frame({ getBoundingClientRect: () => ({ top: 100, height: foot - 100 }) });
    g.row("a").node = { getBoundingClientRect: () => ({ top: foot - 120, height: 50 }) };
    g.play();
    foot = 420; // the keyboard came up and the list's foot with it
    g.play();
    expect(m.springs).toEqual([]);
  });

  it("glides a row that moved within the frame", () => {
    const g = makeGlider(() => false, () => 1_000);
    let top = 600;
    g.frame({ getBoundingClientRect: () => ({ top: 100, height: 660 }) });
    g.row("a").node = { getBoundingClientRect: () => ({ top, height: 50 }) };
    g.play();
    top = 540; // your message came in under it
    g.play();
    expect(m.springs).toEqual([expect.objectContaining({ from: 0, toValue: -60 })]);
  });

  it("takes its place rather than glide a move that would read as a jump", () => {
    const view = { top: 0, bottom: 844 };
    const before = new Map([["a", 500], ["b", 600]]);
    const after = new Map([["a", { top: 440, height: 50 }], ["b", { top: 200, height: 50 }]]);
    expect(glideOffsets(before, after, view, 0, new Map(), 844 * JUMP).size).toBe(0);
    expect(glideOffsets(before, new Map([["a", { top: 440, height: 50 }]]), view, 0, new Map(), 844 * JUMP).get("a")).toBe(60);
  });
});

describe("the pill and the reply", () => {
  it("brings the pill's words one step apart, or all at once under Reduce Motion", () => {
    expect(wordTimes(3, false)).toEqual([0, WORD_STEP_MS, 2 * WORD_STEP_MS]);
    expect(wordTimes(3, true)).toEqual([0, 0, 0]);
  });

  it("follows the sweep with the chips, 60 ms apart", () => {
    expect([0, 1, 2].map((i) => chipDelay(i))).toEqual([SWEEP_MS, SWEEP_MS + 60, SWEEP_MS + 120]);
  });
});

describe("your message becoming its bubble", () => {
  it("keeps the box's frame for that message, once, and only soon after", () => {
    const frame = { x: 12, y: 780, width: 318, height: 40 };
    keepFrom("o1", frame, 1_000);
    expect(takeFrom("o1", 1_200)).toEqual(frame);
    expect(takeFrom("o1", 1_200)).toBeNull();
    keepFrom("o2", frame, 1_000);
    expect(takeFrom("o2", 4_000)).toBeNull();
  });
});
