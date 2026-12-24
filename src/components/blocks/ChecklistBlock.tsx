// What's done and what's left. The agent's ticks stand as it wrote them; the
// open ones are yours to tick, and Send tells it which you did.
import { useContext } from "react";
import type { Checklist } from "../../nebula/replyBlocks";
import { put, ticksDone, ticksSaid, ticksText } from "../../nebula/blockForm";
import { Words } from "./Words";
import { BlockHomeContext, useKept, usePut } from "./context";

export function ChecklistBlock({ list, raw }: { list: Checklist; raw: string }) {
  const { live: takes, said, send, box } = useContext(BlockHomeContext);
  const toBox = usePut();
  const [ticks, setTicks] = useKept(raw);
  const open = list.items.filter((i) => i.state === "open").map((i) => i.text);
  const told = ticksSaid(list.title, open, said);
  // Answered once your message is on its way, before the thread has it.
  const live = takes && !told.length;
  // In Decisions and a lead's chat the reply box holds them, as it says them.
  const mine = !live ? told : send ? open.filter((t) => put(ticks, t)) : ticksSaid(list.title, open, box);
  const tick = (t: string, on: boolean) => {
    if (!send) return toBox(ticksDone(list.title, open.filter((x) => (x === t ? on : mine.includes(x))), open));
    const { [t]: _, ...rest } = ticks;
    setTicks(on ? { ...rest, [t]: "x" } : rest);
  };
  const counted = list.items.filter((i) => i.state !== "skipped").length;
  const done = list.items.filter((i) => i.state === "done").length + mine.length;
  return (
    <section className="rb rb-list" aria-label={list.title || "Checklist"}>
      <header className="rb-head">
        {list.title && (
          <h5>
            <Words text={list.title} />
          </h5>
        )}
        <span className="rb-count">
          {done} of {counted} done
        </span>
      </header>
      <ul>
        {list.items.map((i) => {
          const yours = i.state === "open" && live;
          const on = i.state === "done" || mine.includes(i.text);
          const text = (
            <span>
              <Words text={i.text} />
            </span>
          );
          return (
            <li key={i.text} className={`rb-item is-${i.state}${on ? " is-on" : ""}`}>
              {yours ? (
                <label>
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={(e) => tick(i.text, e.target.checked)}
                  />
                  {text}
                </label>
              ) : (
                <div>
                  <span className="rb-mark" aria-hidden>
                    {i.state === "skipped" ? "–" : on ? "✓" : ""}
                  </span>
                  <span className="sr-only">{i.state === "skipped" ? "Skipped: " : on ? "Done: " : "Left: "}</span>
                  {text}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {live && send && mine.length > 0 && (
        <footer className="rb-foot">
          <button type="button" className="btn btn-sm" title="Send it now, with anything picked or typed" onClick={() => send(ticksText(list.title, mine))}>
            Send {mine.length} ticked
          </button>
        </footer>
      )}
    </section>
  );
}
