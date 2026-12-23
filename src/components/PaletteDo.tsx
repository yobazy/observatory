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
import { flash, getState } from "../nebula/store";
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

/** The Do rows for `query`, to head ⌘K's list, and Esc for an armed one
 *  (true when it took the key, so ⌘K stays open). */
export function useDoRows(query: string, ctx: PaletteContext): { items: Item[]; escape: () => boolean } {
  // Built once per opening, as ⌘K's own list is.
  const world = useMemo(() => intentWorld(getState()), []);
  const q = query.trim();
  const parsed = useMemo(() => (!q || q.startsWith("?") || q.startsWith("#") ? NONE : parseIntent(q, world)), [q, world]);
  const model = useModelRow(q, parsed, world);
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
    if (model?.kind === "waiting") return [mutedRow(WAITING_LINE)];
    if (model?.kind === "nothing" || model?.kind === "unreachable") return [mutedRow(model.line)];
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
  }, [intent, model, meta, armed, checked, q, ctx]);

  const escape = () => {
    const step = confirmStep(armed !== null, "escape", true);
    setArmed(null);
    return step.handled;
  };
  return { items, escape };
}
