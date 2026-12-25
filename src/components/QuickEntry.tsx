// Quick entry's box (S99, quickEntry.ts): this page in a small frameless
// window over any app (quick_entry.rs). One text box and a target: the
// assistant, or a project picked with ⌘1–9 or by typing @project. Enter
// sends, ⌘Enter sends and opens the thread in the main window, Esc hides it
// keeping the draft. The main window does the sending (quickEntryBridge.ts);
// this page only asks. In the browser preview it shows mock projects, for
// the look. Text that reads as a command (S144) shows a Do line, and Enter
// has the main window do it; ⌥Enter sends it as a message.
import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import {
  atQuery,
  doLine,
  DRAFT_KEY,
  keyAction,
  liveTarget,
  matchProjects,
  readDraft,
  routeOf,
  targetLabel,
  typed,
  type Draft,
  type QuickResult,
  type QuickSend,
  type QuickTargets,
  type Target,
  ASSISTANT,
} from "../nebula/quickEntry";
import { useOwnWords } from "../nebula/useOwnWords";
import { PAGES, type Action } from "../nebula/intent";
import { SETTINGS_TABS } from "../nebula/settingsRows";
import { useTheme } from "../nebula/theme";
import "./quickEntry.css";

const TAURI = "__TAURI_INTERNALS__" in globalThis;
const MAC = /Mac/.test(navigator.platform);
const CMD = MAC ? "⌘" : "Ctrl+";

const MOCK: QuickTargets = {
  projects: [
    { id: "1", name: "storefront", key: 1 },
    { id: "2", name: "docs-site", key: 2 },
    { id: "3", name: "dashboard", key: 3 },
  ],
  assistant: "Assistant",
  fallback: "1",
  world: {
    projects: [
      { id: "1", name: "storefront", machine: null },
      { id: "2", name: "docs-site", machine: null },
      { id: "3", name: "dashboard", machine: null },
    ],
    threads: [
      ["t1", "Login fix", "1", "storefront"],
      ["t2", "Login copy", "2", "docs-site"],
      ["t3", "Old docs", "2", "docs-site"],
    ].map(([id, name, project, projectName]) => ({ id, name, project, projectName, branch: "main", machine: null, busy: false, needsYou: false, recentAt: 0 })),
    pages: PAGES,
    settingsTabs: SETTINGS_TABS,
    settings: [],
    openThread: "t3",
  },
};

function loadDraft(): Draft {
  try {
    return readDraft(localStorage.getItem(DRAFT_KEY));
  } catch {
    return readDraft(null);
  }
}

const hide = () => (TAURI ? invoke("quick_entry", { show: false }).catch(() => {}) : Promise.resolve());

export function QuickEntry() {
  useTheme();
  const [targets, setTargets] = useState<QuickTargets | null>(TAURI ? null : MOCK);
  const [draft, setDraftRaw] = useState<Draft>(loadDraft);
  const own = useOwnWords(draft.text);
  // What happened to the last send, until the box is typed in again.
  const [status, setStatus] = useState<{ ok: boolean; note: string } | null>(null);
  const pending = useRef<{ id: string; text: string } | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  const setDraft = useCallback((d: Draft) => {
    setDraftRaw(d);
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(d));
    } catch {
      // Kept while the app runs.
    }
  }, []);

  // Each time it shows: the projects afresh, and the cursor in the box.
  useEffect(() => {
    // The cursor at the end of a kept draft, to carry on writing it.
    const focus = () =>
      requestAnimationFrame(() => {
        const el = box.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      });
    focus();
    if (!TAURI) return;
    const hello = () => void emitTo("main", "quick://hello", {}).catch(() => {});
    const offs = [
      listen<QuickTargets>("quick://targets", (e) => setTargets(e.payload)),
      listen("quick://shown", () => {
        hello();
        focus();
      }),
      listen<QuickResult>("quick://result", (e) => {
        const sent = pending.current;
        if (!sent || sent.id !== e.payload.id) return;
        pending.current = null;
        setStatus({ ok: e.payload.ok, note: e.payload.note });
        // Sent: the draft goes, unless something new was typed meanwhile.
        if (!e.payload.ok) return;
        setDraftRaw((d) => {
          if (d.text.trim() !== sent.text) return d;
          // The next is to the assistant again: a project is for one task.
          const next = { text: "", target: ASSISTANT };
          try {
            localStorage.setItem(DRAFT_KEY, JSON.stringify(next));
          } catch {
            // Kept while the app runs.
          }
          return next;
        });
      }),
    ];
    void Promise.all(offs).then(hello);
    return () => offs.forEach((p) => void p.then((off) => off()));
  }, []);

  const t: QuickTargets = targets ?? { projects: [], assistant: null, fallback: null };
  const target = targets ? liveTarget(draft.target, targets) : draft.target;
  const d = { ...draft, target };
  const route = routeOf(target, t, draft.text);
  const query = atQuery(draft.text);
  // "In storefront, …" goes there, whatever is picked.
  const goes: Target = route.to === "project" && route.text ? { kind: "project", id: route.id } : target;
  const picks = query !== null ? matchProjects(query, t.projects).slice(0, 6) : t.projects.filter((p) => p.key !== null);

  const pick = (next: Target) => {
    setDraft({ text: query !== null ? "" : draft.text, target: next });
    box.current?.focus();
  };

  // `cmd` is a command to run instead, or ⌘K to open on the text.
  const send = (text: string, open: boolean, cmd: { do?: Action; palette?: boolean; exact?: boolean } = {}) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const payload: QuickSend = { id, text, target, open, own: own && text === draft.text.trim(), ...cmd };
    pending.current = { id, text };
    setStatus(null);
    if (!TAURI) {
      const said = cmd.do || cmd.palette ? `Did: ${text}` : route.line.replace(/^Sends/, "Sent").replace(/^Starts/, "Started").replace(/^Opens/, "Opened");
      setStatus({ ok: true, note: `${said} (preview)` });
      setDraft({ text: "", target });
      return;
    }
    void emitTo("main", "quick://send", payload).catch((e) => setStatus({ ok: false, note: `Couldn't reach Observatory: ${e}` }));
    void hide();
  };

  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const a = keyAction({ key: e.key, metaKey: e.metaKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, isComposing: e.nativeEvent.isComposing }, d, t);
    if (!a) return;
    e.preventDefault();
    if (a.do === "close") {
      setDraft(a.keep);
      void hide();
    } else if (a.do === "draft") setDraft(a.draft);
    else if (a.do === "run") send(a.text, a.open, { do: a.action });
    else if (a.do === "palette") send(a.text, false, { palette: true });
    else if (a.route.to === "nowhere") setStatus({ ok: false, note: a.route.line });
    else send(a.text, a.open, { exact: a.exact });
  };

  const command = targets ? doLine(d, t) : null;
  const line =
    status ??
    (query !== null && picks[0]
      ? { ok: true, note: `Tab picks ${picks[0].name}.` }
      : command
        ? { ok: true, note: command }
        : targets && !(route.to === "assistant" && route.line === `Sends to ${t.assistant}.`)
          ? { ok: route.to !== "nowhere", note: route.line }
          : null);

  return (
    <main className="qe" data-tauri-drag-region>
      <div className="qe-top" data-tauri-drag-region>
        <span className={`qe-chip${goes.kind === "assistant" ? " is-assistant" : ""}`} title="Where this goes">
          <span className="qe-to">To</span> {targetLabel(goes, t)}
        </span>
        {line && (
          <span className={`qe-line${line.ok ? "" : " is-error"}${!status && command && line.note === command ? " is-do" : ""}`} role="status" title={line.note}>
            {line.note}
          </span>
        )}
        <span className="qe-keys" aria-hidden>
          <kbd>↵</kbd> {command ? "do" : "send"} <kbd>{CMD}↵</kbd> and open <kbd>esc</kbd>
        </span>
      </div>
      <textarea
        ref={box}
        className="qe-box"
        rows={2}
        value={draft.text}
        placeholder={target.kind === "assistant" ? `Text ${t.assistant === "Assistant" || !t.assistant ? "the assistant" : t.assistant}, or @project to start a task` : "What should the task do?"}
        aria-label="Message"
        spellCheck
        onChange={(e) => {
          setStatus(null);
          setDraft(typed(e.target.value, d, t));
        }}
        onKeyDown={onKey}
      />
      <div className="qe-foot">
        <div className="qe-picks" role="listbox" aria-label={query !== null ? "Projects matching" : "Targets"}>
          {query === null && (
            <button type="button" role="option" aria-selected={goes.kind === "assistant"} className="qe-pick" onClick={() => pick({ kind: "assistant" })}>
              <kbd>{CMD}0</kbd> {t.assistant ?? "Assistant"}
            </button>
          )}
          {picks.map((p, i) => (
            <button
              type="button"
              role="option"
              key={p.id}
              aria-selected={query !== null ? i === 0 : goes.kind === "project" && goes.id === p.id}
              className="qe-pick"
              onClick={() => pick({ kind: "project", id: p.id })}
            >
              {query !== null ? i === 0 && <kbd>Tab</kbd> : <kbd>{`${CMD}${p.key}`}</kbd>} {p.name}
            </button>
          ))}
          {query !== null && !picks.length && <span className="qe-none">No project matches @{query}</span>}
        </div>
      </div>
    </main>
  );
}
