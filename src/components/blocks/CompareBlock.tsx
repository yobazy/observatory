// Options side by side, a row per trait. About a decision under Needs you,
// a column's button picks that option there, as its row does.
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { alike, answersAsk, type Compare } from "../../nebula/replyBlocks";
import { saidPlainly } from "../../nebula/blockText";
import { Words } from "./Words";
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
  // Faded at its edge while there's an option past it.
  const scroll = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  const look = () => {
    const el = scroll.current;
    if (el) setMore(el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
  };
  useEffect(() => {
    const seen = new ResizeObserver(look);
    seen.observe(scroll.current!);
    return () => seen.disconnect();
  }, []);
  return (
    <section className="rb rb-compare" aria-label={c.title || "Comparison"}>
      {(c.title || some) && (
        <header className="rb-head">
          {c.title && (
            <h5>
              <Words text={c.title} links />
            </h5>
          )}
          {some && (
            <button type="button" className="rb-toggle" aria-pressed={differs} onClick={() => setDiffers(!differs)}>
              Only what differs
            </button>
          )}
        </header>
      )}
      <div ref={scroll} className={`rb-scroll${more ? " has-more" : ""}`} onScroll={look} tabIndex={c.options.length > 2 ? 0 : undefined} role={c.options.length > 2 ? "group" : undefined} aria-label={c.options.length > 2 ? "Options, side by side" : undefined}>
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
                    <span>
                      <Words text={o.name} />
                    </span>
                  </span>
                  <span className="rb-choose">
                    {linked && o.letter && (live || on) && (
                      <button
                        type="button"
                        className={`btn btn-sm rb-pick${on ? " is-on" : ""}`}
                        aria-pressed={on}
                        aria-label={`${on ? "Picked" : "Pick"} ${o.letter}, ${saidPlainly(o.name)}`}
                        disabled={!live}
                        title={live ? `Answers decision ${linked.n} with “${saidPlainly(linked.options.find((x) => x.letter === o.letter)!.label)}”. Nothing goes until you send.` : undefined}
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
                <span className="rb-trait" role="rowheader">
                  <Words text={t} links />
                </span>
                {c.options.map((o) => (
                  <span key={o.name} role="cell" className={`rb-cell${o.letter && picked === o.letter ? " is-on" : ""}`}>
                    {o.values[i] ? <Words text={o.values[i]} links /> : "–"}
                  </span>
                ))}
              </div>
            ),
          )}
        </div>
      </div>
    </section>
  );
}
