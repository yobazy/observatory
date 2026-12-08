// The dimmed backdrop every dialog sits on. It renders on the body: opened
// from inside the sidebar's folds and sliding rows, a fixed backdrop would
// otherwise be held inside them and cropped to the task list.
import type { HTMLAttributes } from "react";
import { createPortal } from "react-dom";

export function Scrim({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return createPortal(<div className={className ? `scrim ${className}` : "scrim"} {...rest} />, document.body);
}
