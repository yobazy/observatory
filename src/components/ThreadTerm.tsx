// Another thread's terminal in a card (Canvas.tsx), or each of the grid's
// (⌘G): its own xterm and its own attachment, separate from the open
// thread's one terminal (TerminalPane.tsx). Output is written straight to
// the xterm; nothing here re-renders per chunk.
import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import "@xterm/xterm/css/xterm.css";
import { onExit, onPty, send } from "../nebula/client";
import { typeInto } from "../nebula/typeInto";
import { markSeen } from "../nebula/markSeen";
import { getState, useAppState } from "../nebula/store";
import { gridFont, whenLoaded } from "../nebula/termfont";
import type { Agent } from "../nebula/types";
import { noteTyped } from "../nebula/queue";
import { noteSize } from "../nebula/screen";
import { linkPaths, osc8Links } from "../nebula/termpaths";
import { watchForFiles } from "../nebula/shelf";
import { isSliding } from "./Resizer";
import { terminalTheme } from "./TerminalPane";

export function ThreadTerm({ agent, focused, onFocus }: { agent: Agent; focused: boolean; onFocus: () => void }) {
  const { mode, prefs, link, epoch } = useAppState();
  const host = useRef<HTMLDivElement>(null);
  const term = useRef<Terminal | null>(null);
  const refit = useRef<() => void>(() => {});
  const focusRef = useRef(onFocus);
  focusRef.current = onFocus;
  const [exited, setExited] = useState(false);
  const connected = link.state === "connected";

  useEffect(() => {
    if (term.current) term.current.options.theme = terminalTheme(mode);
  }, [mode, prefs.look]);

  useEffect(() => {
    if (!host.current || !connected) return;
    const ref = { Agent: agent.id };
    const font = gridFont(getState().prefs);
    const t = new Terminal({
      fontFamily: font.family,
      fontSize: font.size,
      lineHeight: font.lineHeight,
      scrollback: 3_000,
      allowProposedApi: true,
      theme: terminalTheme(getState().mode),
      linkHandler: osc8Links,
    });
    const unlink = linkPaths(
      t,
      () => getState().worktrees[agent.worktree_id]?.path ?? null,
      () => agent.id,
    );
    const files = watchForFiles(
      t,
      () => agent.id,
      () => getState().worktrees[agent.worktree_id]?.path ?? null,
    );
    const fit = new FitAddon();
    t.loadAddon(fit);
    t.loadAddon(new Unicode11Addon());
    t.unicode.activeVersion = "11";
    t.open(host.current);
    fit.fit();
    term.current = t;

    t.attachCustomKeyEventHandler((e) => {
      if (e.type === "keydown" && e.key === "Enter" && e.shiftKey) {
        typeInto(ref, "\x1b\r");
        return false;
      }
      return true;
    });
    const offData = t.onData((data) => {
      noteTyped(agent.id);
      typeInto(ref, data);
    });
    const focusIn = () => focusRef.current();
    t.textarea?.addEventListener("focus", focusIn);

    let end = 0;
    const offPty = onPty(ref, (chunk, bytes) => {
      if (chunk.replay) {
        t.reset();
        t.write(bytes);
        end = chunk.seq + bytes.length;
        setExited(false);
        return;
      }
      const stop = chunk.seq + bytes.length;
      if (stop <= end) return;
      t.write(chunk.seq < end ? bytes.subarray(end - chunk.seq) : bytes);
      end = stop;
    });
    const offExit = onExit(ref, () => setExited(true));
    // Archived, nebula refuses it: it's attached once restored.
    const attach = !agent.archived;
    if (attach) void send("Attach", { session: ref, from_seq: null, cols: t.cols, rows: t.rows });
    noteSize(agent.id, t.cols, t.rows);

    const observer = new ResizeObserver(() => refit.current());
    refit.current = () => {
      if (isSliding()) return;
      const { cols, rows } = t;
      fit.fit();
      if (t.cols !== cols || t.rows !== rows) {
        void send("Resize", { session: ref, cols: t.cols, rows: t.rows });
        noteSize(agent.id, t.cols, t.rows);
      }
    };
    observer.observe(host.current);
    // A column slid open or shut: fit once, now it has stopped moving.
    const onSlid = () => refit.current();
    window.addEventListener("observatory:slid", onSlid);

    return () => {
      observer.disconnect();
      window.removeEventListener("observatory:slid", onSlid);
      offData.dispose();
      t.textarea?.removeEventListener("focus", focusIn);
      offPty();
      offExit();
      if (attach) void send("Detach", { session: ref }).catch(() => {});
      unlink();
      files.dispose();
      t.dispose();
      term.current = null;
      refit.current = () => {};
    };
  }, [agent.id, agent.worktree_id, agent.archived, connected, epoch]);

  // Follow the type picked in Settings, or ⌘+/⌘−.
  const font = gridFont(prefs);
  useEffect(() => {
    let live = true;
    // A bundled face measured before it loads would be measured as the fallback.
    void whenLoaded(font).then(() => {
      const t = term.current;
      if (!live || !t) return;
      t.options.fontFamily = font.family;
      t.options.fontSize = font.size;
      t.options.lineHeight = font.lineHeight;
      refit.current();
    });
    return () => {
      live = false;
    };
  }, [font.family, font.size, font.lineHeight]);

  // The card takes the keyboard as it becomes the focused one. On mount
  // only when the keyboard isn't somewhere else: a thread opened from the
  // list keeps the keyboard in the list.
  const mounted = useRef(false);
  useEffect(() => {
    const first = !mounted.current;
    mounted.current = true;
    if (!focused) return;
    const at = document.activeElement;
    const free = !at || at === document.body || !!at.closest(".canvas, .grid-view");
    if ((!first || free) && !term.current?.textarea?.matches(":focus")) term.current?.focus();
  }, [focused]);
  // Reading the focused card marks it seen. Its turn ending doesn't pull the
  // keyboard here from wherever you're typing. Again after a reconnect
  // (epoch): the mark is lost while the thread's machine is out of reach.
  useEffect(() => {
    if (focused && agent.unseen && document.hasFocus()) markSeen(agent.id);
  }, [focused, agent.unseen, agent.id, epoch]);

  return (
    <div className="card-term" data-drop-session={`a:${agent.id}`}>
      <div ref={host} className="card-xterm" />
      {exited && <div className="card-term-exit">Session ended</div>}
    </div>
  );
}
