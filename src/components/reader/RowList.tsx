// The thread's rows in the column. A finished turn's work that is folding
// away while you watch (useTurnLeave.ts) is drawn a moment longer, inside a
// fold that fades it and then closes its room.
import type { Entry } from "../../nebula/transcript";
import { EntryRow, type RowProps } from "./ReaderRows";

export function RowList({ shown, leaving, rowOf }: { shown: Entry[]; leaving: ReadonlySet<number>; rowOf: (e: Entry) => RowProps }) {
  const out: React.ReactNode[] = [];
  for (let i = 0; i < shown.length; ) {
    const e = shown[i];
    if (!leaving.has(e.n)) {
      out.push(<EntryRow key={e.n} {...rowOf(e)} />);
      i++;
      continue;
    }
    let j = i;
    while (j < shown.length && leaving.has(shown[j].n)) j++;
    out.push(
      <div key={`leave-${e.n}`} className="rd-leave" aria-hidden inert>
        <div className="rd-leave-in">
          {shown.slice(i, j).map((x) => (
            <EntryRow key={x.n} {...rowOf(x)} />
          ))}
        </div>
      </div>,
    );
    i = j;
  }
  return <>{out}</>;
}
