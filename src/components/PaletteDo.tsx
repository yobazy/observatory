// ⌘K's "Do:" row (S142): when what's typed reads as a command, one row
// heads the list saying what the app will do, hovered so Enter does it.
// Several candidates show as rows of their own; a verb whose target isn't
// there shows a muted row that can't run; archive waits for a second Enter.
// The words are read by intent.ts and run by intentRun.ts. When they read
// as no command, a local model gets a try if you've set one up (S143, intentModel.ts),
// and its guess shows as the same rows, marked as guessed.
import { useEffect, useMemo, useState } from "react";
import { askingNow } from "../nebula/decisions";
import { armedLine, checkAnswer, confirmStep, parseIntent, type Choice, type Intent, type World } from "../nebula/intent";
import { modelAsker, modelSettings, warmUp, WAITING_LINE, type ModelDeps, type ModelRow } from "../nebula/intentModel";
import { intentWorld } from "../nebula/intentWorld";
import { runAction } from "../nebula/intentRun";
import { sayToLead } from "../nebula/leadDeskActions";
import { openLeadChat } from "../nebula/leadCalls";
import { isOrder, isQuestion } from "../nebula/cornerPet";
import { helperSaid, paletteAsk } from "../nebula/paletteAsk";
import { assistantAgent, TOP_LEAD, topLeadAgent } from "../nebula/quickEntryBridge";
import { assistantWhere } from "../nebula/assistantHere";
import { retryHub } from "../nebula/hubs";
import { notHere } from "../nebula/reach";
import { flash, getState, openSettings } from "../nebula/store";
import { doDeps } from "./doActions";
import type { PaletteContext } from "./Palette";
import type { Item } from "./paletteRows";

const NONE: Intent = { kind: "none" };

/** The webview's own fetch and timers, for the model's calls. */
export const modelDeps: ModelDeps = {
  fetch: (url, init) => fetch(url, init),
  after: (ms, fn) => {
    const id = setTimeout(fn, ms);
    return () => clearTimeout(id);
  },
  now: () => performance.now(),
};

/** When the last warm-up went, across openings of ⌘K. */
let warmedAt = -Infinity;

/** The model's row for the text in the box, once the parser has had it. */
function useModelRow(q: string, parsed: Intent, world: World): ModelRow | null {
  // Read once per opening, as the world is.
  const settings = useMemo(() => modelSettings(getState().prefs), []);
  const [got, setGot] = useState<{ text: string; row: ModelRow } | null>(null);
  const asker = useMemo(() => modelAsker(modelDeps, (text, row) => setGot(row ? { text, row } : null)), []);
  useEffect(() => {
    warmedAt = warmUp(settings, modelDeps, warmedAt);
    return () => asker.stop();
  }, [asker, settings]);
  useEffect(() => asker.typed(q, parsed, world, settings), [asker, q, parsed, world, settings]);
  return got?.text === q ? got.row : null;
}

const mutedRow = (label: string): Item => ({ id: "do:muted", group: "Do", label, meta: "Command", muted: true, hold: () => true, run: () => {} });

/** "Ask the assistant what's failing", or "open assistant", as a row. */
function askRow(q: string): Item | null {
  const its = helperSaid(q);
  if (its?.kind === "settings") return { id: "do:ask", group: "Do", label: "Open the assistant's settings", meta: "Command", run: () => openSettings({ tab: "Assistant", row: "assistant-home" }) };
  const said = paletteAsk(q) ?? (its?.kind === "ask" ? { who: its.who, ask: q.replace(/^assistant[\s,:]*/i, "") || null } : null);
  if (!said) return null;
  const helper = assistantAgent();
  const agent = said.who === "lead" ? topLeadAgent() : helper?.name === TOP_LEAD ? null : helper?.agent;
  const name = said.who === "lead" ? "the top lead" : "the assistant";
  if (!agent) {
    const at = assistantWhere();
    const away = said.who === "assistant" && at.state === "away" ? at.machine : null;
    if (away) return { id: "do:ask", group: "Do", label: `${notHere(away, getState().hubs[away])} Check again`, meta: "Command", run: () => retryHub(away) };
    const lead = said.who === "lead";
    return { id: "do:ask", group: "Do", label: lead ? "The top lead isn't running. Start it in Settings" : "The assistant isn't running. Open its settings", meta: "Command", run: () => openSettings(lead ? { tab: "Leads", row: "top-lead" } : { tab: "Assistant", row: "assistant-home" }) };
  }
  const open = () => openLeadChat(agent.id);
  if (!said.ask) return { id: "do:ask", group: "Do", label: `Open ${name}'s chat`, meta: "Command", run: open };
  const words = said.ask;
  return { id: "do:ask", group: "Do", label: `Ask ${name}: ${words}`, meta: "Command", run: () => (open(), void sayToLead(agent, words).catch((e: unknown) => flash(`Couldn't send it: ${e instanceof Error ? e.message : String(e)}`, 6000))) };
}

/** The Do rows for `query`, to head ⌘K's list, and Esc for an armed one
 *  (true when it took the key, so ⌘K stays open). */
export function useDoRows(query: string, ctx: PaletteContext): { items: Item[]; escape: () => boolean } {
  // Built once per opening, as ⌘K's own list is.
  const world = useMemo(() => intentWorld(getState()), []);
  const q = query.trim();
  const asked = useMemo(() => askRow(q), [q]);
  const parsed = useMemo(() => (!q || asked || q.startsWith("?") || q.startsWith("#") ? NONE : parseIntent(q, world)), [q, asked, world]);
  const model = useModelRow(asked ? "" : q, parsed, world);
  // The model's guess stands in for what the parser couldn't read.
  const intent = useMemo((): Intent => {
    if (model?.kind !== "guess") return parsed;
    return model.choices.length === 1 ? { kind: "do", ...model.choices[0] } : { kind: "pick", name: q, options: model.choices };
  }, [parsed, model]);
  const meta = model?.kind === "guess" ? model.meta : "Command";
  // The row waiting for its second Enter; typing anything resets it.
  const [armed, setArmed] = useState<number | null>(null);
  useEffect(() => setArmed(null), [query]);

  // An answer's row names the options picked, or says why it can't go,
  // once the open thread's decision is read.
  const [checked, setChecked] = useState<{ q: string; ok: boolean; line: string } | null>(null);
  useEffect(() => {
    if (intent.kind !== "do" || intent.action.kind !== "answerDecision") return;
    const action = intent.action;
    const agent = getState().agents[action.thread];
    if (!agent) return;
    let live = true;
    void askingNow(agent).then((got) => {
      if (live && got !== undefined) setChecked({ q, ...checkAnswer(action, got?.card.asks ?? null) });
    });
    return () => void (live = false);
  }, [intent, q]);

  const items = useMemo((): Item[] => {
    if (asked) return [asked];
    if (model?.kind === "waiting") return [mutedRow(WAITING_LINE)];
    if (model?.kind === "nothing" || model?.kind === "unreachable") return [mutedRow(model.line)];
    // A question or an order no command answers is the assistant's.
    const ask = (intent.kind === "none" || intent.kind === "missing") && q.split(/\s+/).length > 2 && (isQuestion(q) || isOrder(q)) ? askRow(`ask the assistant ${q}`) : null;
    if (ask) return [ask];
    if (intent.kind === "none") return [];
    if (intent.kind === "missing") return [mutedRow(intent.line)];
    const choices = intent.kind === "do" ? [intent] : intent.options;
    const run = (c: Choice) =>
      void runAction(c.action, doDeps(ctx.showMap)).then((r) => {
        if (r.note) flash(r.note);
      });
    return choices.map((c, i): Item => {
      const check = c.action.kind === "answerDecision" && checked?.q === q ? checked : null;
      const blocked = !!check && !check.ok;
      return {
        id: `do:${i}`,
        group: "Do",
        label: armed === i ? armedLine(c.action) : check && !check.ok ? check.line : `Do: ${check?.line ?? c.line}`,
        meta,
        muted: blocked,
        run: () => run(c),
        // Enter: a row that can't run stays; one that confirms arms first.
        hold: () => {
          if (blocked) return true;
          const step = confirmStep(armed === i, "enter", c.confirm);
          setArmed(step.armed ? i : null);
          return !step.run;
        },
      };
    });
  }, [asked, intent, model, meta, armed, checked, q, ctx]);

  const escape = () => {
    const step = confirmStep(armed !== null, "escape", true);
    setArmed(null);
    return step.handled;
  };
  return { items, escape };
}
