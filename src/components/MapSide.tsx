// The map's side panel (MapView): the selected star's facts and what you
// can do with it, and the lines the hover card shares with it.
import { getState } from "../nebula/store";
import type { Lineage } from "../nebula/lineage";
import type { Star, StarState } from "../nebula/map";
import type { Agent } from "../nebula/types";

export const LABEL: Record<StarState, string> = { waiting: "Waiting on you", running: "Working", done: "Done", idle: "Idle" };

export function startedByLine(l: Lineage | undefined, name: (id: string) => string): string {
  if (!l) return "you";
  if (l.startedBy === "you") return "you";
  if (l.startedBy === "automation") return `automation ${l.by ?? ""}`.trim();
  if (l.startedBy === "top") return l.by ? `${name(l.by)} (top lead)` : "the top lead";
  if (l.startedBy === "thread") return l.by ? `thread ${name(l.by)}` : "a thread";
  return l.by ? name(l.by) : "a lead";
}

/** The line under a star's name: where it is and what it is. */
export function whereLine(star: Star, projectName: string, branch: string | null): string {
  if (star.kind === "top") return "All projects · top lead";
  if (star.placeholder) return "No lead running in this project";
  return `${projectName}${star.kind === "lead" ? " · project lead" : branch ? ` on ${branch}` : " · task thread"}`;
}

export function SidePanel({
  star,
  agent,
  lineage,
  reportsTo,
  name,
  where,
  onPick,
  onOpen,
  onHandOff,
  onStop,
  onStartHere,
}: {
  star: Star;
  agent: Agent | undefined;
  lineage: Readonly<Record<string, Lineage>>;
  reportsTo: string;
  name: (id: string) => string;
  where: string;
  onPick: (id: string) => void;
  onOpen: () => void;
  onHandOff: () => void;
  onStop: () => void;
  onStartHere: () => void;
}) {
  const started = Object.values(lineage)
    .filter((l) => l.parent === star.id)
    .map((l) => l.id)
    .filter((id) => {
      const a = getState().agents[id];
      return a && !a.archived;
    });
  return (
    <>
      <div className={`map-side-head st-${star.state}${star.placeholder ? " is-placeholder" : ""}`}>
        <span className="map-side-dot" aria-hidden />
        <div className="map-side-name">
          <h3>{star.name}</h3>
          <div>{where}</div>
        </div>
        {!star.placeholder && <span className="map-chip">{LABEL[star.state]}</span>}
      </div>
      {!star.placeholder && (
        <dl className="map-facts">
          <dt>Started by</dt>
          <dd>{star.kind === "thread" ? startedByLine(lineage[star.id], name) : "you"}</dd>
          <dt>Reports to</dt>
          <dd>{reportsTo}</dd>
          <dt>Started</dt>
          <dd>
            {started.length
              ? started.map((id, i) => (
                  <span key={id}>
                    {i > 0 && ", "}
                    <button type="button" className="map-link" onClick={() => onPick(id)}>
                      {name(id)}
                    </button>
                  </span>
                ))
              : "nothing yet"}
          </dd>
        </dl>
      )}
      <div className="map-side-actions">
        {agent && (
          <button className="btn" onClick={onOpen} title="Leave the map and open it">
            Open in project view
          </button>
        )}
        {star.kind === "thread" && (
          <>
            <button className="btn map-btn-talk" onClick={onHandOff} title="Then click the lead in another project to hand it to">
              Hand off…
            </button>
            <button
              className="btn"
              onClick={onStop}
              disabled={agent?.status !== "running"}
              title={agent?.status === "running" ? "Stop the turn under way" : "It isn't working on anything to stop"}
            >
              Stop
            </button>
            <span className="map-hint">or drag it on the map</span>
          </>
        )}
        {star.kind === "lead" && (
          <>
            <button className="btn" onClick={onStartHere}>
              Start a task here
            </button>
            <span className="map-hint">or drag New task onto it</span>
          </>
        )}
      </div>
    </>
  );
}
