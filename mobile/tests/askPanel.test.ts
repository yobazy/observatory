// The panel that answers a thread's prompt, drawn with React Native's parts
// as plain tags: what stays tappable once an answer has gone.
import { createElement, type ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ answer: vi.fn(), toast: vi.fn(), line: null as null | { onSent?(): void } }));
vi.mock("react-native", () => {
  const tag = (name: string) => (p: Record<string, unknown> & { children?: ReactNode }) => createElement(name, p, p.children);
  return { Pressable: tag("button"), ScrollView: tag("div"), Text: tag("span"), TextInput: tag("input"), View: tag("div"), StyleSheet: { create: (s: unknown) => s, hairlineWidth: 1 } };
});
vi.mock("expo-router", () => ({ router: { push() {} } }));
vi.mock("@/nebula/screen", () => ({ answer: m.answer, readScreen: vi.fn() }));
vi.mock("@/nebula/client", () => ({ conn: () => ({}), errText: (e: Error) => e.message }));
vi.mock("@/nebula/routes", () => ({ terminalHref: () => "/" }));
vi.mock("@/nebula/toast", () => ({ toast: m.toast, announce: () => {} }));
vi.mock("@/lib/haptics", () => ({ haptic: { press() {}, ok() {}, warn() {}, tap() {} } }));
vi.mock("@/lib/motion", () => ({ layoutNext() {} }));
vi.mock("@/lib/keyboard", () => ({ useKeyboardUp: () => false }));
vi.mock("@/theme", () => ({ C: {}, LH: {}, MONO: "", R: {}, SLOP: {}, T: {}, TAP: 44 }));
vi.mock("@/components/TypeIn", () => ({ KeyRow: () => null, TypeIn: (p: { onSent?(): void }) => ((m.line = p), null) }));
vi.mock("@/components/icons", () => ({ Glyph: () => null }));

import { AskPanel } from "@/components/AskPanel";
import { HOLD_MS } from "@/nebula/answerGate";
import type { TerminalAsk } from "@/nebula/terminalAsk";
import { agent } from "./fixtures";

const ask = (prompt: string): TerminalAsk => ({ kind: "question", q: { prompt, choices: [{ key: "1", label: "Yes", selected: true }, { key: "2", label: "No", selected: false }] } });
let n = 0;
let view: ReactTestRenderer;
const panel = (id: string, a: TerminalAsk, onAnswered?: () => void) => createElement(AskPanel, { hostId: "pc", agent: agent(id, "w1"), ask: a, fresh: true, onAnswered });
const choice = (label: string) => view.root.findAll((x) => (x.type as unknown) === "button" && JSON.stringify(x.findAll((y) => (y.type as unknown) === "span").map((y) => y.props.children)).includes(`"${label}"`))[0];
const text = () => JSON.stringify(view.toJSON());
const draw = async (el: ReturnType<typeof panel>) => act(async () => void (view ? view.update(el) : (view = create(el))));
const tap = async (label: string) => act(async () => choice(label).props.onPress());

describe("the panel once you've answered", () => {
  let id: string;
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers();
    id = `a${++n}`;
    m.answer.mockReset().mockResolvedValue(undefined);
    m.toast.mockReset();
  });
  afterEach(async () => {
    await act(async () => view.unmount());
    view = undefined as never;
    vi.useRealTimers();
  });

  it("says Sent on the choice, with no toast over the others, and none can be tapped while the old prompt is still read", async () => {
    await draw(panel(id, ask("Proceed?")));
    await tap("Yes");
    await act(async () => void vi.advanceTimersByTime(1_500));
    await draw(panel(id, ask("Proceed?")));
    expect(text()).toContain("✓ Sent");
    expect([choice("Yes").props.disabled, choice("No").props.disabled]).toEqual([true, true]);
    await tap("No");
    expect(m.answer).toHaveBeenCalledTimes(1);
    expect(m.toast).not.toHaveBeenCalled();
  });

  it("stays answered when the panel goes and comes back, takes the next prompt at once, and offers a lost answer again", async () => {
    await draw(panel(id, ask("Proceed?")));
    await tap("Yes");
    await act(async () => view.unmount());
    view = undefined as never;
    await draw(panel(id, ask("Proceed?")));
    expect(choice("Yes").props.disabled).toBe(true);
    await act(async () => void vi.advanceTimersByTime(HOLD_MS + 50));
    expect(choice("Yes").props.disabled).toBe(false);
    await tap("Yes");
    await draw(panel(id, ask("And push?")));
    expect(choice("Yes").props.disabled).toBe(false);
    expect(text()).not.toContain("✓ Sent");
  });

  it("shows a risky command whole, one that comes straight after a long folded one too", async () => {
    const long = (last: string): TerminalAsk => ({ kind: "question", q: { ...(ask("Proceed?") as { q: object }).q, detail: ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", last] } as never });
    const measure = () => act(async () => view.root.findAll((x) => (x.type as unknown) === "span" && x.props.onTextLayout)[0].props.onTextLayout({ nativeEvent: { lines: Array.from({ length: 12 }, (_, i) => ({ text: `line ${i}\n` })) } }));
    await draw(panel(id, long("echo done")));
    await measure();
    expect(text()).toContain("Show 5 more lines");
    await draw(panel(id, long("rm -rf data")));
    await measure();
    expect(text()).not.toContain("more lines");
    expect(text()).toContain("rm -rf data");
  });

  it("shows more than a y/n prompt's last rows on a card when one above can't be undone", async () => {
    const yn = (first: string) => createElement(AskPanel, { hostId: "pc", agent: agent(id, "w1"), fresh: true, compact: true, ask: { kind: "yesno", prompt: "Go on?", tail: [first, "b", "c", "d"], yes: "y", no: "n" } });
    await draw(yn("git status") as ReturnType<typeof panel>);
    expect(text()).not.toContain("git status");
    await draw(yn("rm -rf data") as ReturnType<typeof panel>);
    expect(text()).toContain("rm -rf data");
  });

  it("a failed answer can be tapped again at once, and says why", async () => {
    m.answer.mockRejectedValueOnce(new Error("no answer"));
    await draw(panel(id, ask("Proceed?")));
    await tap("Yes");
    expect(m.toast).toHaveBeenCalledWith("no answer");
    expect(choice("Yes").props.disabled).toBe(false);
    await tap("Yes");
    expect(m.answer).toHaveBeenCalledTimes(2);
  });

  it("a card stays for a form's other questions once its first is answered in your own words", async () => {
    const gone = vi.fn();
    const own: TerminalAsk = { kind: "question", q: { prompt: "Which colour?", choices: [{ key: "1", label: "Red", selected: true }, { key: "2", label: "Type something else", selected: false, typed: true, stays: true }] } } as never;
    await draw(panel(id, own, gone));
    await tap("Type something else");
    // Its line open, it reads as a menu.
    await draw(panel(id, { kind: "menu", tail: ["Which colour?", "1. Red", "❯ 2. Type something else"] }, gone));
    await act(async () => m.line!.onSent!());
    expect(gone).not.toHaveBeenCalled();
  });

  it("on a card, which goes, a toast says what was answered", async () => {
    const gone = vi.fn();
    await draw(panel(id, ask("Proceed?"), gone));
    await tap("No");
    expect(gone).toHaveBeenCalledTimes(1);
    expect(m.toast).toHaveBeenCalledWith("Answered: No");
  });
});
