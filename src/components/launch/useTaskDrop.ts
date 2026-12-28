// Files dropped on New task's or Home's box, pasted in it or picked from its
// +: their paths go in the task (dropfiles.ts).
import { useEffect } from "react";
import { TASK_DROP } from "../../nebula/dropfiles";
import { withDropped } from "../../nebula/taskExtras";

export function useTaskDrop(setTask: (next: (task: string) => string) => void) {
  useEffect(() => {
    const onDrop = (e: Event) => setTask((t) => withDropped(t, (e as CustomEvent<string[]>).detail));
    window.addEventListener(TASK_DROP, onDrop);
    return () => window.removeEventListener(TASK_DROP, onDrop);
  }, [setTask]);
}
