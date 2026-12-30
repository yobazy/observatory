import { useItemReviews } from "../nebula/itemsNow";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebglAddon } from "@xterm/addon-webgl";
import "@xterm/xterm/css/xterm.css";
import { debugLog, onExit, onPty, onRefused, promptAnswered, request, send } from "../nebula/client";
import { typeInto } from "../nebula/typeInto";
import { attempt } from "../nebula/attempt";
import { markSeen } from "../nebula/markSeen";
import { getState, useAppState } from "../nebula/store";
import { sessionKey, type Agent, type SessionRef } from "../nebula/types";
import { noteTyped, unqueue } from "../nebula/queue";
import { findQuestion, noteSize, sendChoice, type Choice, type Question } from "../nebula/screen";
import { hasLog } from "./TurnStrip";
import { AskStrip } from "./AskStrip";
import { markStep } from "../nebula/claudeAsk";
import { termFont, whenLoaded } from "../nebula/termfont";
import { linkPaths, osc8Links } from "../nebula/termpaths";
import { watchForFiles, type FileWatch } from "../nebula/shelf";
import { isSliding } from "./Resizer";
import { useStandIn } from "../nebula/pane";
import { useWaitsForLog } from "../nebula/startingRead";
import { cardsOf, focusedCard } from "../nebula/splits";
import { openView, splitAt, useArrangement } from "../nebula/splitsStore";
import { currentWell, onWellChange } from "../nebula/sky";
import { DEFAULT_LOOK, lookOf, mixHex, paletteOf, type Shade } from "../nebula/palettes";
import { ThreadBand } from "./ThreadBand";
import { ThreadTabs } from "./ThreadTabs";
import { FluidPull } from "./FluidPull";
import { WorkspaceBar } from "./WorkspaceBar";
import { SessionEnded, useResume } from "./SessionEnded";
import { QuickButton } from "./QuickMenu";
import { ContinueStrip } from "./Continue";
import { PausedStrip } from "./PausedStrip";
import { useIsPhone } from "../web/phone";
import { TermKeys, ctrlTyped, useTermScale } from "../web/TermKeys";
import { keyBytes, scaledSize } from "../web/termKeyBytes";
import { PaneCanvas, selfCards } from "./PaneCards";

const THEME = {
  // The eyepiece well's color (styles.css .pane-body::before): --term, darkened.
  background: "#090c16",
  foreground: "#e6e2d6",
  // The cursor is a grain of sand.
  cursor: "#efeadf",
  cursorAccent: "#090c16",
  selectionBackground: "#2b3450",
  black: "#1a2032",
  red: "#f0907a",
  green: "#5fd4b0",
  yellow: "#f2b84b",
  blue: "#7fa2ff",
  magenta: "#c49bff",
  cyan: "#62c7e6",
  white: "#e6e2d6",
  brightBlack: "#8f8c86",
  brightRed: "#ff9a8e",
  brightGreen: "#86e3c6",
  brightYellow: "#f7cd7a",
  brightBlue: "#a5bdff",
  brightMagenta: "#d6b8ff",
  brightCyan: "#8ad8ef",
  brightWhite: "#ffffff",
};

/** The terminal on the light surfaces: the same hues, deep enough to read. */
const LIGHT_THEME = {
  background: "#fbfaf7",
  foreground: "#121726",
  cursor: "#121726",
  cursorAccent: "#fbfaf7",
  selectionBackground: "#dfe3f2",
  black: "#121726",
  red: "#c23a2b",
  green: "#1f8a67",
  yellow: "#946000",
  blue: "#2f55c9",
  magenta: "#8a44c2",
  cyan: "#10798f",
  white: "#8a8d99",
  brightBlack: "#636878",
  brightRed: "#d4442f",
  brightGreen: "#23a079",
  brightYellow: "#a86a00",
  brightBlue: "#3d5bd9",
  brightMagenta: "#9d55d6",
  brightCyan: "#138aa3",
  brightWhite: "#121726",
};

const on = (background: string) => ({ ...THEME, background, cursorAccent: background });

export const terminalTheme = (mode: string) => {
  // A theme other than Night watch: its own ground and ink, in the well's
  // shade (styles.css .pane-body::before), over the same hues.
  const look = getState().prefs.look;
  if (lookOf(look).id !== DEFAULT_LOOK) {
    const p = paletteOf(look!, mode as Shade);
    const light = mode === "light";
    const ground = light ? p.term : mixHex(p.term, "#000000", 0.7);
    const base = light ? LIGHT_THEME : THEME;
    return { ...base, background: ground, foreground: p.text, cursor: p.text, cursorAccent: ground, selectionBackground: mixHex(p.accent, ground, 0.28), ...(light ? { black: p.text, brightWhite: p.text } : {}) };
  }
  if (mode === "light") return LIGHT_THEME;
  if (mode === "black") return on("#000000");
  // The well moves with the sky, so the terminal has to move with it.
  const well = currentWell();
  return well ? on(well) : THEME;
};

/** The open thread: its band and strips over its cards (PaneCards.tsx), and
 *  its one terminal, laid over whichever card shows it. */
export function TerminalPane({ onNewTask, narrow }: { onNewTask: () => void; narrow: boolean }) {
  const state = useAppState();
  const session = state.selectedSession;
  const agent = session && "Agent" in session ? state.agents[session.Agent] : undefined;
  const tab = session && "Terminal" in session ? state.terminals[session.Terminal] : undefined;
  const exists = !!(agent || tab);
  useItemReviews();

  // The xterm's element, made once and moved into whichever card shows the
  // terminal (XtermSlot), so the cards can change around it.
  const [hostEl] = useState(() => {
    const d = document.createElement("div");
    d.className = "xterm-host";
    return d;
  });
  const host = useRef(hostEl);
  hostEl.classList.toggle("is-hidden", !exists);
  const term = useRef<Terminal | null>(null);
  const fit = useRef<FitAddon | null>(null);
  const current = useRef<SessionRef | null>(null);
  const [ready, setReady] = useState(false);
  const [exited, setExited] = useState<number | null | undefined>(undefined);
  // Counts up to open the same session anew.
  const [anew, setAnew] = useState(0);
  const resume = useResume(agent?.id, (id) => request("RestartAgent", { id }), () => setAnew((n) => n + 1));
  const [scrolledUp, setScrolledUp] = useState(false);
  // The numbered menu at the bottom of the screen, if there is one.
  const [menu, setMenu] = useState<Question | null>(null);
  // The session's checkout: what a relative path in its output is under.
  const cwd = useRef<string | null>(null);
  const refit = useRef<() => void>(() => {});
  const files = useRef<FileWatch | null>(null);
  const termFocused = useRef(true);
  cwd.current = agent || tab ? (state.worktrees[(agent ?? tab)!.worktree_id]?.path ?? null) : null;

  // Follow the type picked in Settings, or ⌘+/⌘−; the new cell size can
  // change the rows and columns, so the session hears about it.
  // On the phone, at this device's own text size too (TermKeys.tsx).
  const phone = useIsPhone();
  const scale = useTermScale();
  const font = termFont(state.prefs);
  const fontSize = phone ? scaledSize(font.size, scale) : font.size;
  useEffect(() => {
    let live = true;
    // A bundled face measured before it loads would be measured as the fallback.
    void whenLoaded(font).then(() => {
      const t = term.current;
      if (!live || !t) return;
      t.options.fontFamily = font.family;
      t.options.fontSize = fontSize;
      t.options.lineHeight = font.lineHeight;
      refit.current();
    });
    return () => {
      live = false;
    };
  }, [ready, font.family, fontSize, font.lineHeight]);

  // Follow the app's light/dark/black surfaces, and the sky.
  useEffect(() => {
    if (term.current) term.current.options.theme = terminalTheme(state.mode);
  }, [state.mode, state.prefs.look]);
  useEffect(
    () =>
      onWellChange(() => {
        if (term.current) term.current.options.theme = terminalTheme(getState().mode);
      }),
    [],
  );

  // One xterm for the app's lifetime; sessions swap in and out of it.
  useEffect(() => {
    let disposed = false;
    const font = termFont(getState().prefs);
    const t = new Terminal({
      fontFamily: font.family,
      fontSize: font.size,
      lineHeight: font.lineHeight,
      scrollback: 10_000,
      allowProposedApi: true,
      cursorBlink: true,
      theme: terminalTheme(getState().mode),
      minimumContrastRatio: 4.5,
      linkHandler: osc8Links,
    });
    const f = new FitAddon();
    t.loadAddon(f);
    const unlink = linkPaths(
      t,
      () => cwd.current,
      () => {
        const ref = current.current;
        return ref && "Agent" in ref ? ref.Agent : null;
      },
    );
    // Files the agent mentions land on its shelf.
    files.current = watchForFiles(
      t,
      () => {
        const ref = current.current;
        return ref && "Agent" in ref ? ref.Agent : null;
      },
      () => cwd.current,
    );
    t.loadAddon(new Unicode11Addon());
    t.unicode.activeVersion = "11";

    // The scrollbar stays faint while the pointer is only resting on the
    // terminal, and firms up while you scroll (styles.css, .is-scrolling).
    const el = host.current;
    let still: ReturnType<typeof setTimeout> | undefined;
    const scrolling = () => {
      el?.classList.add("is-scrolling");
      clearTimeout(still);
      still = setTimeout(() => el?.classList.remove("is-scrolling"), 900);
    };
    el?.addEventListener("wheel", scrolling, { passive: true, capture: true });

    // Shift+Enter is a newline in Claude Code and friends: send ESC CR
    // (what their terminal setup maps it to) instead of a bare CR.
    t.attachCustomKeyEventHandler((e) => {
      if (e.type === "keydown" && e.key === "Enter" && e.shiftKey) {
        if (current.current) typeInto(current.current, "\x1b\r");
        return false;
      }
      // ⌘↑/⌘↓ page through the scrollback; ⇧⌘↑/⇧⌘↓ go to either end.
      if (e.metaKey && !e.altKey && !e.ctrlKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
        if (e.type === "keydown") {
          e.preventDefault();
          scrolling();
          const up = e.key === "ArrowUp";
          if (e.shiftKey) {
            if (up) t.scrollToTop();
            else t.scrollToBottom();
          } else t.scrollPages(up ? -1 : 1);
        }
        return false;
      }
      return true;
    });
    // Scrolled up off the end, so offer the way back.
    const onMoved = () => {
      const b = t.buffer.active;
      setScrolledUp(b.viewportY < b.baseY);
    };
    t.onScroll(onMoved);
    t.onWriteParsed(onMoved);
    t.onData((typed) => {
      const ref = current.current;
      if (!ref) return;
      // The phone's sticky Ctrl, armed in the key row.
      const data = ctrlTyped(typed);
      if ("Agent" in ref) noteTyped(ref.Agent, data);
      typeInto(ref, data);
    });

    void whenLoaded(font).finally(() => {
      if (disposed || !host.current) return;
      t.open(host.current);
      // WebGL in the app; the browser preview keeps the DOM renderer, which
      // survives page zoom and is readable in devtools.
      if ("__TAURI_INTERNALS__" in window) {
        try {
          const webgl = new WebglAddon();
          webgl.onContextLoss(() => webgl.dispose());
          t.loadAddon(webgl);
        } catch {
          // The DOM renderer is slower but fine.
        }
      }
      f.fit();
      // The mode may have changed while it was being made.
      t.options.theme = terminalTheme(getState().mode);
      term.current = t;
      fit.current = f;
      if (import.meta.env.DEV) (window as unknown as { __term: Terminal }).__term = t;
      setReady(true);
    });

    const observer = new ResizeObserver(() => refit.current());
    refit.current = () => {
      if (!term.current || !fit.current || isSliding()) return;
      const { cols, rows } = term.current;
      fit.current.fit();
      const t2 = term.current;
      if (current.current && (t2.cols !== cols || t2.rows !== rows)) {
        void send("Resize", { session: current.current, cols: t2.cols, rows: t2.rows });
        if ("Agent" in current.current) noteSize(current.current.Agent, t2.cols, t2.rows);
      }
    };
    if (host.current) observer.observe(host.current);
    // A column slid open or shut: fit once, now it has stopped moving.
    const onSlid = () => refit.current();
    window.addEventListener("observatory:slid", onSlid);

    return () => {
      disposed = true;
      observer.disconnect();
      clearTimeout(still);
      el?.removeEventListener("wheel", scrolling, { capture: true });
      window.removeEventListener("observatory:slid", onSlid);
      unlink();
      files.current?.dispose();
      files.current = null;
      t.dispose();
      term.current = null;
    };
  }, []);

  // Attach the selected session; re-attach after a reconnect (epoch). Not an
  // archived one: nebula refuses it, and being restored has to attach it anew.
  const archived = !!agent?.archived;
  const key = session && exists ? sessionKey(session) : null;
  const connected = state.link.state === "connected";
  useEffect(() => {
    const t = term.current;
    if (!ready || !t || !session || !key || !connected) return;
    setExited(undefined);
    t.reset();
    if (archived) return setMenu(null);
    const ref = session;
    current.current = ref;
    fit.current?.fit();

    // `end` is the seq just past the last byte written, so replayed and
    // live output that overlap are written once.
    let end = 0;
    setMenu(null);
    let scan: ReturnType<typeof setTimeout> | undefined;
    const rescan = () => {
      clearTimeout(scan);
      scan = setTimeout(() => {
        const b = t.buffer.active;
        const lines: string[] = [];
        for (let y = b.baseY; y < b.baseY + t.rows; y++) lines.push(b.getLine(y)?.translateToString(true) ?? "");
        const next = findQuestion(markStep(lines, (row, col) => b.getLine(b.baseY + row)?.getCell(col)));
        setMenu((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
      }, 120);
    };
    const offPty = onPty(ref, (chunk, bytes) => {
      if (bytes.length) resume.heard();
      if (chunk.replay) {
        t.reset();
        t.write(bytes);
        end = chunk.seq + bytes.length;
        // Woken by a send after it ended.
        setExited(undefined);
        files.current?.rescan();
        debugLog(`replay ${key}: ${bytes.length} bytes at ${t.cols}x${t.rows}`);
        t.write("", rescan);
        return;
      }
      const stop = chunk.seq + bytes.length;
      if (stop <= end) return;
      t.write(chunk.seq < end ? bytes.subarray(end - chunk.seq) : bytes, rescan);
      end = stop;
    });
    const offExit = onExit(ref, (code) => (setExited(code), resume.ended(code)));
    const offRefused = onRefused(ref, resume.refused);

    void send("Attach", { session: ref, from_seq: null, cols: t.cols, rows: t.rows });
    if ("Agent" in ref) noteSize(ref.Agent, t.cols, t.rows);
    if ("Agent" in ref) markSeen(ref.Agent);
    // The keyboard comes here when the focused card is the terminal.
    if (termFocused.current) t.focus();

    return () => {
      clearTimeout(scan);
      offPty();
      offExit();
      offRefused();
      current.current = null;
      void send("Detach", { session: ref }).catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, key, archived, connected, state.epoch, anew]);

  // Looking at a session whose turn just finished marks it read, or coming
  // back to its window.
  useEffect(() => {
    if (!agent?.unseen) return;
    const seen = () => void (document.hasFocus() && markSeen(agent.id));
    seen();
    window.addEventListener("focus", seen);
    return () => window.removeEventListener("focus", seen);
  }, [agent?.unseen, agent?.id]);

  const standIn = useStandIn(agent?.id);
  const canRead = !!agent && (hasLog(agent) || !!standIn);
  const { arr } = useArrangement();
  const begun = useWaitsForLog(canRead ? undefined : agent);
  const where = selfCards(narrow ? [focusedCard(arr)] : cardsOf(arr.root), focusedCard(arr), agent?.id ?? null, canRead, begun !== null, agent?.archived);
  termFocused.current = where.termFocused;
  const reading = !!where.read;
  const toTerminal = () => {
    openView("terminal");
    requestAnimationFrame(() => term.current?.focus());
  };

  // Offered only while the session says it's waiting, so a menu left on
  // screen after it moved on isn't.
  const asking = agent?.status === "needs_feedback" && !agent.archived ? menu : null;
  // The pick is read off this very screen, so unlike the sidebar's quick
  // answers there's no need to read it again first.
  const answer = (c: Choice) => {
    const ref = current.current;
    if (!ref || !asking) return;
    setMenu(null);
    const pressed = sendChoice(ref, c).then(() => {
      if (agent && !c.stays) promptAnswered(agent);
    });
    void attempt(pressed);
    if (c.typed) toTerminal();
  };

  const wt = agent || tab ? state.worktrees[(agent ?? tab)!.worktree_id] : undefined;

  const termNode = (
    <>
      <XtermSlot el={hostEl} />
      {/* The phone has it in its key row (TermKeys), not over the first line. */}
      {exists && !phone && <QuickButton session={session} className="quick-btn-term" onSent={() => term.current?.focus()} />}
      {exists && scrolledUp && (
        <button
          className="btn pane-latest"
          title="⌘↑ and ⌘↓ go a page at a time. Hold ⌥ while you scroll to go five times faster."
          onClick={() => {
            term.current?.scrollToBottom();
            term.current?.focus();
          }}
        >
          Jump to latest <kbd>⇧⌘↓</kbd>
        </button>
      )}
      {agent && connected && <SessionEnded exited={exited} resume={resume} onRead={canRead && !reading ? () => openView("read") : undefined} />}
      {tab && exited !== undefined && (
        <div className="pane-exit">
          <span>{exited ? `This session exited with code ${exited}.` : "This session has ended."}</span>
        </div>
      )}
      {exists && !connected && (
        <div className="pane-exit">
          <span>Reconnecting to the daemon…</span>
        </div>
      )}
    </>
  );

  return (
    <section className="pane" aria-label="Terminal">
      <ThreadTabs />
      <ThreadBand
        agent={agent}
        tab={tab}
        canRead={canRead}
        shown={{ read: reading, terminal: !!where.term && where.term !== where.read }}
        onRead={() => openView("read")}
        onTerminal={toTerminal}
        onSplit={narrow ? undefined : (edge) => void splitAt(null, edge)}
      />

      {agent && <WorkspaceBar agent={agent} canRead={canRead} />}
      {agent && <PausedStrip agent={agent} />}
      {agent && <ContinueStrip key={agent.id} agent={agent} />}
      {asking && !reading && <AskStrip question={asking} onPick={answer} />}
      {agent && <QueueStrip agent={agent} queued={state.queue[agent.id]} />}
      <div className="pane-body" data-drop-session={key ?? undefined}>
        {exists ? (
          <PaneCanvas agent={agent} tab={tab} canRead={canRead} narrow={narrow} term={termNode} question={asking} onPick={answer} root={wt?.path ?? ""} />
        ) : (
          <>
            <div className="self-term is-hidden">{termNode}</div>
            <div className="pane-empty">
              <p>Open a session from the list, or start something new.</p>
              <button className="btn btn-primary" onClick={onNewTask}>
                New task
              </button>
            </div>
          </>
        )}
        <FluidPull agent={agent} phone={phone} />
      </div>
      {phone && exists && !reading && (
        <TermKeys
          onKey={(id) => {
            const t = term.current;
            // As if typed, so it goes the way the keyboard's keys do.
            if (t) t.input(keyBytes(id, t.modes.applicationCursorKeysMode), true);
          }}
        >
          {/* Here, not over the terminal's first line, which it would hide. */}
          <QuickButton session={session} className="tk-quick" onSent={() => term.current?.focus()} />
        </TermKeys>
      )}
    </section>
  );
}

/** Where the terminal's element goes: it moves here rather than remounting. */
function XtermSlot({ el }: { el: HTMLElement }) {
  const slot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (slot.current && el.parentElement !== slot.current) slot.current.appendChild(el);
  });
  return <div ref={slot} className="xterm-slot" />;
}

/** Prompts lined up for this agent's next turns, each removable. */
function QueueStrip({ agent, queued }: { agent: Agent; queued: { id: string; text: string }[] | undefined }) {
  // The one message opened to its full text, if any.
  const [open, setOpen] = useState<string | null>(null);
  if (!queued?.length) return null;
  return (
    <div className="queue-strip" aria-label={`Queued for ${agent.name}`}>
      <span className="queue-label">Up next</span>
      <ol>
        {queued.map((q, i) => (
          <li key={q.id}>
            <span className="queue-n">{i + 1}</span>
            <button
              className={`queue-text${open === q.id ? " is-open" : ""}`}
              aria-expanded={open === q.id}
              title={open === q.id ? "Show less" : "Show the whole message"}
              onClick={() => setOpen(open === q.id ? null : q.id)}
            >
              {q.text}
            </button>
            <button className="icon-btn" onClick={() => unqueue(agent.id, q.id)} aria-label="Remove from the queue" title="Remove">
              ×
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}
