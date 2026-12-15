// ⌘K's "Do:" row (S142): when what's typed reads as a command, one row
// heads the list saying what the app will do, hovered so Enter does it.
// Several candidates show as rows of their own; a verb whose target isn't
// there shows a muted row that can't run; archive waits for a second Enter.
// The words are read by intent.ts and run by intentRun.ts.
import { useEffect, useMemo, useState } from "react";
import { askingNow } from "../nebula/decisions";
import { armedLine, checkAnswer, confirmStep, parseIntent, type Choice, type Intent } from "../nebula/intent";
import { intentWorld } from "../nebula/intentWorld";
import { runAction } from "../nebula/intentRun";
import { flash, getState } from "../nebula/store";
import { doDeps } from "./doActions";
import type { PaletteContext } from "./Palette";
import type { Item } from "./paletteRows";

const NONE: Intent = { kind: "none" };

/** The Do rows for `query`, to head ⌘K's list, and Esc for an armed one
 *  (true when it took the key, so ⌘K stays open). */
export function useDoRows(query: string, ctx: PaletteContext): { items: Item[]; escape: () => boolean } {
  // Built once per opening, as ⌘K's own list is.
  const world = useMemo(() => intentWorld(getState()), []);
  const q = query.trim();
  const intent = useMemo(() => (!q || q.startsWith("?") || q.startsWith("#") ? NONE : parseIntent(q, world)), [q, world]);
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
    if (intent.kind === "none") return [];
    if (intent.kind === "missing")
      return [{ id: "do:missing", group: "Do", label: intent.line, meta: "Command", muted: true, hold: () => true, run: () => {} }];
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
        meta: "Command",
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
  }, [intent, armed, checked, q, ctx]);

  const escape = () => {
    const step = confirmStep(armed !== null, "escape", true);
    setArmed(null);
    return step.handled;
  };
  return { items, escape };
}
