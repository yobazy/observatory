// New task's draft: what's typed is kept for its project as you type, so a
// box that goes any way but starting (Esc, another dialog taking its place,
// a reload) opens with it next time. Only a box of your own words (`owns`):
// a duplicate, a hand-over, a move or an idea neither keeps its text nor
// clears the draft you left.
import { useEffect, useRef } from "react";
import { keepDraft } from "../nebula/taskExtras";

const PAUSE_MS = 300;

export function useTaskDraft(owns: boolean, projectId: string | null, task: string) {
  /** The project whose draft this text is. */
  const at = useRef(projectId);
  const spent = useRef(false);
  const keep = () => {
    if (!owns || !projectId || spent.current) return;
    if (!task.trim() && at.current !== projectId) return;
    if (at.current && at.current !== projectId) keepDraft(at.current, "");
    keepDraft(projectId, task);
    at.current = projectId;
  };
  const latest = useRef(keep);
  latest.current = keep;
  useEffect(() => {
    const t = setTimeout(() => latest.current(), PAUSE_MS);
    return () => clearTimeout(t);
  }, [projectId, task]);
  useEffect(() => () => latest.current(), []);
  return {
    /** The words went somewhere (started, Dispatch, Ideas): forget them. `more`: the box stays up for another. */
    used(more = false) {
      if (owns && at.current) keepDraft(at.current, "");
      spent.current = !more;
    },
  };
}
