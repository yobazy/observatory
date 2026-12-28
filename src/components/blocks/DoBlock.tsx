// A reply's next steps, as buttons. The reply only names them; what each does
// comes from the app (blockDo.ts), and one that may not be done is its text
// and why. A file opens, a task fills in New task, a project
// fills in Add a project, and a merge asks first.
import { useContext, useEffect, useId, useState } from "react";
import { inside, mayMerge, mergeAsk, wanted, type Act, type Merging } from "../../nebula/blockDo";
import { offerProject, offerTask } from "../../nebula/handoffLinks";
import { openPreview } from "../../nebula/preview";
import { refreshPrs } from "../../nebula/prs";
import { askToMerge, mergeAgreed } from "../../nebula/replyMerge";
import { mergeDeps } from "../../nebula/replyMergeNow";
import { flash, useStore } from "../../nebula/store";
import { resolve } from "../../nebula/termpaths";
import { ConfirmDialog, type ConfirmDialogSpec } from "../Dialogs";
import { BlockHomeContext } from "./context";

export function DoBlock({ acts }: { acts: Act[] }) {
  const { from, live } = useContext(BlockHomeContext);
  const wt = useStore((s) => s.worktrees[s.agents[from]?.worktree_id ?? ""]);
  return (
    <section className="rb rb-do" aria-label="Next steps">
      {acts.map((a) =>
        a.act === "preview" ? (
          <Preview key={`p ${a.path}`} path={a.path} root={wt?.path ?? ""} from={from} />
        ) : a.act === "task" ? (
          <Row key={`t ${a.text}`} said={a.text} press={live ? "New task…" : null} title="Opens New task with these words, for you to read and start" run={() => offerTask(from, a.text)} />
        ) : a.act === "project" ? (
          <Row
            key={`n ${a.url ?? a.name}`}
            said={a.url ?? a.name}
            press={live ? (a.url ? "Clone project…" : "New project…") : null}
            title={a.url ? "Opens Clone from URL with this address, for you to check first" : "Opens Create new project with this name, for you to check first"}
            run={() => offerProject(from, a)}
          />
        ) : (
          <Merge key={`m ${a.number}`} number={a.number} live={live} worktree={wt?.id ?? ""} />
        ),
      )}
    </section>
  );
}

/** One step: its button, or nothing to press, and what it's about. */
function Row({ press, title, run, said, why }: { press: string | null; title?: string; run?: () => void; said: string; why?: string }) {
  const about = useId();
  return (
    <div className="rb-step">
      {press && (
        <button
          type="button"
          className="btn btn-sm"
          title={title}
          aria-describedby={about}
          // ⌘↵ sends the reply or starts a task; held, it would do that next.
          onKeyDown={(e) => e.key === "Enter" && (e.metaKey || e.ctrlKey || e.repeat) && e.preventDefault()}
          onClick={run}
        >
          {press}
        </button>
      )}
      <span className="rb-step-said" id={about}>
        {said}
      </span>
      {why && <span className="rb-step-why">{why}</span>}
    </div>
  );
}

function Preview({ path, root, from }: { path: string; root: string; from: string }) {
  const [real, setReal] = useState<string | null | undefined>();
  const find = (fresh: boolean) => resolve([wanted(path, root)], root || null, fresh).then(([p]) => (inside(p, root) ? p : null));
  useEffect(() => {
    let on = true;
    void find(false).then((p) => on && setReal(p), () => on && setReal(null));
    return () => void (on = false);
  }, [path, root]);
  const open = async () => {
    // Asked again: it may be gone since, or a link to somewhere else.
    const now = await find(true).catch(() => null);
    setReal(now);
    if (now) void openPreview([now], from);
    else flash(`${path} isn't in this thread's checkout any more`);
  };
  return <Row said={path} press={real ? "Open" : null} title={real ? `Open ${real}` : undefined} run={() => void open()} why={real === null ? "Not a file in this thread's checkout" : undefined} />;
}

function Merge({ number, live, worktree }: { number: number; live: boolean; worktree: string }) {
  const [ask, setAsk] = useState<ConfirmDialogSpec | null>(null);
  const [looking, setLooking] = useState(false);
  const may = useStore((s) => mayMerge(number, s.worktrees[worktree], s.prs[worktree]), same);
  useEffect(() => void (worktree && live && refreshPrs([worktree], 30_000)), [worktree, live]);
  const press = async () => {
    setLooking(true);
    try {
      const p = await askToMerge(mergeDeps(worktree, number));
      const { title, said, about } = mergeAsk(p);
      const message = (
        <>
          {said.map((s, i) => (typeof s === "string" ? s : <code key={i}>{s.name}</code>))}
          <span className="dialog-about">{about}</span>
        </>
      );
      setAsk({ kind: "confirm", title, message, confirm: `Merge #${number}`, safe: true, onConfirm: () => merge(p) });
    } catch (e) {
      flash(e instanceof Error ? e.message : String(e), 6000);
    } finally {
      setLooking(false);
    }
  };
  const merge = async (p: Merging) => {
    const how = await mergeAgreed(p, mergeDeps(worktree, number));
    flash(`Merged #${number} (${how})`);
  };
  return (
    <>
      <Row
        said={`Pull request #${number}`}
        press={live && may.ok ? (looking ? "Checking…" : "Merge…") : null}
        title="Asks first, with what it merges and where"
        run={() => !looking && void press()}
        why={may.ok ? undefined : may.why}
      />
      {ask && <ConfirmDialog d={ask} onClose={() => setAsk(null)} />}
    </>
  );
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
