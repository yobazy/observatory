import { useRef } from "react";
import { POP_EXIT, useExit } from "../useExit";

/** Over the top of the thread after a jump: back to where you were reading. */
export function BackToPlace({ onBack, onStay }: { onBack: () => void; onStay: () => void }) {
  const pill = useRef<HTMLDivElement>(null);
  useExit(pill, "back-to-place", POP_EXIT);
  return (
    <div className="rd-back" ref={pill}>
      <button onClick={onBack}>Back to my place</button>
      <button onClick={onStay} aria-label="Stay here" title="Stay here">
        ×
      </button>
    </div>
  );
}
