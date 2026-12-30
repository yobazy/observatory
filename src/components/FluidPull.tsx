// Fluid's board over the open thread: every project, workspace and what needs
// you, without leaving for Home. The thread stays as it is underneath, its
// reply, its place and the work in front; closing goes back to exactly that.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { OWN_THREAD } from "../nebula/ownThread";
import { listedProject, projectOfWorktree, useAppState } from "../nebula/store";
import type { Agent } from "../nebula/types";
import { workspaceFor } from "../nebula/workspaceStore";
import { FluidHome } from "./FluidHome";
import { useFluid } from "./FluidLayout";
import { boardAble, lowerBoard, toggleBoard, useBoardUp } from "./fluidPull";
import { useExit, type ExitSpec } from "./useExit";
import { useTopEscape } from "./useTopEscape";

const EXIT: ExitSpec = { parts: [{ sel: ":scope > *", to: { opacity: 0.4, transform: "translateY(100%)" } }, { to: { opacity: 0 } }] };

/** Mounted with the thread's pane, over what it shows. */
export function FluidPull({ agent, phone }: { agent: Agent | null | undefined; phone: boolean }) {
  const on = useFluid() && !OWN_THREAD && !phone && !!agent;
  const up = useBoardUp();
  const { view } = useAppState();
  useEffect(() => {
    if (!on) return;
    boardAble(true);
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "KeyB" || !e.metaKey || !e.shiftKey || e.altKey || e.ctrlKey) return;
      e.preventDefault();
      if (!e.repeat) toggleBoard();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      boardAble(false);
    };
  }, [on]);
  // Gone to another thread, or to a page: it was for picking that.
  useEffect(lowerBoard, [agent?.id]);
  useEffect(() => {
    if (view !== "sessions") lowerBoard();
  }, [view]);
  return on && up && view === "sessions" ? <Sheet agent={agent} /> : null;
}

function Sheet({ agent }: { agent: Agent }) {
  const s = useAppState();
  const box = useRef<HTMLDivElement>(null);
  const [opener] = useState(() => document.activeElement);
  useTopEscape(lowerBoard);
  useExit(box, "fluid-pull", EXIT);
  useLayoutEffect(() => {
    // What it covers takes no keys or clicks meanwhile.
    const under = [...box.current!.parentElement!.children].filter((el) => el !== box.current && !el.hasAttribute("inert"));
    under.forEach((el) => el.setAttribute("inert", ""));
    box.current!.querySelector<HTMLElement>(".fluid-pull")?.focus({ preventScroll: true });
    return () => {
      under.forEach((el) => el.removeAttribute("inert"));
      // Back to the reply you were in, unless you've gone somewhere else.
      requestAnimationFrame(() => document.activeElement === document.body && opener instanceof HTMLElement && opener.isConnected && opener.focus({ preventScroll: true }));
    };
  }, []);
  const project = projectOfWorktree(s, agent.worktree_id);
  return (
    <div className="fluid-pull-room" ref={box}>
      <div className="fluid-pull" role="dialog" aria-label="Board" tabIndex={-1}>
        <FluidHome at={{ project: (project && listedProject(s, project.id)) ?? "", workspace: workspaceFor(s, agent)?.id ?? "" }} />
      </div>
    </div>
  );
}
