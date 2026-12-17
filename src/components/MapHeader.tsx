import { LABEL } from "./MapSide";

export function MapHeader({ waitingCount, details, locked, onNext, onToggleDetails, onGrid, onExit }: {
  waitingCount: number;
  details: boolean;
  locked: boolean;
  onNext(): void;
  onToggleDetails(): void;
  onGrid(): void;
  onExit(): void;
}) {
  return (
    <header className="pane-head top-band map-head" data-tauri-drag-region>
      <div className="pane-title" data-tauri-drag-region>
        <h2 className="pane-name">Map</h2>
        <span className="pane-meta map-legend">
          {(["waiting", "running", "done", "idle"] as const).map((k) => (
            <span key={k}>
              <i className={`map-key st-${k}`} aria-hidden />
              {LABEL[k]}
            </span>
          ))}
          <span>
            <i className="map-key-talk" aria-hidden />
            Talking now
          </span>
        </span>
      </div>
      <div className="pane-actions">
        <button
          className="btn map-next"
          onClick={onNext}
          title="Select each star waiting on you in turn"
        >
          Next waiting · {waitingCount}
        </button>
        <button
          className="btn"
          aria-expanded={details || locked}
          aria-controls="map-details"
          disabled={locked}
          onClick={onToggleDetails}
        >
          Details
        </button>
        <button className="btn" onClick={onGrid} title="Up to four terminals at once (⌘G)">
          Grid
        </button>
        <button className="btn" onClick={onExit} title="Back to one terminal (⇧⌘G)">
          Single view
        </button>
      </div>
    </header>
  );
}
