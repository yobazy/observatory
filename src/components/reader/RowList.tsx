// The thread's rows in the column. A finished turn's work that is folding
// away while you watch (useTurnLeave.ts) is drawn a moment longer, inside a
// fold that fades it and then closes its room. The turn under way's earlier
// runs of steps read as one line over its latest (EarlierSteps.tsx). Each
// row starts open as far as the Read view's level says (readDetail.ts).
import type { Entry } from "../../nebula/transcript";
import type { ReadOpens } from "../../nebula/readDetail";
import { EntryRow, type RowProps } from "./ReaderRows";
import { EarlierStepsLine, type StepFold } from "./EarlierSteps";

export function RowList({
  shown,
  leaving,
  rowOf,
  fold,
  opens,
}: {
  shown: Entry[];
  leaving: ReadonlySet<number>;
  rowOf: (e: Entry) => RowProps;
  fold: StepFold | null;
  opens: ReadOpens;
}) {
  const row = (e: Entry) => [
    e.n === fold?.at && <EarlierStepsLine key={`earlier-${e.n}`} fold={fold} />,
    <EntryRow key={e.n} {...rowOf(e)} detail={opens} />,
  ];
  const out: React.ReactNode[] = [];
  for (let i = 0; i < shown.length; ) {
    const e = shown[i];
    if (!leaving.has(e.n)) {
      out.push(...row(e));
      i++;
      continue;
    }
    let j = i;
    while (j < shown.length && leaving.has(shown[j].n)) j++;
    out.push(
      <div key={`leave-${e.n}`} className="rd-leave" aria-hidden inert>
        <div className="rd-leave-in">{shown.slice(i, j).flatMap(row)}</div>
      </div>,
    );
    i = j;
  }
  return <>{out}</>;
}
