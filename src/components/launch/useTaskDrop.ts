// Files dropped on New task's box: their paths go in the task (dropfiles.ts).
import { useEffect, type Dispatch, type SetStateAction } from "react";
import { TASK_DROP } from "../../nebula/dropfiles";
import { withDropped } from "../../nebula/taskExtras";

export function useTaskDrop(setTask: Dispatch<SetStateAction<string>>) {
  useEffect(() => {
    const onDrop = (e: Event) => setTask((t) => withDropped(t, (e as CustomEvent<string[]>).detail));
    window.addEventListener(TASK_DROP, onDrop);
    return () => window.removeEventListener(TASK_DROP, onDrop);
  }, [setTask]);
}
