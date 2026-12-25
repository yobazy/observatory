// Later: when the question should come back to Home. It stays in Decisions.
import { useState } from "react";
import { laterChoices } from "../../nebula/home/later";
import { ContextMenu } from "../Menu";

export function LaterButton({ onLater, disabled }: { onLater: (until: string) => void; disabled?: boolean }) {
  const [at, setAt] = useState<DOMRect | null>(null);
  return (
    <>
      <button className="btn" disabled={disabled} aria-haspopup="menu" aria-expanded={!!at} onClick={(e) => setAt(e.currentTarget.getBoundingClientRect())} title="Off Home until then, with what you picked and wrote. Nothing is sent, and it stays in Decisions">
        Later
      </button>
      {at && <ContextMenu label="Bring it back" x={at.left} y={at.bottom + 4} onClose={() => setAt(null)} items={laterChoices(new Date()).map((c) => ({ label: c.label, run: () => onLater(c.until) }))} />}
    </>
  );
}
