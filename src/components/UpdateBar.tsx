// The bar under something being updated (Observatory in UpdateCard.tsx, an
// agent CLI in AgentCliUpdate.tsx): filled to `percent`, or a band sweeping
// across while nobody has said how far along it is.
import "./updateCard.css";

export function UpdateBar({ percent, label }: { percent: number | null; label: string }) {
  return (
    <div className="update-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent ?? undefined} aria-label={label}>
      <span
        className={percent == null ? "update-progress-fill is-unknown" : "update-progress-fill"}
        style={percent == null ? undefined : { transform: `scaleX(${percent / 100})` }}
      />
    </div>
  );
}
