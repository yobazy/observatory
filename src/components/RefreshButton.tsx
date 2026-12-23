/** Refresh in a page's head. While it reads, a press does nothing, but it
 *  isn't disabled: that would take the keys off it. */
export function RefreshButton({ busy, says, onClick, title }: { busy: boolean; /** While it reads: "Reading…". */ says: string; onClick: () => void; title?: string }) {
  return (
    <button className="btn btn-sm" aria-disabled={busy || undefined} aria-busy={busy} onClick={() => !busy && onClick()} title={title}>
      {busy ? says : "Refresh"}
    </button>
  );
}
