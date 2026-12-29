import { useState, type CSSProperties } from "react";
import type { Work } from "../nebula/fluidWork";
import { baseName, openPreview, previewUrl, useRev } from "../nebula/preview";
import { useShown, type Showable } from "./ReaderAttach";
import { PreviewImage } from "./PreviewImage";
import { Videos } from "./reader/Media";

type Props = { item: Work; from: string; root: string; put: (text: string) => void };

function Picture({ p, alt, still }: { p: Showable; alt: string; still?: boolean }) {
  const [rev] = useRev(still ? undefined : p.file);
  return <PreviewImage src={previewUrl(p.file.path, rev, false, p.file.machine)} alt={alt} />;
}

export function FluidMedia({ item, from, root, put }: Props) {
  const paths = item.paths!;
  const { ready, settled } = useShown(paths, from, root);
  const [chosen, choose] = useState(0);
  const [other, compare] = useState<number | null>(null);
  const [split, move] = useState(50);
  const [sequence, order] = useState(paths);
  const loaded = sequence.flatMap((path) => ready.filter((p) => p.path === path));
  const active = loaded[chosen] ?? loaded[0];
  const second = other !== null && loaded[other] !== active ? loaded[other] : null;
  const caption = (p: Showable) => item.captions?.[paths.indexOf(p.path)] || baseName(p.path);
  const video = item.kind === "movie";
  if (!active)
    return (
      <div className="fs-empty">
        {settled ? "Unavailable on this machine" : "Opening…"}
        <small>{paths.join(" · ")}</small>
      </div>
    );
  function select(i: number) {
    if (i === other) compare(chosen);
    choose(i);
  }
  function nextOther() {
    if (other === null) return;
    const next = (other + 1) % loaded.length;
    compare(next === chosen ? (next + 1) % loaded.length : next);
  }
  function shift(by: number) {
    const next = loaded.map((p) => p.path);
    [next[chosen], next[chosen + by]] = [next[chosen + by], next[chosen]];
    order(next.concat(paths.filter((p) => !next.includes(p))));
    choose(chosen + by);
  }
  return (
    <div className="fs-media">
      <div className="fs-proof" style={{ "--split": split + "%" } as CSSProperties}>
        {video ? (
          <Videos paths={[active.file.path]} from={from} />
        ) : (
          <>
            <Picture p={active} alt={caption(active)} />
            {second && (
              <>
                <div className="fs-layer">
                  <Picture p={second} alt={caption(second)} />
                </div>
                <span className="fs-rule" />
                <input type="range" aria-label="Reveal the other image" value={split} onChange={(e) => move(+e.currentTarget.value)} />
              </>
            )}
          </>
        )}
      </div>
      {loaded.length > 1 && (
        <div className="fs-frames">
          {loaded.map((p, i) => (
            <button key={p.path} title={p.path} aria-pressed={p === active} data-other={p === second} onClick={() => select(i)}>
              {!video && <Picture p={p} alt="" still />}
              <span>{caption(p)}</span>
            </button>
          ))}
        </div>
      )}
      <div className="fs-actions">
        {!video && loaded.length > 1 && (
          <button onClick={() => compare(second ? null : (chosen + 1) % loaded.length)}>{second ? "End comparison" : "Compare"}</button>
        )}
        {second && loaded.length > 2 && <button onClick={nextOther}>Change other</button>}
        {video && loaded.length > 1 && (
          <>
            <button disabled={chosen === 0} onClick={() => shift(-1)}>
              Move earlier
            </button>
            <button disabled={chosen >= loaded.length - 1} onClick={() => shift(1)}>
              Move later
            </button>
            <button onClick={() => put("Use this sequence:\n" + loaded.map((p, i) => i + 1 + ". " + p.path).join("\n"))}>Draft order</button>
          </>
        )}
        <button onClick={() => void openPreview([active.file.path], from)}>Open</button>
        <button
          className="fs-primary"
          onClick={(e) => {
            const t = e.currentTarget.closest(".fs-media")?.querySelector("video")?.currentTime;
            put(video ? "At " + (t ?? 0).toFixed(1) + "s in " + active.path + ", " : "Use “" + caption(active) + "” (" + active.path + ").");
          }}
        >
          {video ? "Comment at playhead" : "Use in reply"}
        </button>
      </div>
    </div>
  );
}
