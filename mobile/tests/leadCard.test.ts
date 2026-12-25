import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A project's lead in Decisions (leadWaiting.ts), over the real connection to
// a fake machine: listed by what's open on its desk, answered to the lead by
// each question's name. React Native's parts are stood in for, as in
// decisionsBack.test.ts.
vi.mock("react-native", () => ({
  AppState: { currentState: "active", addEventListener: () => ({ remove() {} }) },
  Platform: { OS: "web", select: (o: Record<string, unknown>) => o.web ?? o.default },
}));
vi.mock("@react-native-async-storage/async-storage", () => {
  const disk = new Map<string, string>();
  return { default: { getItem: async (k: string) => disk.get(k) ?? null, setItem: async (k: string, v: string) => void disk.set(k, v), removeItem: async (k: string) => void disk.delete(k) } };
});
vi.mock("@/lib/haptics", () => ({ haptic: { tap() {}, press() {}, ok() {}, warn() {} } }));
vi.mock("react", () => ({ createContext: () => null, useContext: () => null, useCallback: (f: unknown) => f, useRef: (v: unknown) => ({ current: v }), useSyncExternalStore: (sub: (f: () => void) => void, get: () => unknown) => (sub(() => {}), get()), useMemo: (f: () => unknown) => f() }));

import { useDecisions } from "@/nebula/decisions";
import { noteKey, sendCard } from "@/nebula/decisionSend";
import { draftOf, setDraft } from "@/nebula/drafts";
import { editBack, outboxOf } from "@/nebula/outbox";
import { clearTaps, setTaps, tapsOf } from "@/nebula/cardPicks";
import type { Entry } from "@shared/nebula/transcript";
import { agent } from "./fixtures";
import { machines, said } from "./hostSim";

const ASKED = "QUESTION Cart retries: Stop after three tries? | A Stop (my pick) | B Keep trying\nQUESTION Refunds: From whom? | A Support | B No reply";
const now = () => Date.now() / 1000;
const at = (e: Entry): Entry => ({ ...e, at: now() - 60 + e.n });
let runs = 0;
let id = "";
let m: ReturnType<typeof machines>;

async function until(ok: () => boolean, ms = 4_000) {
  const t0 = Date.now();
  while (!ok()) {
    if (Date.now() - t0 > ms) throw new Error("timed out");
    await m.answer("pc");
    await new Promise((r) => setTimeout(r, 50));
  }
}
const card = () => useDecisions().list.find((d) => d.agent.id === id);
const names = () => card()?.w.lead?.questions.map((q) => q.name);
const typed = () => m.typed("pc").map(([, d]) => d).join("");
const lead = (over = {}) => agent(id, "w1", { name: "Lead garden", status_changed_at: Date.now() - 60_000, ...over });

describe("a lead's card in Decisions", () => {
  beforeEach(async () => {
    id = `lead-${++runs}`;
    m = machines("pc");
    m.transcript(id, [at(said(1, ASKED, "claude"))]);
    await m.up("pc", [lead()]);
    await until(() => !!card());
  });
  afterEach(async () => {
    clearTaps(`pc/${id}`);
    // A read under way is answered, so the next test's isn't waiting behind it.
    for (let i = 0; i < 12; i++) {
      await m.answer("pc");
      await new Promise((r) => setTimeout(r, 50));
    }
  });

  it("is one card of its open questions, whether it's at work or not, and a prompt when it's at one", async () => {
    expect(useDecisions().list).toHaveLength(1);
    expect(names()).toEqual(["Cart retries", "Refunds"]);
    m.world("pc", [lead({ status: "running", status_changed_at: Date.now() })]);
    await until(() => card()?.agent.status === "running");
    expect(names()).toEqual(["Cart retries", "Refunds"]);
    m.world("pc", [lead({ status: "needs_feedback", status_changed_at: Date.now() })]);
    await until(() => !!card()?.w.prompt);
    expect(useDecisions().list).toHaveLength(1);
  });

  it("sends an answer to the lead by its question's name; that question goes at once, and a pick on the other stays with it", async () => {
    const d = card()!;
    setTaps(d.key, d.w.n, { 1: "B" });
    expect(sendCard(d)).toBe(true);
    await until(() => names()?.length === 1);
    expect(names()).toEqual(["Refunds"]);
    expect(typed()).toContain('[observatory] the user answered "Cart retries": B, Keep trying (your question: Stop after three tries?)');
    expect(typed()).not.toMatch(/\b1 B\b/);
    const left = card()!;
    setTaps(left.key, left.w.n, { 1: "A" });
    // Another question comes: the pick moves with the one it's on.
    m.transcript(id, [at(said(1, ASKED, "claude")), at(said(2, outboxText(), "you")), at(said(3, "QUESTION Late fees: Drop them? | A Yes | B No", "claude"))]);
    m.world("pc", [lead({ status_changed_at: Date.now() })]);
    await until(() => names()?.includes("Late fees") ?? false);
    const n = names()!.indexOf("Refunds") + 1;
    expect(tapsOf(left.key)).toEqual({ n: card()!.w.n, picks: { [n]: "A" } });
  });

  it("answered while it works: the card goes at once, and the answer when its turn ends", async () => {
    m.world("pc", [lead({ status: "running", status_changed_at: Date.now() })]);
    await until(() => card()?.agent.status === "running");
    const d = card()!;
    setTaps(d.key, d.w.n, { 1: "A", 2: "A" });
    expect(sendCard(d)).toBe(true);
    expect(outboxOf("pc", id)[0].state).toBe("held");
    await until(() => !card());
    expect(typed()).toBe("");
    // Edit takes it back: both are open again, with the picks.
    editBack(outboxOf("pc", id)[0].id);
    await until(() => !!card());
    expect(tapsOf(d.key)?.picks).toEqual({ 1: "A", 2: "A" });
  });

  it("words that answer nothing go as your own message, and the card stays", async () => {
    const d = card()!;
    setDraft(noteKey(d), "yes, sounds good");
    expect(sendCard(d)).toBe(true);
    await until(() => typed().includes("yes, sounds good"));
    expect(typed()).not.toContain("the user answered");
    expect(names()).toEqual(["Cart retries", "Refunds"]);
    expect(draftOf(noteKey(d))).toBe("");
  });

  it("doesn't go when its question was answered on the Mac since, and the card says so", async () => {
    const d = card()!;
    m.transcript(id, [at(said(1, ASKED, "claude")), at(said(2, '[observatory] the user answered "Cart retries": A, Stop (your question: Stop after three tries?)', "you"))]);
    setTaps(d.key, d.w.n, { 1: "B" });
    sendCard(d);
    await until(() => outboxOf("pc", id)[0]?.state === "failed");
    expect(outboxOf("pc", id)[0].error).toContain("answered or changed since");
    expect(typed()).toBe("");
    editBack(outboxOf("pc", id)[0].id);
  });
});

const outboxText = () => '[observatory] the user answered "Cart retries": B, Keep trying (your question: Stop after three tries?)';
