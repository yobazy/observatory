// Failed pipeline runs on the desktop (S146), over pipelineFailures.ts: the
// rows from the n8n instance's last read less what you dismissed (kept in
// localStorage, like queue.ts), and a Mac notification for each new
// failure. A banner's click only brings the app forward on macOS, so the
// next time the window comes forward after one, the Inbox opens on its row.
// The web build (S148) keeps the dismissals on the serve instead, beside
// its n8n, so the phone's web view and the iPhone app agree; the serve
// pushes its failures itself, so the page doesn't notify.
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { IS_WEB } from "../web/platform";
import { firstInstance, getN8n, onN8n, useN8n, type N8nState } from "./n8nLoad";
import { dismiss, needsYou, readDismissed, sinceFor, toNotify, type Dismissed, type PipelineFailure } from "./pipelineFailures";
import { isQuietNow } from "./quiet";
import { notify } from "./notify";
import { setSidebarPrefs } from "./sidebarLayout";
import { setState } from "./store";
import type { N8nSnapshot } from "./n8nTypes";

const KEY = "observatory.pipelineDismissed";

let dismissed: Dismissed = (() => {
  if (IS_WEB) return {};
  try {
    return readDismissed(localStorage.getItem(KEY));
  } catch {
    return {};
  }
})();
const subs = new Set<() => void>();
const ping = () => subs.forEach((f) => f());
const onChange = (f: () => void) => {
  subs.add(f);
  return () => subs.delete(f);
};

function keep(d: Dismissed) {
  dismissed = d;
  ping();
}

/** Hide a workflow's row until it fails again after `latestFailedId`. */
export function dismissFailure(workflowId: string, latestFailedId: string) {
  keep(dismiss(dismissed, workflowId, latestFailedId));
  if (IS_WEB) {
    const inst = firstInstance(getN8n());
    if (inst)
      void invoke<unknown>("n8n_dismiss", { id: inst.id, workflowId, executionId: latestFailedId }).then(
        (d) => keep(readDismissed(JSON.stringify(d))),
        () => undefined,
      );
    return;
  }
  try {
    localStorage.setItem(KEY, JSON.stringify(dismissed));
  } catch {
    // Without storage it's dismissed until the app quits.
  }
}

/** The web build: what the serve has dismissed, read again with each read
 *  of n8n, so a dismissal on the iPhone app shows here too. */
function useServeDismissed() {
  useEffect(() => {
    if (!IS_WEB) return;
    let asked = "";
    const hear = () => {
      const inst = firstInstance(getN8n());
      if (!inst) return;
      const at = `${inst.id}@${getN8n().snapshots[inst.id]?.checkedAt ?? 0}`;
      if (at === asked) return;
      asked = at;
      void invoke<unknown>("n8n_dismissed", { id: inst.id }).then(
        (d) => keep(readDismissed(JSON.stringify(d))),
        () => undefined,
      );
    };
    hear();
    return onN8n(hear);
  }, []);
}

export interface Failures {
  /** The instance's address, for links into its editor. */
  base: string;
  rows: PipelineFailure[];
}

const NONE: Failures = { base: "", rows: [] };

function failuresOf(n8n: N8nState, d: Dismissed): Failures {
  const inst = firstInstance(n8n);
  if (!inst) return NONE;
  return { base: inst.baseUrl, rows: needsYou(n8n.snapshots[inst.id], d, sinceFor(inst.addedAt)) };
}

/** The failing pipelines that need you, for the Inbox, the counts and the
 *  status bar. */
export function usePipelineFailures(): Failures {
  const n8n = useN8n();
  const d = useSyncExternalStore(onChange, () => dismissed);
  return useMemo(() => failuresOf(n8n, d), [n8n, d]);
}

/* ---------- opening the Inbox on a row ---------- */

let focused: string | null = null;

export const useFocusedFailure = () =>
  useSyncExternalStore(
    onChange,
    () => focused,
  );

/** The Inbox, on this workflow's row. */
export function openInboxOn(workflowId: string) {
  setSidebarPrefs({ page: "inbox" });
  setState({ view: "sessions" });
  focused = workflowId;
  ping();
}

export function clearFocused() {
  if (focused === null) return;
  focused = null;
  ping();
}

/** How long after a banner coming forward counts as its click. */
const CLICK_WINDOW_MS = 10 * 60_000;

/** Mount once: notifies each new failure, and opens the Inbox on it when
 *  the app is brought forward after its banner. */
export function usePipelineNotices() {
  useServeDismissed();
  useEffect(() => {
    if (IS_WEB) return;
    const seen: Record<string, N8nSnapshot> = {};
    let banner: { workflowId: string; until: number } | null = null;
    const hear = () => {
      const { snapshots } = getN8n();
      for (const next of Object.values(snapshots)) {
        const prev = seen[next.id];
        if (prev === next) continue;
        seen[next.id] = next;
        const notices = toNotify(prev, next, Date.now(), isQuietNow());
        for (const n of notices) void notify(n.title, n.body);
        // The newest of them is the one the window opens on.
        if (notices.length && !document.hasFocus()) banner = { workflowId: notices[0].workflowId, until: Date.now() + CLICK_WINDOW_MS };
      }
      for (const id of Object.keys(seen)) if (!snapshots[id]) delete seen[id];
    };
    const forward = () => {
      if (banner && Date.now() < banner.until) openInboxOn(banner.workflowId);
      banner = null;
    };
    hear();
    const off = onN8n(hear);
    window.addEventListener("focus", forward);
    return () => {
      off();
      window.removeEventListener("focus", forward);
    };
  }, []);
}
