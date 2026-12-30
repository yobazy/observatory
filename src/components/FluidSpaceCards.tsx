// What each thing looks like on the open board: enough of the real thing to
// work from, and the whole of it a click away.
import { useContext } from "react";
import type { Size } from "../nebula/openBoard";
import type { Work } from "../nebula/fluidWork";
import type { Todo } from "../nebula/readerTodos";
import { siteItem, type WorkspaceItem } from "../nebula/workspaceItems";
import type { Agent } from "../nebula/types";
import { harnessLabel } from "../nebula/status";
import { listAge } from "../nebula/listAge";
import { previewUrl } from "../nebula/preview";
import { FluidArt } from "./FluidArt";
import { FluidDoing } from "./FluidDoing";
import { InView } from "./FluidSpace";
import { PreviewImage } from "./PreviewImage";
import { useShowable } from "./ReaderAttach";
import { StateWord, UnreadDot } from "./StateWord";

const ROWS = 7;
export const THREAD: Size = { w: 196, h: 196 };
export const OBJECT: Size = { w: 180, h: 168 };
export const listSize = (rows: number): Size => ({ w: 290, h: 78 + Math.min(ROWS + 1, Math.max(1, rows)) * 25 });

/** The steps of a plan or a list, as one kind of row. */
export function stepsOf(w: Work): Todo[] | undefined {
  if (w.tasks) return w.tasks;
  const b = w.part?.block;
  return b?.kind === "checklist" ? b.items.map((i) => ({ content: i.text, status: i.state === "done" ? "completed" : i.state === "skipped" ? "completed" : "pending" })) : undefined;
}

export function sizeOf(w: Work): Size {
  const steps = stepsOf(w);
  if (steps) return listSize(steps.length);
  if (w.kind === "picture") return w.paths!.length > 1 ? { w: 380, h: 262 } : { w: 320, h: 240 };
  if (w.kind === "changes") return listSize(w.files!.length);
  if (w.part?.block.kind === "compare") return listSize(w.part.block.options.length);
  if (w.kind === "reply") return { w: 290, h: 190 };
  return OBJECT;
}

export function ListCard({ title, from, steps, age }: { title: string; from?: string; steps: Todo[]; age?: string }) {
  const done = steps.filter((t) => t.status === "completed").length;
  // From just before the step it's on, when they don't all fit.
  const at = steps.findIndex((t) => t.status !== "completed");
  const start = steps.length <= ROWS + 1 ? 0 : Math.max(0, Math.min(steps.length - ROWS, (at < 0 ? steps.length : at) - 1));
  const rows = steps.length <= ROWS + 1 ? steps : steps.slice(start, start + ROWS);
  return (
    <span className="fo-sheet">
      <strong>{title}</strong>
      <small>{done} of {steps.length} done{age ? " · " + age : ""}{from ? " · " + from : ""}</small>
      {rows.map((t, i) => <span className="fo-row" key={i} data-status={t.status}><i aria-hidden="true">{t.status === "completed" ? "✓" : t.status === "in_progress" ? "◉" : "○"}</i>{t.content}</span>)}
      {steps.length > rows.length && <span className="fo-row">{steps.length - rows.length} more</span>}
    </span>
  );
}

function Pictures({ w, from, root }: { w: Work; from: string; root: string }) {
  const shown = useShowable(w.paths!.slice(0, 4), from, root);
  return (
    <span className="fo-pics" data-n={Math.min(4, w.paths!.length)}>
      {shown.length ? shown.map((p) => (
        <span key={p.path}>
          <PreviewImage src={previewUrl(p.file.path, 0, false, p.file.machine)} alt="" />
          <small>{w.captions?.[w.paths!.indexOf(p.path)]}</small>
        </span>
      )) : <FluidArt name="Photo" />}
      {w.paths!.length > 4 && <em>+{w.paths!.length - 4}</em>}
    </span>
  );
}

export function ObjectCard({ name, line, art, item }: { name: string; line: string; art?: string; item?: WorkspaceItem }) {
  return <span className="fo-object"><FluidArt name={art ?? name} item={item} /><strong>{name}</strong><small>{line}</small></span>;
}

export function ThreadCard({ agent, here, lead }: { agent: Agent; here: boolean; lead: boolean }) {
  return (
    <span className="fo-object">
      <FluidArt name={agent.name} />
      <strong>{agent.name}</strong>
      <small><UnreadDot agent={agent} />{lead && "Lead · "}<StateWord agent={agent} /> · {here ? "In chat" : harnessLabel(agent)}</small>
      <FluidDoing agent={agent} inView={useContext(InView)} />
    </span>
  );
}

export function WorkCard({ w, from, root, by, final = false }: { w: Work; from: string; root: string; by?: string; final?: boolean }) {
  const steps = stepsOf(w);
  const block = w.part?.block;
  if (steps) return <ListCard title={w.title} from={by} steps={steps} age={listAge(w.source?.at, final)} />;
  if (w.kind === "picture") return <Pictures w={w} from={from} root={root} />;
  if (w.kind === "changes" || block?.kind === "compare") {
    const rows = w.files?.map((f) => f.path.split("/").pop()!) ?? (block?.kind === "compare" ? block.options.map((o) => (o.letter ? o.letter + " · " : "") + o.name) : []);
    return (
      <span className="fo-sheet">
        <strong>{w.title}</strong>
        <small>{(w.files ? "Changes" : "Options") + (by ? " · " + by : "")}</small>
        {rows.slice(0, rows.length > ROWS + 1 ? ROWS : ROWS + 1).map((r, i) => <span className="fo-row" key={i}>{r}</span>)}
        {rows.length > ROWS + 1 && <span className="fo-row">{rows.length - ROWS} more</span>}
      </span>
    );
  }
  if (w.kind === "reply") return <span className="fo-sheet"><strong>{w.title}</strong><small>Reply{by ? " · " + by : ""}</small><span className="fo-words">{w.source!.text.replace(/[*_`#>]/g, "").trim().slice(w.title.length, 420)}</span></span>;
  const line = w.kind === "site" ? "Website" : w.kind === "movie" ? "Video" : block?.kind === "chart" ? "Chart" : block?.kind === "form" ? "Form" : "Next steps";
  return <ObjectCard name={w.title} line={line + (by ? " · " + by : "")} art={w.kind === "movie" ? "Film" : undefined} item={w.url ? siteItem(w.url) ?? undefined : undefined} />;
}

export const NotesCard = ({ note }: { note: string }) => <span className="fo-sheet is-note"><strong>Notes</strong><span className="fo-words">{note.slice(0, 420)}</span></span>;
