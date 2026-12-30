// One group of rows (S128): a heading with its count that folds what's under
// it (Fold's motion), the fold remembered per list id, and the first few rows
// with "Show N more". Untitled, it's just the rows and "Show N more", for a
// list that has its heading already (the sidebar's Recent chip). The counting
// and the remembering are nebula/group.ts.
import { useState, type ReactNode } from "react";
import { Fold } from "./Fold";
import { RollingNumber } from "./RollingNumber";
import { cut, isFolded, moreLabel, readFolds, withFold, type Folds } from "../nebula/group";
import "../group.css";

const KEY = "observatory.groups.folded";
let folds: Folds | null = null;

function loaded(): Folds {
  if (folds === null)
    try {
      folds = readFolds(localStorage.getItem(KEY));
    } catch {
      folds = {};
    }
  return folds;
}

function remember(id: string, folded: boolean) {
  folds = withFold(loaded(), id, folded);
  try {
    localStorage.setItem(KEY, JSON.stringify(folds));
  } catch {
    // Remembering it is a nicety: it stays as you left it until the app quits.
  }
}

export interface GroupProps<T> {
  /** Which list this is, for remembering its fold: "decisions.resolved". */
  id: string;
  /** The heading; none for rows only. */
  title?: string;
  /** What the heading counts; the rows by default. */
  count?: number;
  items: readonly T[];
  /** Rows shown before "Show N more"; all of them without one. */
  limit?: number;
  /** A row that must show (the one with the keys), by its place in `items`. */
  reveal?: number;
  /** Folded until you open it (Resolved). */
  folded?: boolean;
  className?: string;
  /** Inside a <ul>: "Show N more" goes in an <li> of its own. */
  inList?: boolean;
  /** The heading's tooltip. */
  hint?: string;
  /** What its rows go by, said beside the count: "last messaged first". */
  order?: string;
  children: (shown: readonly T[]) => ReactNode;
}

export function Group<T>({ id, title, count, items, limit, reveal, folded: byDefault = false, className, inList, hint, order, children }: GroupProps<T>) {
  const [, bump] = useState(0);
  // "Show N more" lasts while the list is the same one.
  const [allFor, setAllFor] = useState<string | null>(null);
  const all = allFor === id;
  const folded = title ? isFolded(loaded(), id, byDefault) : false;
  const c = cut(items.length, limit, all, reveal);
  const toggle = () => {
    remember(id, !folded);
    bump((n) => n + 1);
  };
  const more =
    c.more > 0 || (all && limit !== undefined && items.length > limit) ? (
      <button className="link-btn group-more" onClick={() => setAllFor(all ? null : id)} title={all ? "Back to the first few" : `The other ${c.more} in this list`}>
        {all ? "Show fewer" : moreLabel(c.more)}
      </button>
    ) : null;
  const rows = (
    <>
      {children(items.slice(0, c.shown))}
      {more && (inList ? <li className="group-more-row">{more}</li> : more)}
    </>
  );
  if (!title) return rows;
  const n = count ?? items.length;
  return (
    <section className={`group${folded ? " is-folded" : ""}${className ? ` ${className}` : ""}`} aria-label={`${title}, ${n}`}>
      <h3 className="group-head" data-lane={`head:${id}`}>
        <button className="group-btn" aria-expanded={!folded} onClick={toggle} title={hint ?? (folded ? `Show ${title}` : `Fold ${title}`)}>
          <span className="group-chev" aria-hidden>
            ▸
          </span>
          {title}
          <span className="group-count">
            <span aria-hidden>·</span> <RollingNumber value={n} />
          </span>
          {order && <span className="list-order">{order}</span>}
        </button>
      </h3>
      <Fold open={!folded}>{rows}</Fold>
    </section>
  );
}
