/** Over the top of the thread after a jump: back to where you were reading. */
export function BackToPlace({ onBack, onStay }: { onBack: () => void; onStay: () => void }) {
  return (
    <div className="rd-back">
      <button onClick={onBack}>Back to my place</button>
      <button onClick={onStay} aria-label="Stay here" title="Stay here">
        ×
      </button>
    </div>
  );
}
