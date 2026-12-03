// The pop-out mini board's page (miniBoard.ts): three lanes of cards the
// main window sends, each opening its thread there when clicked. In the
// browser preview it shows mock cards, for the look.
import { useEffect, useState } from "react";
import { emitTo, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { BOUNDS_KEY, LANES, projectBoard, type Board, type BoardCard, type Lane } from "../nebula/miniBoard";
import { relativeTime } from "../nebula/status";
import { look, type Look } from "../nebula/statusShape";
import { useTheme } from "../nebula/theme";
import { StatusDot } from "./StatusDot";

/** Each lane's cards carry the shape their threads show in the main window. */
const LANE_LOOK: Record<Lane, Look> = { needs: look("question"), working: look("spinner"), done: look("done") };

const TAURI = "__TAURI_INTERNALS__" in globalThis;

/** Cards for the preview, so the board can be seen without the app. */
function mockBoard(now: number): Board {
  const at = (m: number) => now - m * 60_000;
  return projectBoard(
    [
      { id: "1", name: "Stripe webhooks", project: "storefront", status: "needs_feedback", status_changed_at: at(3), unseen: true, archived: false, line: "Run npm test in the webhooks package?", reason: "needs permission" },
      { id: "2", name: "Search facets", project: "storefront", status: "needs_feedback", status_changed_at: at(12), unseen: true, archived: false, line: "Which index should facets read from?", reason: "has a question" },
      { id: "3", name: "Cart sync", project: "storefront", status: "running", status_changed_at: at(1), unseen: false, archived: false, line: "Editing src/cart/sync.ts" },
      { id: "4", name: "Release notes", project: "docs-site", status: "running", status_changed_at: at(8), unseen: false, archived: false, line: "Reading the changelog since v2.3" },
      { id: "5", name: "Fix login redirect", project: "dashboard", status: "finished", status_changed_at: at(20), unseen: true, archived: false, line: "Done: fixed the loop on expired sessions; PR #41" },
    ],
    now,
  );
}

function Card({ card, lane }: { card: BoardCard; lane: Lane }) {
  return (
    <button
      className={`mb-card is-${lane}`}
      onClick={() => void (TAURI ? emitTo("main", "board://open", { agentId: card.id }) : undefined)}
      title={`Open ${card.thread} in the main window`}
    >
      <span className="mb-card-top">
        <span className="mb-project">
          <StatusDot look={LANE_LOOK[lane]} />
          {card.project}
        </span>
        <span className="mb-age">{relativeTime(card.at)}</span>
      </span>
      <span className="mb-thread">{card.thread}</span>
      {card.reason && <span className="mb-reason">{card.reason}</span>}
      {card.line && <span className="mb-line">{card.line}</span>}
    </button>
  );
}

export function MiniBoard() {
  // The same look as the main window: its mode and accent.
  useTheme();
  const [board, setBoard] = useState<Board | null>(() => (TAURI ? null : mockBoard(Date.now())));
  // A tick, so ages stay current between snapshots.
  const [, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (!TAURI) return;
    const off = listen<Board>("board://snapshot", (e) => setBoard(e.payload));
    void off.then(() => emitTo("main", "board://hello", {}));
    // The main window asks again after it reloads.
    const offPing = listen("board://ping", () => void emitTo("main", "board://hello", {}));
    const bye = () => void emitTo("main", "board://bye", {});
    window.addEventListener("beforeunload", bye);
    // Remember where it is, for the next time it opens.
    const w = getCurrentWindow();
    let save: ReturnType<typeof setTimeout> | null = null;
    const remember = () => {
      if (save) clearTimeout(save);
      save = setTimeout(async () => {
        const scale = await w.scaleFactor();
        const pos = (await w.outerPosition()).toLogical(scale);
        const size = (await w.innerSize()).toLogical(scale);
        localStorage.setItem(BOUNDS_KEY, JSON.stringify({ x: pos.x, y: pos.y, width: size.width, height: size.height }));
      }, 500);
    };
    const offMoved = w.onMoved(remember);
    const offResized = w.onResized(remember);
    return () => {
      window.removeEventListener("beforeunload", bye);
      bye();
      void off.then((f) => f());
      void offPing.then((f) => f());
      void offMoved.then((f) => f());
      void offResized.then((f) => f());
    };
  }, []);

  if (!board) return <p className="mb-empty">Waiting for Observatory…</p>;
  const total = LANES.reduce((n, l) => n + board[l.id].length, 0);
  return (
    <main className="mini-board">
      {total === 0 && <p className="mb-empty">Nothing is waiting, working or newly done.</p>}
      {LANES.map((l) =>
        board[l.id].length ? (
          <section key={l.id} className={`mb-lane is-${l.id}`} aria-labelledby={`mb-${l.id}`}>
            <h2 id={`mb-${l.id}`}>
              {l.label} <span className="mb-count">{board[l.id].length}</span>
            </h2>
            {board[l.id].map((c) => (
              <Card key={c.id} card={c} lane={l.id} />
            ))}
          </section>
        ) : null,
      )}
    </main>
  );
}
