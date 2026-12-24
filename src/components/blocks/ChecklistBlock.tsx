// What's done and what's left. The agent's ticks stand as it wrote them; the
// open ones are yours to tick, and Send tells it which you did.
import { useContext } from "react";
import type { Checklist } from "../../nebula/replyBlocks";
import { put, ticksSaid, ticksText } from "../../nebula/blockForm";
import { Words } from "./Words";
import { BlockHomeContext, useKept, useSay } from "./context";

export function ChecklistBlock({ list, raw }: { list: Checklist; raw: string }) {
  const { live: takes, said } = useContext(BlockHomeContext);
  const { label, title, say } = useSay();
  const [ticks, setTicks] = useKept(raw);
  const open = list.items.filter((i) => i.state === "open").map((i) => i.text);
  const told = ticksSaid(list.title, open, said);
  // Answered once your message is on its way, before the thread has it.
  const live = takes && !told.length;
  const mine = live ? open.filter((t) => put(ticks, t)) : told;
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
                    onChange={(e) => {
                      const { [i.text]: _, ...rest } = ticks;
                      setTicks(e.target.checked ? { ...rest, [i.text]: "x" } : rest);
                    }}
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
      {live && mine.length > 0 && (
        <footer className="rb-foot">
          <button type="button" className="btn btn-sm" title={title} onClick={() => say(ticksText(list.title, mine))}>
            {label === "Send" ? `Send ${mine.length} ticked` : label}
          </button>
        </footer>
      )}
    </section>
  );
}
