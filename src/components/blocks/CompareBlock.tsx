// Options side by side, a row per trait. About a decision under Needs you,
// a column's button picks that option there, as its row does.
import { useContext, useMemo, useState } from "react";
import { alike, answersAsk, type Compare } from "../../nebula/replyBlocks";
import { toHtml } from "../reader/Md";
import { BlockHomeContext } from "./context";

export function CompareBlock({ c }: { c: Compare }) {
  const home = useContext(BlockHomeContext);
  const [differs, setDiffers] = useState(false);
  const same = useMemo(() => alike(c), [c]);
  const some = same.some(Boolean) && !same.every(Boolean);
  const ask = home.asks.find((a) => a.n === c.ask);
  const linked = answersAsk(c, ask) ? ask! : null;
  const picked = linked ? (home.picks[linked.n] ?? "") : "";
  const live = home.live && !!home.pick;
  return (
    <section className="rb rb-compare" aria-label={c.title || "Comparison"}>
      {(c.title || some) && (
        <header className="rb-head">
          {c.title && <h5 dangerouslySetInnerHTML={{ __html: toHtml(c.title, true) }} />}
          {some && (
            <button type="button" className="rb-toggle" aria-pressed={differs} onClick={() => setDiffers(!differs)}>
              Only what differs
            </button>
          )}
        </header>
      )}
      <div className="rb-scroll" tabIndex={c.options.length > 2 ? 0 : undefined} role={c.options.length > 2 ? "group" : undefined} aria-label={c.options.length > 2 ? "Options, side by side" : undefined}>
        <div className="rb-grid" role="table" aria-label={c.title || "Comparison"} style={{ "--cols": c.options.length } as React.CSSProperties}>
          <div className="rb-row is-head" role="row">
            <span className="rb-trait" role="columnheader">
              <span className="sr-only">Trait</span>
            </span>
            {c.options.map((o) => {
              const on = !!o.letter && picked === o.letter;
              return (
                <div key={o.name} className={`rb-option${on ? " is-on" : ""}`} role="columnheader">
                  <span className="rb-name">
                    {o.letter && <kbd aria-hidden>{o.letter}</kbd>}
                    <span dangerouslySetInnerHTML={{ __html: toHtml(o.name, true) }} />
                  </span>
                  <span className="rb-choose">
                    {linked && o.letter && (live || on) && (
                      <button
                        type="button"
                        className={`btn btn-sm rb-pick${on ? " is-on" : ""}`}
                        aria-pressed={on}
                        aria-label={`${on ? "Picked" : "Pick"} ${o.letter}, ${o.name}`}
                        disabled={!live}
                        title={live ? `Answers decision ${linked.n} below. Nothing goes until you send.` : undefined}
                        onClick={() => !on && home.pick!(linked.n, o.letter!)}
                      >
                        {on ? "Picked" : "Pick"}
                      </button>
                    )}
                    {o.pick && <small className="rb-suggested">Recommended</small>}
                  </span>
                </div>
              );
            })}
          </div>
          {c.traits.map((t, i) =>
            differs && same[i] ? null : (
              <div key={t} className={`rb-row${same[i] ? " is-same" : ""}`} role="row">
                <span className="rb-trait" role="rowheader" dangerouslySetInnerHTML={{ __html: toHtml(t, true) }} />
                {c.options.map((o) => (
                  <span key={o.name} role="cell" className={`rb-cell${o.letter && picked === o.letter ? " is-on" : ""}`} dangerouslySetInnerHTML={{ __html: o.values[i] ? toHtml(o.values[i], true) : "–" }} />
                ))}
              </div>
            ),
          )}
        </div>
      </div>
    </section>
  );
}
