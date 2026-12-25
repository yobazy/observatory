// The band's offer (S187): one button for the view the thread is on now
// (viewOffer.ts). Nothing opens until it's clicked, and it has the same room
// whatever it says, or with nothing to say, so nothing beside it moves.
import { useEffect, useRef, useState } from "react";
import { changedFiles } from "../nebula/git";
import { toggleInspectorTab, useInspector } from "../nebula/inspectorStore";
import { openDevServer } from "../nebula/browser";
import { openFileAt } from "../nebula/preview";
import { liveUrls, portOf } from "../nebula/serving";
import { useAppState } from "../nebula/store";
import type { Agent } from "../nebula/types";
import { offerOf, shownOffer, STILL_MS, type Offer, type OfferKind } from "../nebula/viewOffer";
import { useDoing } from "../nebula/viewOfferStore";
import "./viewOffer.css";

const BUSY = ["keydown", "wheel", "pointerdown", "touchmove"] as const;

/** Whether you're at something: true from a key, click or scroll until
 *  STILL_MS after the last. */
function useBusy(): boolean {
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let timer = 0;
    const at = () => {
      setBusy(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setBusy(false), STILL_MS);
    };
    BUSY.forEach((e) => window.addEventListener(e, at, { capture: true, passive: true }));
    return () => {
      window.clearTimeout(timer);
      BUSY.forEach((e) => window.removeEventListener(e, at, { capture: true }));
    };
  }, []);
  return busy;
}

export function ViewOffer({ agent, onBrowser }: { agent: Agent; onBrowser: () => void }) {
  const state = useAppState();
  const inspector = useInspector();
  const wt = state.worktrees[agent.worktree_id];
  const git = state.git[agent.worktree_id];
  const known = git && !("error" in git) ? git : null;
  const pr = state.prs[agent.worktree_id];
  const urls = liveUrls(state, agent.id);
  const next = offerOf({
    status: agent.status,
    doing: useDoing(agent.id),
    files: known ? changedFiles(known) : 0,
    ahead: !!known && !wt?.is_main && (known.baseAhead ?? 0) > 0,
    pr: pr?.kind === "found" && (pr.pr.state === "open" || pr.pr.state === "draft") ? pr.pr.number : null,
    serving: urls.length > 0,
  });
  const busy = useBusy();
  const [over, setOver] = useState(false);
  const [focused, setFocused] = useState(false);
  const was = useRef<{ thread: string; offer: Offer | null } | null>(null);
  const offer = shownOffer(was.current, agent.id, next, busy || over || focused);
  useEffect(() => void (was.current = { thread: agent.id, offer }));

  const tab = offer?.kind === "changes" || offer?.kind === "pr" ? offer.kind : null;
  const on = !!tab && inspector.open && inspector.tab === tab;
  const open = (e: { metaKey: boolean; ctrlKey: boolean }) => {
    if (!offer) return;
    if (tab) return toggleInspectorTab(tab);
    if (offer.kind === "preview") {
      const url = urls.find((u) => String(portOf(u)) === offer.port) ?? urls[0];
      if (!url) return;
      onBrowser();
      return openDevServer(url, agent.id);
    }
    // On whichever machine the thread is (preview.ts).
    const path = offer.path!;
    openFileAt(e, path.startsWith("/") || !wt ? path : `${wt.path}/${path}`, undefined, agent.id);
  };
  return (
    <span
      className="view-offer"
      onPointerEnter={() => setOver(true)}
      onPointerLeave={() => setOver(false)}
      onFocus={(e) => e.target.matches(":focus-visible") && setFocused(true)}
      onBlur={() => setFocused(false)}
    >
      {offer && (
        <button type="button" className={`view-offer-btn${on ? " is-on" : ""}`} aria-pressed={tab ? on : undefined} aria-label={`${offer.label}. ${offer.why}${on ? "" : ` ${offer.act}`}`} title={`${offer.why} ${on ? offer.act.replace("Show", "Hide") : offer.act}`} onClick={open}>
          <Glyph kind={offer.kind} />
          <span className="view-offer-word">{offer.label}</span>
        </button>
      )}
    </span>
  );
}

const PATHS: Record<OfferKind, string> = {
  changes: "M8 3v6M5 6h6M5 12.5h6",
  preview: "M2.25 3.25h11.5v9.5H2.25zM2.25 6.25h11.5",
  pr: "M4.5 5.5v7M4.5 3.5a1 1 0 1 0 0 2 1 1 0 0 0 0-2zM11.5 12.5V7a2 2 0 0 0-2-2H8M11.5 10.5a1 1 0 1 0 0 2 1 1 0 0 0 0-2z",
  file: "M4 2.25h5l3 3v8.5H4zM9 2.25v3h3",
};

function Glyph({ kind }: { kind: OfferKind }) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={PATHS[kind]} />
    </svg>
  );
}
