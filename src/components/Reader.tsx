import { Fragment, createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { marked } from "marked";
import DOMPurify from "dompurify";
import { isPreview, runSuggester, sendInput } from "../nebula/client";
import { buildSuggestPrompt, freshReply, previewSuggestions, readSuggestions, suggestCommand } from "../nebula/nextprompts";
import { flash, getState, projectOfWorktree, setState, subscribe, useAppState } from "../nebula/store";
import { findPrRefs, pathInCode, prLink } from "../nebula/pathtext";
import { resolve } from "../nebula/termpaths";
import { reveal } from "../nebula/reveal";
import { enqueue, isIdle, sendQueued, unqueue, queuedSentAt, type Queued } from "../nebula/queue";
import { actOf, clock, doingLine, failedSteps, heldAtPrompt, liveStep, merge, stepExit, stepTook, stepsSentence, thoughtLine, type Entry, type Transcript } from "../nebula/transcript";
import { fullTime, messageTime, plainPreview, turnWork, workShows, workedLine } from "../nebula/readerTurns";
import { VOLUME_EVENT, fixInfiniteDuration, keepPlace, keepVolume, placeOf, resumeAt, volumeOf } from "../nebula/mediaPlace";
import { githubLine, previewFor, previewable, type LinkPreview } from "../nebula/linkPreview";
import { SLASH_COMMANDS, choose, filterFiles, filterPicks, tokenAt, type Pick, type Token } from "../nebula/pickers";
import {
  currentTodo,
  isPlanStep,
  openTodos,
  planStepSaid,
  replayPlans,
  runPlan,
  stepKey,
  todosDone,
  type Plans,
  type Todo,
  type TodoStatus,
} from "../nebula/readerTodos";
import {
  isSubagentStep,
  stateLine,
  subagentClock,
  subagentOf,
  subagentsRunning,
  tokensLine,
  turnStart,
  waitingFrom,
  type Subagent,
  type SubagentState,
} from "../nebula/subagents";
import { FILE_LIMIT, changedFiles, gutterChars, parseStepDiff, patchText, type ChangedFile, type StepDiff } from "../nebula/readerDiff";
import { closeThread } from "../nebula/verdicts";
import { setCheckIn, useCheckIn } from "../nebula/checkinRunner";
import { untilText } from "../nebula/checkin";
import { useLanded } from "../nebula/prwatch";
import { CATCH_UP, DECLINE, answersSaid, answerText, beforeAfter, isCard, noteFor, openDecisions, revisions, seenOf, stalePicks, turnsOf, passageText, suggested, pointerText, readCard, replyQuote, typedAnswers, withBefore, withRevisions, type Card, type Chip, type Seen } from "../nebula/replycard";
import { saveMoment } from "../nebula/moments";
import { useStandIn } from "../nebula/pane";
import { shipKind } from "../nebula/git";
import { SHIP_LABEL, shipPrompt, shipWhat } from "../nebula/actions";
import { highlightWhenSeen } from "../nebula/highlight";
import { INERT_HEAD, isHtmlBlock, languageLabel } from "../nebula/codeBlocks";
import { commandIn, commandOf, stepOf } from "../nebula/command";
import { RUNNING_LABEL, endRun, isRunning, runningCommand } from "../nebula/shellruns";
import { fitTables } from "../nebula/tablecols";
import { markRead, readPlan, readTo } from "../nebula/readmark";
import { baseName, describe, openPreview, previewUrl } from "../nebula/preview";
import { draftFor, keepDraft, onDraftAdded, picturesIn, withoutToken } from "../nebula/drafts";
import { useWaiting } from "../nebula/decisions";
import { rubOut, unsentLine } from "../nebula/typed";
import { harnessLabel, relativeTime, statusLabel } from "../nebula/status";
import type { Agent } from "../nebula/types";
import type { Choice, Question } from "../nebula/screen";
import { leavingProject } from "../nebula/question";
import { AskChoices } from "./AskStrip";
import { ReaderFind } from "./ReaderFind";
import { ThreadPlate, plateTone } from "./Plate";
import { WorkCat } from "./Pet";

/** Earlier decisions you put away, per agent, for as long as the app runs. */
const dismissedFor = new Map<string, Set<number>>();
/** Next prompts suggested for a thread's latest reply, keyed by thread and
 *  entry; asked once per reply for as long as the app runs. */
const nextFor = new Map<string, string[] | "asking">();
/** Send & next: the thread it opens starts in its reply box, for the next Tab. */
let focusBoxNext = false;
/** Threads answered with Send & next, by agent, at the status they had then:
 *  still listed as waiting until the daemon says they're working, they're
 *  passed over meanwhile rather than offered again. */
const justSent = new Map<string, number>();

/** The thread's artwork and name at the top of what it said, like a record
 *  sleeve. Every prompt and step it has taken moves the sand, so the plate is
 *  made by the work; its sand is the thread's status color, and a lamp in
 *  the same color glows behind it. */
function ReaderHero({ agent, work }: { agent: Agent; work: number }) {
  const state = useAppState();
  const branch = state.worktrees[agent.worktree_id]?.branch;
  const project = projectOfWorktree(state, agent.worktree_id)?.name;
  const tone = plateTone(agent);
  const running = runningCommand(state, agent);
  return (
    <header className={`rd-hero is-${tone}`}>
      <span className="rd-hero-lamp" aria-hidden />
      <ThreadPlate agent={agent} work={work} size={128} />
      <div className="rd-hero-text">
        <p className="rd-hero-where">{[project, branch].filter(Boolean).join(" · ")}</p>
        <h2 className="rd-hero-name">{agent.name}</h2>
        <p className="rd-hero-meta">
          <span className={`rd-hero-status is-${running ? "running" : agent.status}`}>{running ? RUNNING_LABEL : statusLabel(agent)}</span>
          <span>{[harnessLabel(agent), relativeTime(agent.status_changed_at)].filter(Boolean).join(" · ")}</span>
        </p>
      </div>
    </header>
  );
}

/** The thread's conversation, read again as it moves. */
export function useTranscript(agent: Agent): Transcript | null {
  const standIn = useStandIn(agent.id);
  const [got, setGot] = useState<Transcript | null>(null);
  const last = useRef<number | null>(null);
  const session = agent.session_id;
  useEffect(() => {
    if (!session) return;
    let live = true;
    const read = async () => {
      try {
        const from = last.current;
        const t: Transcript | null = isPreview()
          ? (await import("../nebula/mock")).mockTranscript(getState(), agent.id)
          : await invoke<Transcript | null>("thread_transcript", { session, from, kind: agent.kind });
        if (!live || !t) return;
        setGot((prev) => {
          // Nothing new since the last read: keep what's shown as it is.
          const same = prev && from !== null && t.dropped === prev.dropped && t.turnEndedAt === prev.turnEndedAt;
          if (same && JSON.stringify(t.entries) === JSON.stringify(prev.entries.filter((e) => e.n >= from))) return prev;
          const entries = from === null || !prev ? t.entries : merge(prev.entries, t.entries, t.dropped);
          // From the last entry, which can still gain results, or from a
          // subagent still out in the background, whose end lands further up.
          const end = entries.length ? entries[entries.length - 1].n : null;
          const waiting = waitingFrom(entries);
          last.current = end === null || waiting === null ? end : Math.min(end, waiting);
          return { entries, dropped: t.dropped, turnEndedAt: t.turnEndedAt };
        });
      } catch {
        // No log to read: the reader says so.
      }
    };
    void read();
    // Keep reading whatever the status says: a turn's last reply can reach
    // the log after the thread shows finished, and nothing else fetches it.
    const timer = window.setInterval(read, 2500);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [session, agent.id, agent.status, agent.status_changed_at]);
  return standIn ?? got;
}

// A line break in a reply is one on screen too, so lines written one under
// another (a list after a bold label, with no blank line) don't run together.
export const toHtml = (md: string, inline = false) =>
  DOMPurify.sanitize(
    (inline ? marked.parseInline(md, { async: false, breaks: true }) : marked.parse(md, { async: false, breaks: true })) as string,
  );

/** What a reply's paths and "#75"s are read against: the thread they're
 *  from, its checkout, and any PR of its project, for the repo's address. */
export const Where = createContext<{
  from: string;
  root: string;
  prUrl: string | null;
  turnEndedAt: number | null;
  /** Whether command blocks get a Run, as "! cmd"; the project chat's lead
   *  runs nothing typed at its prompt. */
  run?: boolean;
  /** Every picture the thread shows, in order, for a click on one to open
   *  them all: ← and → in the preview then step across every reply's. */
  gallery?: string[];
}>({
  from: "",
  root: "",
  prUrl: null,
  turnEndedAt: null,
});

/** Links in a reply open in the browser, not in the app's webview; a path
 *  opens in the preview. */
function openLink(e: MouseEvent) {
  const path = (e.target as HTMLElement).closest<HTMLElement>("[data-path]");
  if (path) {
    e.preventDefault();
    void openPreview([path.dataset.path!], path.dataset.from || null);
    return;
  }
  const href = (e.target as HTMLElement).closest("a")?.getAttribute("href");
  if (!href) return;
  e.preventDefault();
  if (/^(https?|mailto):/i.test(href)) void import("@tauri-apps/plugin-opener").then(({ openUrl }) => openUrl(href)).catch(() => {});
}

/** Put `text` on the clipboard and say so. */
function copy(text: string, what: string) {
  navigator.clipboard.writeText(text).then(
    () => flash(`Copied ${what}`, 1500),
    () => flash("Couldn't copy that", 4000),
  );
}

/** Have the thread's agent run `command` itself, as "! <command>", so its
 *  output lands in the thread; one mid-turn gets it when its turn ends. */
async function runIn(agentId: string, command: string, turnEndedAt: number | null) {
  const agent = getState().agents[agentId];
  if (!agent) return;
  try {
    const how = await enqueue(agent, `! ${command}`, { turnEndedAt });
    flash(how === "queued" ? `Queued for ${agent.name}: runs when its turn ends` : `Running it in ${agent.name}`, 2500);
  } catch {
    flash(`Couldn't send that to ${agent.name}. Copy it instead.`, 6000);
  }
}

/** A question, with any command fenced under it as its own block, and a
 *  marker after it ("revised"). */
export function AskText({ n, text, tag }: { n: number; text: string; tag?: React.ReactNode }) {
  const at = text.search(/^(```|~~~)/m);
  const lead = at < 0 ? text : text.slice(0, at);
  const line = <span className="rd-q-text" dangerouslySetInnerHTML={{ __html: toHtml(`${n}. ${lead}`, true) }} />;
  return (
    <>
      {tag ? (
        <span className="rd-q-line">
          {line} {tag}
        </span>
      ) : (
        line
      )}
      {at >= 0 && <Md className="rd-q-more" text={text.slice(at)} />}
    </>
  );
}

/** Puts a fenced block that names its language in a box under a 30px
 *  header: the language (or, for HTML, Code and Preview), a wrap toggle, and
 *  the block's own Run and Copy, `acts`. Returns the box. An HTML preview
 *  renders what DOMPurify leaves of the block into an iframe sandboxed with
 *  nothing allowed: no scripts, no same origin, nothing fetched.
 *  Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
 *  src/renderer/src/components/native-chat/markdown/code/NativeChatCodeBlock.tsx,
 *  src/renderer/src/components/native-chat/markdown/code/NativeChatHtmlPreview.tsx */
function codeHeader(pre: HTMLElement, lang: string, body: string, acts: HTMLElement): HTMLElement {
  const box = document.createElement("div");
  box.className = "rd-codeblock";
  const head = document.createElement("div");
  head.className = "rd-code-head";
  const button = (label: string, title: string, onClick: () => void) => {
    const b = document.createElement("button");
    b.textContent = label;
    b.title = title;
    b.onclick = (e) => {
      e.stopPropagation();
      onClick();
    };
    return b;
  };
  if (isHtmlBlock(lang)) {
    let frame: HTMLIFrameElement | null = null;
    const views = document.createElement("span");
    views.className = "rd-code-views";
    views.setAttribute("role", "group");
    views.setAttribute("aria-label", "HTML view");
    const show = (previewing: boolean) => {
      if (previewing && !frame) {
        frame = document.createElement("iframe");
        frame.className = "rd-code-preview";
        frame.title = "HTML preview";
        // Never allow-scripts or allow-same-origin: the HTML is the agent's.
        frame.setAttribute("sandbox", "");
        frame.referrerPolicy = "no-referrer";
        frame.srcdoc = `${INERT_HEAD}${DOMPurify.sanitize(body, { WHOLE_DOCUMENT: true, USE_PROFILES: { html: true, svg: true, svgFilters: true } })}`;
        box.append(frame);
      }
      if (frame) frame.hidden = !previewing;
      pre.hidden = previewing;
      code.setAttribute("aria-pressed", String(!previewing));
      preview.setAttribute("aria-pressed", String(previewing));
      wrap.hidden = previewing;
    };
    const code = button("Code", "Show the HTML", () => show(false));
    const preview = button("Preview", "Show what this HTML looks like. Nothing in it runs", () => show(true));
    code.setAttribute("aria-pressed", "true");
    preview.setAttribute("aria-pressed", "false");
    views.append(code, preview);
    head.append(views);
  } else {
    const name = document.createElement("span");
    name.className = "rd-code-lang";
    name.textContent = languageLabel(lang);
    head.append(name);
  }
  const wrap = button("Wrap", "Wrap long lines", () => {
    const on = pre.classList.toggle("is-wrapped");
    wrap.setAttribute("aria-pressed", String(on));
    wrap.title = on ? "Stop wrapping long lines" : "Wrap long lines";
  });
  wrap.className = "rd-copy rd-wrap";
  wrap.setAttribute("aria-pressed", "false");
  acts.classList.add("in-head");
  acts.prepend(wrap);
  head.append(acts);
  pre.replaceWith(box);
  box.append(head, pre);
  return box;
}

export function Md({ text, className = "" }: { text: string; className?: string }) {
  const html = useMemo(() => toHtml(text), [text]);
  const el = useRef<HTMLDivElement>(null);
  const where = useContext(Where);
  // Read when Run is pressed: it changes long after a block's buttons are made.
  const turnEndedAt = useRef(where.turnEndedAt);
  turnEndedAt.current = where.turnEndedAt;
  // Each code block is colored by its language once it comes on screen, and
  // gets a Copy for what's in it; a command gets a Run too, when its thread
  // is Claude's. A block that names its language gets a header with that
  // name, a wrap toggle, and those buttons; an HTML block a Preview too.
  useEffect(() => {
    const stopColoring = el.current ? highlightWhenSeen(el.current) : () => {};
    const added: HTMLElement[] = [];
    const wrapped: { box: HTMLElement; pre: HTMLElement }[] = [];
    const watching: (() => void)[] = [];
    const runs = where.run !== false && getState().agents[where.from]?.kind === "claude";
    for (const pre of el.current?.querySelectorAll("pre") ?? []) {
      const code = pre.querySelector("code") ?? pre;
      const body = code.textContent?.replace(/\n$/, "") ?? "";
      const acts = document.createElement("span");
      acts.className = "rd-code-acts";
      const lang = /language-([\w+-]+)/.exec(code.className)?.[1] ?? "";
      const command = runs ? commandIn(lang, body) : null;
      if (command) {
        const r = document.createElement("button");
        r.className = "rd-copy rd-run";
        r.textContent = "Run";
        r.title = `Have the agent run this, as "! ${command}"`;
        r.onclick = (e) => {
          e.stopPropagation();
          void runIn(where.from, command, turnEndedAt.current);
        };
        // Says so while it runs, here where you clicked, and can't go twice.
        const paint = () => {
          const running = isRunning(where.from, command);
          r.textContent = running ? "Running…" : "Run";
          r.disabled = running;
          r.classList.toggle("is-running", running);
        };
        paint();
        watching.push(subscribe(paint));
        acts.append(r);
        pre.classList.add("is-command");
      }
      const b = document.createElement("button");
      b.className = "rd-copy";
      b.textContent = "Copy";
      b.title = "Copy this block";
      b.onclick = (e) => {
        e.stopPropagation();
        copy(body, "the block");
      };
      acts.append(b);
      if (!lang) {
        // No language, no header: the buttons float over the block.
        pre.append(acts);
        added.push(acts);
        continue;
      }
      pre.classList.remove("is-command");
      const box = codeHeader(pre, lang, body, acts);
      wrapped.push({ box, pre });
    }
    return () => {
      stopColoring();
      watching.forEach((stop) => stop());
      added.forEach((b) => b.remove());
      // Back as marked made it, for the next run to dress again.
      for (const { box, pre } of wrapped) if (box.isConnected) box.replaceWith(pre);
      el.current?.querySelectorAll("pre.is-command, pre.is-wrapped").forEach((p) => p.classList.remove("is-command", "is-wrapped"));
      el.current?.querySelectorAll("pre[hidden]").forEach((p) => p.removeAttribute("hidden"));
    };
  }, [html, where.from, where.run]);
  // A table scrolls sideways when it's wide, and its columns drag to resize.
  useEffect(() => (el.current ? fitTables(el.current) : undefined), [html]);
  // A code span that names a file on disk opens it; "#75" goes to that PR.
  useEffect(() => {
    const root = el.current;
    if (!root) return;
    let live = true;
    const spans = [...root.querySelectorAll<HTMLElement>("code")].filter((c) => !c.closest("pre") && pathInCode(c.textContent ?? ""));
    void resolve(
      spans.map((c) => pathInCode(c.textContent ?? "")!),
      where.root || null,
    ).then((abs) => {
      if (!live) return;
      spans.forEach((c, i) => {
        if (!abs[i]) return;
        c.classList.add("rd-path");
        c.dataset.path = abs[i]!;
        c.dataset.from = where.from;
        c.title = `Open ${abs[i]}`;
        // A long path leads with its file name; its folders give way first.
        const text = c.textContent ?? "";
        const cut = text.lastIndexOf("/");
        if (text.length > 32 && cut > 0 && cut < text.length - 1 && !c.querySelector(".rd-path-base")) {
          const dir = document.createElement("span");
          dir.className = "rd-path-dir";
          dir.append(document.createElement("bdi"));
          dir.firstChild!.textContent = text.slice(0, cut + 1);
          const base = document.createElement("span");
          base.className = "rd-path-base";
          base.textContent = text.slice(cut + 1);
          c.replaceChildren(dir, base);
          c.classList.add("is-long");
        }
      });
    });
    if (where.prUrl) {
      const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode: (n) => (n.parentElement?.closest("a, code, pre") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
      });
      const texts: Text[] = [];
      for (let n = walk.nextNode(); n; n = walk.nextNode()) if (findPrRefs(n.textContent ?? "").length) texts.push(n as Text);
      for (const node of texts) {
        const text = node.textContent ?? "";
        const frag = document.createDocumentFragment();
        let at = 0;
        for (const ref of findPrRefs(text)) {
          frag.append(text.slice(at, ref.start));
          const a = document.createElement("a");
          a.href = prLink(where.prUrl, ref.number);
          a.className = "rd-pr";
          a.textContent = text.slice(ref.start, ref.start + ref.length);
          frag.append(a);
          at = ref.start + ref.length;
        }
        frag.append(text.slice(at));
        node.replaceWith(frag);
      }
    }
    return () => {
      live = false;
    };
  }, [html, where.root, where.prUrl]);
  return <div ref={el} className={`md-doc rd-md ${className}`} dangerouslySetInnerHTML={{ __html: html }} onClick={openLink} />;
}

/** Those of `paths` that are there to show: the preview serves a file
 *  once it's been described. */
function useShowable(paths: string[]): string[] {
  const [ready, setReady] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    void Promise.all(paths.map((p) => describe(p).then(() => p, () => null))).then((got) => {
      if (live) setReady(got.filter((p): p is string => !!p));
    });
    return () => {
      live = false;
    };
  }, [paths.join("\n")]);
  return ready;
}

/** Open `front` in the preview with the rest of `all` beside it, in order;
 *  ones that can't be shown any more are left out, quietly. With the whole
 *  thread's pictures (Where.gallery), ← and → step across every reply's.
 *  Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
 *  src/renderer/src/components/native-chat/media/images/gallery/NativeChatImageGallery.tsx */
async function openGallery(all: string[], from: string, front: string) {
  const there = await Promise.all(all.map((p) => describe(p).then(() => p, () => null)));
  const shown = there.filter((p): p is string => !!p);
  void openPreview(shown.includes(front) ? shown : [front], from, front);
}

/** The images a reply names, shown in it; a click opens every picture in
 *  the thread in the preview, that one in front, for ← and → to step
 *  through. */
function Pictures({ paths, from, pair = null }: { paths: string[]; from: string; pair?: [string, string] | null }) {
  const ready = useShowable(paths);
  const gallery = useContext(Where).gallery ?? [];
  const open = (p: string) => void openGallery(gallery.includes(p) ? gallery : ready, from, p);
  if (!ready.length) return null;
  // Before and after side by side, at the same size, to compare.
  if (pair && pair.every((p) => ready.includes(p)))
    return (
      <div className="rd-pics is-pair">
        {pair.map((p, i) => (
          <figure key={p}>
            <button className="rd-pic" onClick={() => open(p)} title={`Open ${p}`}>
              <img src={previewUrl(p)} alt={i ? "After" : "Before"} onError={(e) => (e.currentTarget.style.visibility = "hidden")} />
            </button>
            <figcaption>{i ? "After" : "Before"}</figcaption>
          </figure>
        ))}
      </div>
    );
  return (
    <div className="rd-pics">
      {ready.map((p) => (
        <button key={p} className="rd-pic" onClick={() => open(p)} title={`Open ${p}`}>
          <img src={previewUrl(p)} alt="" onError={(e) => (e.currentTarget.closest(".rd-pic") as HTMLElement).remove()} />
        </button>
      ))}
    </div>
  );
}

/** The pictures your reply names, shown over the box as attached: a drop
 *  or the Files list puts their paths in it. × takes one out. */
function Attached({ draft, from, onRemove }: { draft: string; from: string; onRemove: (token: string) => void }) {
  const named = picturesIn(draft);
  const ready = useShowable(named.map((p) => p.path));
  const pics = named.filter((p) => ready.includes(p.path));
  if (!pics.length) return null;
  return (
    <div className="rd-attached" aria-label="Attached pictures">
      {pics.map((p) => (
        <span key={p.path} className="rd-attached-pic">
          <button className="rd-pic" onClick={() => void openPreview(pics.map((x) => x.path), from, p.path)} title={`Open ${p.path}`}>
            <img src={previewUrl(p.path)} alt={baseName(p.path)} />
          </button>
          <button className="rd-attached-x" onClick={() => onRemove(p.token)} aria-label={`Take ${baseName(p.path)} out of the reply`}>
            ×
          </button>
        </span>
      ))}
    </div>
  );
}

/** A video in a reply: it picks up where you left it at the speed you had,
 *  shares one volume and mute with every other, says how long a screen
 *  recording really is, and lets go of its decoder when it leaves. One
 *  that won't play offers your default app instead.
 *  Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
 *  src/renderer/src/components/editor/document-media/MediaViewer.tsx */
function ThreadVideo({ path }: { path: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    const shared = volumeOf(localStorage);
    v.volume = shared.volume;
    v.muted = shared.muted;
    const onVolume = () => {
      const now = volumeOf(localStorage);
      if (now.volume === v.volume && now.muted === v.muted) return;
      keepVolume({ volume: v.volume, muted: v.muted }, localStorage);
      window.dispatchEvent(new Event(VOLUME_EVENT));
    };
    // Another video's volume changed: this one follows.
    const onShared = () => {
      const now = volumeOf(localStorage);
      if (v.volume !== now.volume) v.volume = now.volume;
      if (v.muted !== now.muted) v.muted = now.muted;
    };
    let stopFixing = () => {};
    let settled = false;
    // Loading resets the speed to normal, so it comes back with the place.
    const onMeta = () => {
      stopFixing = fixInfiniteDuration(v, () => {
        settled = true;
        const saved = placeOf(path, localStorage);
        if (!saved) return;
        v.playbackRate = saved.rate;
        const at = resumeAt(saved.time, v.duration);
        if (at) v.currentTime = at;
      });
    };
    const save = () => {
      if (settled && !Number.isNaN(v.duration)) keepPlace(path, { time: v.ended ? 0 : v.currentTime, rate: v.playbackRate }, localStorage);
    };
    v.addEventListener("volumechange", onVolume);
    window.addEventListener(VOLUME_EVENT, onShared);
    v.addEventListener("loadedmetadata", onMeta, { once: true });
    v.addEventListener("pause", save);
    v.addEventListener("ratechange", save);
    v.src = previewUrl(path);
    return () => {
      stopFixing();
      save();
      v.removeEventListener("volumechange", onVolume);
      window.removeEventListener(VOLUME_EVENT, onShared);
      v.removeEventListener("loadedmetadata", onMeta);
      v.removeEventListener("pause", save);
      v.removeEventListener("ratechange", save);
      // Frees the decoder: a paused video still holds one.
      v.pause();
      v.removeAttribute("src");
      v.load();
    };
  }, [path]);
  if (failed)
    return (
      <p className="rd-video-failed" role="alert">
        This video won't play here.{" "}
        <button
          className="link-btn"
          onClick={() =>
            void import("@tauri-apps/plugin-opener").then(({ openPath }) => openPath(path)).catch(() => flash("Couldn't open it", 4000))
          }
        >
          Open in default app
        </button>
      </p>
    );
  return <video ref={ref} controls playsInline preload="metadata" aria-label={baseName(path)} onError={() => setFailed(true)} />;
}

/** The videos a reply names, ready to play in it; Open puts one in the
 *  preview, bigger. */
function Videos({ paths, from }: { paths: string[]; from: string }) {
  const [ready, setReady] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    void Promise.all(paths.map((p) => describe(p).then(() => p, () => null))).then((got) => {
      if (live) setReady(got.filter((p): p is string => !!p));
    });
    return () => {
      live = false;
    };
  }, [paths.join("\n")]);
  if (!ready.length) return null;
  return (
    <div className="rd-pics">
      {ready.map((p) => (
        <figure key={p} className="rd-video">
          <ThreadVideo path={p} />
          <figcaption>
            <span title={p}>{baseName(p)}</span>
            <button className="btn btn-sm" onClick={() => void openPreview([p], from)} title="Open in the preview">
              Open
            </button>
          </figcaption>
        </figure>
      ))}
    </div>
  );
}

/** How the reply closes: safe to close, with the button that does it while
 *  this is the latest reply, or what's keeping it open, with what's left to
 *  ship beside it. */
function VerdictLine({
  verdict,
  onClose,
  ship,
  landed,
  checkIn,
}: {
  verdict: Chip;
  onClose?: () => void;
  ship?: Ship | null;
  landed?: string | null;
  checkIn?: CheckInView | null;
}) {
  return (
    <div className="rd-verdict-row">
      <p className={`rd-verdict is-${verdict.tone}`}>
        <span className="rd-verdict-text" dangerouslySetInnerHTML={{ __html: toHtml(verdict.text, true) }} />
        {landed && (
          <span className="rd-verdict-landed" title="Every pull request this waited on has landed since">
            {landed} since
          </span>
        )}
      </p>
      {verdict.tone === "done" && onClose && (
        <button className="btn btn-primary btn-sm" onClick={onClose} title="Archives the thread; Undo brings it back">
          Close thread
        </button>
      )}
      {checkIn && verdict.tone === "wait" && <CheckInButton view={checkIn} />}
      {ship && verdict.tone !== "done" && (
        <button className="btn btn-sm" onClick={ship.run} title={ship.title}>
          {ship.label}
        </button>
      )}
    </div>
  );
}

/** Whether the app asks this thread how its running work is going, and
 *  when it next will (checkinRunner.ts). */
type CheckInView = { on: boolean; next: number | null; toggle: () => void };

function CheckInButton({ view }: { view: CheckInView }) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!view.on) return;
    const t = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, [view.on]);
  if (!view.on)
    return (
      <button className="btn btn-sm btn-rare" onClick={view.toggle} title="Ask this thread for a status card every 30 minutes while it says something is running">
        Check in every 30m
      </button>
    );
  const now = Date.now();
  const when = view.next == null ? "paused" : view.next <= now ? "checking soon" : `next in ${untilText(view.next, now)}`;
  return (
    <button
      className="btn btn-sm rd-checkin is-on"
      onClick={view.toggle}
      title="The app asks this thread for a status card every 30 minutes while its reply says something is running, and stops once it doesn't. Click to stop."
    >
      <span className="rd-checkin-dot" aria-hidden />
      Checking in · {when}
    </button>
  );
}

/** "Other…" after a decision's options: an answer of your own, written in. */
function OtherAnswer({ value, live, sent, onSet }: { value: string; live: boolean; sent: boolean; onSet: (v: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(value);
  if (editing)
    return (
      <input
        className="rd-other"
        autoFocus
        value={text}
        placeholder="Your answer"
        aria-label="Your own answer"
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          setEditing(false);
          if (text.trim() !== value) onSet(text.trim() || value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          else if (e.key === "Escape") {
            setText(value);
            setEditing(false);
          }
        }}
      />
    );
  return (
    <button
      className={`rd-opt${value ? (sent ? " is-on is-sent" : " is-on") : ""}`}
      disabled={!live}
      aria-pressed={!!value}
      onClick={() => {
        setText(value);
        setEditing(true);
      }}
    >
      {value || "Other…"}
    </button>
  );
}

/** A reply written as a card: headline, status, pictures, decisions to tap,
 *  and details folded away. Decisions only take taps on the latest reply. */
export function CardReply({
  card,
  pair,
  ship = null,
  compact = false,
  from,
  live,
  sent,
  picks,
  onPick,
  onClose,
  landed,
  checkIn,
  changed,
  flashKey,
}: {
  card: Card;
  /** Its two pictures as before and after, when it says which is which. */
  pair: [string, string] | null;
  /** What git says is left to ship, offered beside a verdict that keeps the
   *  thread open: Commit & push, Push or Resolve. */
  ship?: Ship | null;
  /** Just the headline, status and decisions, as Decisions lists it. */
  compact?: boolean;
  from: string;
  live: boolean;
  /** The picks are what you answered with, not taps waiting to be sent. */
  sent: boolean;
  picks: Record<number, string>;
  onPick: (n: number, letter: string) => void;
  onClose?: () => void;
  /** The PRs its verdict waits on, once they've all landed: "#134 merged". */
  landed?: string | null;
  /** The latest reply's check-ins, while its verdict keeps the thread open. */
  checkIn?: CheckInView | null;
  /** Decisions that changed after you picked: your pick didn't go. */
  changed?: number[];
  /** Bumped to play the changed mark again. */
  flashKey?: number;
}) {
  const headline = useMemo(() => (card.headline ? toHtml(card.headline, true) : ""), [card.headline]);
  // The option each decision's reply marks as its pick, offered first.
  const defaults = useMemo(() => suggested(card), [card]);
  return (
    <article className="rd-card">
      {headline && <h3 className="rd-head" dangerouslySetInnerHTML={{ __html: headline }} onClick={openLink} />}
      {card.chips.length > 0 && (
        <div className="rd-chips">
          {card.chips.map((c, i) => (
            <span key={i} className={`rd-chip is-${c.tone}`}>
              {c.text}
            </span>
          ))}
        </div>
      )}
      {!compact && <Pictures paths={card.images} from={from} pair={pair} />}
      {!compact && <Videos paths={card.videos} from={from} />}
      {!compact && card.body && <Md text={card.body} />}
      {compact && <More card={card} from={from} pair={pair} />}
      {/* Needs you without numbered decisions still says what you're to do:
          a command to run, a file to look at. */}
      {(card.asks.length > 0 || card.asksNote) && (
        <section className="rd-needs" aria-label="Needs you">
          <h4>Needs you</h4>
          {card.asks.map((a) =>
            a.superseded ? (
              // Asked again in a later reply: that one is live; this is history.
              <details key={a.n} className="rd-q is-superseded">
                <summary title="A later reply asks this again. Answer it there.">
                  <AskText
                    n={a.n}
                    text={a.text}
                    tag={
                      <>
                        <span className="rd-q-tag">superseded</span>
                        {sent && picks[a.n] && <span className="rd-q-said"> · you answered {picks[a.n]}</span>}
                      </>
                    }
                  />
                </summary>
                {a.options.length > 0 && (
                  <p className="rd-q-old">
                    {a.options.map((o, i) => (
                      <Fragment key={o.letter}>
                        {i > 0 && " · "}
                        <b>{o.letter}</b> <span dangerouslySetInnerHTML={{ __html: toHtml(o.label, true) }} />
                      </Fragment>
                    ))}
                  </p>
                )}
              </details>
            ) : (
              <AskRow key={changed?.includes(a.n) ? `${a.n}:${flashKey ?? 0}` : a.n} ask={a} def={defaults[a.n]} changed={!!changed?.includes(a.n)} live={live} sent={sent} pick={picks[a.n] ?? ""} onPick={onPick} />
            ),
          )}
          {card.asksNote && <Md text={card.asksNote} />}
        </section>
      )}
      {!compact && card.details && (
        <details className="rd-fold">
          <summary>Details</summary>
          <Md text={card.details} />
        </details>
      )}
      {card.verdict && <VerdictLine verdict={card.verdict} onClose={onClose} ship={ship} landed={landed} checkIn={checkIn} />}
    </article>
  );
}

type Ship = { label: string; title: string; run: () => void };

/** One decision on a card: its question, its options as buttons with the
 *  reply's own pick (`def`) first among equals, Other… and a quiet Decline.
 *  Focused, Enter takes the default. */
function AskRow({
  ask: a,
  def,
  changed,
  live,
  sent,
  pick,
  onPick,
}: {
  ask: Card["asks"][number];
  def: string | undefined;
  changed: boolean;
  live: boolean;
  sent: boolean;
  pick: string;
  onPick: (n: number, letter: string) => void;
}) {
  const declined = pick === DECLINE;
  const written = pick.length > 1 && !declined ? pick : "";
  const takesEnter = live && !!def && a.options.length > 0;
  return (
    <div
      className={`rd-q${changed ? " is-changed" : ""}`}
      data-ask={a.n}
      tabIndex={takesEnter ? 0 : undefined}
      aria-label={takesEnter ? `Decision ${a.n}. Enter takes ${def}, the reply's pick` : undefined}
      onKeyDown={(e) => {
        if (!takesEnter || e.key !== "Enter" || e.target !== e.currentTarget || e.nativeEvent.isComposing) return;
        e.preventDefault();
        e.stopPropagation();
        if (pick !== def) onPick(a.n, def!);
        // On to the next decision that has a default.
        let next = e.currentTarget.nextElementSibling;
        while (next && !(next instanceof HTMLElement && next.tabIndex === 0 && next.dataset.ask)) next = next.nextElementSibling;
        if (next instanceof HTMLElement) next.focus();
      }}
    >
      <AskText
        n={a.n}
        text={a.text}
        tag={a.revised ? <span className="rd-q-tag is-revised" title="An earlier reply asked this too. This is its newest version.">revised</span> : undefined}
      />
      {a.before && (
        <p className="rd-q-before">
          <span>When first asked:</span> <span dangerouslySetInnerHTML={{ __html: toHtml(a.before, true) }} />
        </p>
      )}
      {changed && (
        <p className="rd-q-changed" role="status">
          Changed after you picked, so your answer didn't go. Pick again.
        </p>
      )}
      {a.options.length > 0 && (
        <span className="rd-opts">
          {a.options.map((o) => (
            <button
              key={o.letter}
              className={`rd-opt${pick === o.letter ? (sent ? " is-on is-sent" : " is-on") : ""}${live && def === o.letter ? " is-default" : ""}`}
              disabled={!live}
              aria-pressed={pick === o.letter}
              title={sent && pick === o.letter ? "You answered this" : live && def === o.letter ? "The reply's pick" : undefined}
              onClick={() => onPick(a.n, o.letter)}
            >
              <b>{o.letter}</b> <span dangerouslySetInnerHTML={{ __html: toHtml(o.label, true) }} />
            </button>
          ))}
          {(live || written) && <OtherAnswer value={written} live={live} sent={sent} onSet={(v) => onPick(a.n, v)} />}
          {(live || declined) && (
            <button
              className={`rd-opt rd-decline${declined ? (sent ? " is-on is-sent" : " is-on") : ""}`}
              disabled={!live}
              aria-pressed={declined}
              title={sent && declined ? "You declined this" : `Answer "${a.n}: ${DECLINE}": none of these`}
              onClick={() => onPick(a.n, DECLINE)}
            >
              Decline
            </button>
          )}
        </span>
      )}
    </div>
  );
}

/** The rest of a compact card, folded: what was done and why, its
 *  pictures and Details, for when the headline isn't enough to decide on.
 *  Nothing in it loads until it's opened. */
function More({ card, from, pair }: { card: Card; from: string; pair: [string, string] | null }) {
  const [open, setOpen] = useState(false);
  const pics = card.images.length + card.videos.length;
  const what = [
    card.body && "what it did",
    pics && (pics === 1 ? "1 picture" : `${pics} pictures`),
    card.details && "Details",
  ].filter(Boolean);
  if (!what.length) return null;
  // Its opening words, unfolded, when they're prose: often what decides it.
  const lead = card.body.trim().split(/\n\s*\n/)[0];
  // Not one that leads into what's folded ("…like this:").
  const prose = !!lead && !/^(```|~~~|\||[-*+] |\d+\. |#|>|!\[|<)/.test(lead) && !/:\s*$/.test(lead);
  return (
    <>
      {prose && !open && <Md className="rd-lead" text={lead} />}
      <details className="rd-fold rd-more" onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>More: {what.join(", ")}</summary>
        {open && (
          <>
            <Pictures paths={card.images} from={from} pair={pair} />
            <Videos paths={card.videos} from={from} />
            {card.body && <Md text={card.body} />}
            {card.details && <Md text={card.details} />}
          </>
        )}
      </details>
    </>
  );
}

/** Fades a reply in word by word when `on`, as a streamed one would. It's
 *  held hidden from the first paint, then split into words once the
 *  reply's own effects (Copy buttons, PR links) have made its text. */
export function useReveal(el: React.RefObject<HTMLElement | null>, on: boolean) {
  const go = useRef(on && !matchMedia("(prefers-reduced-motion: reduce)").matches);
  useLayoutEffect(() => {
    if (go.current) el.current?.classList.add("rv-hold");
  }, [el]);
  useEffect(() => {
    const root = el.current;
    if (!go.current || !root) return;
    // Run again before it's done (as React's dev checks do), it starts over.
    const end = reveal(root, () => (go.current = false));
    root.classList.remove("rv-hold");
    return end;
  }, [el]);
}

/** A reply's box, faded in word by word when it's new. */
function Revealed({ on, children, ...rest }: { on: boolean; children: React.ReactNode; className: string; "data-n": number }) {
  const el = useRef<HTMLDivElement>(null);
  useReveal(el, on);
  return (
    <div ref={el} {...rest}>
      {children}
    </div>
  );
}

/** A reply as the Read view sets it: a card when it's written as one, else
 *  prose. The project chat draws its lead's replies with it too. */
export function Reply(props: {
  ship?: Ship | null;
  text: string;
  from: string;
  live: boolean;
  sent: boolean;
  picks: Record<number, string>;
  onPick: (n: number, letter: string) => void;
  onClose?: () => void;
  landed?: string | null;
  checkIn?: CheckInView | null;
  /** The thread up to it, for what earlier replies said about the
   *  decisions it asks again. */
  thread?: { n: number; entries: Entry[] };
  /** Classes for a prose reply's text, which isn't a card. */
  prose?: string;
  /** Its decisions a later reply asks again, or that it asks again. */
  marks?: Record<number, "revised" | "superseded">;
  changed?: number[];
  flashKey?: number;
}) {
  const { thread, prose, marks, ...rest } = props;
  const card = useMemo(
    () => withRevisions(thread ? withBefore(readCard(props.text), thread.entries, thread.n) : readCard(props.text), marks),
    [props.text, thread, marks],
  );
  const pair = useMemo(() => beforeAfter(card.images, props.text), [card.images, props.text]);
  return isCard(card) ? <CardReply card={card} pair={pair} {...rest} /> : <Md className={prose} text={props.text} />;
}

/** What a step changed, or how it failed: a failure shows at once, a
 *  change when you ask. */
function StepDetail({ detail, failed, output }: { detail: string; failed: boolean; output: boolean }) {
  const [open, setOpen] = useState(failed);
  const diff = useMemo(() => (output ? null : parseStepDiff(detail)), [detail, output]);
  return (
    <>
      <button className="link-btn rd-step-more" onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? "Hide" : output ? "Output" : "Diff"}
      </button>
      {open && (diff ? <DiffCard diff={diff} /> : <pre className="rd-diff is-output">{detail}</pre>)}
    </>
  );
}

/** "+12 −3", as a change's size. */
function Counts({ added, removed }: { added: number; removed: number }) {
  return (
    <span className="rd-counts" aria-label={`${added} added, ${removed} removed`}>
      <span className="is-add">+{added}</span> <span className="is-del">−{removed}</span>
    </span>
  );
}

/** A change's lines, numbered where the log says where they landed, in a
 *  box that scrolls past 18rem; Copy diff on hover.
 *  Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
 *  src/renderer/src/components/native-chat/tools/diffs/NativeChatDiffCard.tsx */
function DiffCard({ diff }: { diff: StepDiff }) {
  const gutter = gutterChars(diff);
  return (
    <div className="rd-dcard">
      <button className="rd-copy rd-dcopy" onClick={() => copy(patchText(diff), "the diff")} title="Copy this change as a patch">
        Copy diff
      </button>
      {/* Focusable, so it scrolls from the keyboard too. */}
      <div className="rd-dbody" tabIndex={0}>
        {diff.rows.map((r, i) =>
          r.kind === "gap" ? (
            <div key={i} className="rd-drow is-gap" role="separator" aria-label="Lines not shown">
              ⋯
            </div>
          ) : (
            <div key={i} className={`rd-drow is-${r.kind}`}>
              {gutter > 0 && (
                <span className="rd-dnum" style={{ width: `${gutter}ch` }} aria-hidden>
                  {r.line ?? ""}
                </span>
              )}
              <span className="rd-dsign" aria-hidden>
                {r.kind === "add" ? "+" : r.kind === "del" ? "-" : " "}
              </span>
              <span className="rd-dtext">{r.text}</span>
            </div>
          ),
        )}
      </div>
    </div>
  );
}

/** What a finished turn changed, file by file: "3 changed files", each
 *  opening to its changes, the first few listed and "Show N more" for
 *  the rest.
 *  Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
 *  src/renderer/src/components/native-chat/tools/diffs/NativeChatTurnDiffRollup.tsx */
function TurnFiles({ files, root }: { files: ChangedFile[]; root: string }) {
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const shown = all ? files : files.slice(0, FILE_LIMIT);
  const added = files.reduce((k, f) => k + f.added, 0);
  const removed = files.reduce((k, f) => k + f.removed, 0);
  return (
    <section className="rd-files" aria-label="Changed files">
      <p className="rd-files-head">
        <span>{files.length === 1 ? "1 changed file" : `${files.length} changed files`}</span>
        <Counts added={added} removed={removed} />
        {files.some((f) => f.truncated) && <span>Partial diff</span>}
      </p>
      {shown.map((f) => {
        const rel = root && f.path.startsWith(`${root}/`) ? f.path.slice(root.length + 1) : f.path;
        const name = rel.slice(rel.lastIndexOf("/") + 1);
        const isOpen = open.has(f.path);
        return (
          <div key={f.path} className="rd-file">
            <button
              className={`rd-file-row${isOpen ? " is-open" : ""}`}
              aria-expanded={isOpen}
              title={f.path}
              onClick={() =>
                setOpen((was) => {
                  const next = new Set(was);
                  if (!next.delete(f.path)) next.add(f.path);
                  return next;
                })
              }
            >
              <span className="rd-file-name">{name}</span>
              <span className="rd-file-dir">{rel.slice(0, -name.length)}</span>
              <Counts added={f.added} removed={f.removed} />
              {f.truncated && <span className="rd-file-cut">Diff truncated</span>}
            </button>
            {isOpen && f.steps.map((s, i) => (s.detail ? <DiffCard key={i} diff={parseStepDiff(s.detail)} /> : null))}
          </div>
        );
      })}
      {files.length > shown.length && (
        <button className="link-btn rd-files-more" onClick={() => setAll(true)}>
          Show {files.length - shown.length} more
        </button>
      )}
    </section>
  );
}

/** When a message was sent, the whole date on hover.
 *  Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
 *  src/renderer/src/components/native-chat/messages/rows/NativeChatMessageTimestamp.tsx */
function Stamp({ at, className = "rd-time" }: { at: number; className?: string }) {
  if (!at) return null;
  return (
    <time className={className} dateTime={new Date(at * 1000).toISOString()} title={fullTime(at)}>
      {messageTime(at)}
    </time>
  );
}

/** A finished turn's line under its prompt, "Worked for 2m 10s": it opens
 *  and folds the turn's work.
 *  Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
 *  src/renderer/src/components/native-chat/conversation/turns/NativeChatWorkingStatus.tsx */
function WorkedFor({ line, open, onToggle }: { line: string; open: boolean; onToggle: (open: boolean) => void }) {
  return (
    <button className={`rd-worked${open ? " is-open" : ""}`} aria-expanded={open} onClick={() => onToggle(!open)}>
      {line}
    </button>
  );
}

/** The thread's turns as ticks down the side: the one you're reading is
 *  lit, each is colored by how its last reply ended, and hovering or
 *  focusing one shows its prompt (two lines) and reply (three) in a card
 *  beside it. A click goes to it.
 *  Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
 *  src/renderer/src/components/native-chat/viewport/rail/NativeChatMessageRail.tsx */
function TurnRail({
  turns,
  active,
  preview,
  onPick,
}: {
  turns: ReturnType<typeof turnsOf>;
  active: number | null;
  preview: (n: number) => { prompt: string; reply: string };
  onPick: (n: number) => void;
}) {
  const [card, setCard] = useState<{ n: number; top: number } | null>(null);
  const rail = useRef<HTMLElement>(null);
  const leaving = useRef(0);
  const show = (n: number, tick: HTMLElement) => {
    window.clearTimeout(leaving.current);
    const box = rail.current?.parentElement?.getBoundingClientRect();
    const at = tick.getBoundingClientRect();
    if (box) setCard({ n, top: at.top + at.height / 2 - box.top });
  };
  const hide = () => {
    window.clearTimeout(leaving.current);
    leaving.current = window.setTimeout(() => setCard(null), 100);
  };
  useEffect(() => () => window.clearTimeout(leaving.current), []);
  const said = card ? preview(card.n) : null;
  return (
    <>
      <nav ref={rail} className={`rd-rail${card ? " is-open" : ""}`} aria-label="Your messages" onPointerLeave={hide}>
        {turns.map((x, i) => (
          <button
            key={x.n}
            className={`rd-rail-tick${x.tone ? ` is-${x.tone}` : ""}${x.n === (card?.n ?? active) ? " is-lit" : ""}`}
            aria-label={`Message ${i + 1} of ${turns.length}: ${x.prompt}`}
            aria-current={x.n === active ? "true" : undefined}
            onPointerEnter={(e) => e.pointerType !== "touch" && show(x.n, e.currentTarget)}
            onFocus={(e) => e.currentTarget.matches(":focus-visible") && show(x.n, e.currentTarget)}
            onBlur={hide}
            onClick={() => {
              setCard(null);
              onPick(x.n);
            }}
          >
            <span aria-hidden />
          </button>
        ))}
      </nav>
      {card && said && (
        <div className="rd-rail-card" style={{ top: card.top }} aria-hidden onPointerEnter={() => window.clearTimeout(leaving.current)} onPointerLeave={hide}>
          <p className="rd-rail-prompt">{said.prompt}</p>
          {said.reply && <p className="rd-rail-reply">{said.reply}</p>}
        </div>
      )}
    </>
  );
}

/** What Claude thought before a reply or a run of steps: "Thought for 12s",
 *  opening to the thinking in a box that scrolls past 20rem.
 *  Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
 *  src/renderer/src/components/native-chat/messages/reasoning/NativeChatReasoningRow.tsx */
function Thought({ thought }: { thought: NonNullable<Entry["thought"]> }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rd-thought">
      <button className={`rd-thought-line${open ? " is-open" : ""}`} aria-expanded={open} onClick={() => setOpen(!open)}>
        {thoughtLine(thought.secs)}
      </button>
      {open && (
        <div className="rd-thought-body" tabIndex={0}>
          <Md text={thought.text} />
        </div>
      )}
    </div>
  );
}

/** How a link's card is fetched: by link_preview.rs, or made up in the
 *  browser preview. */
const fetchCard = (url: string): Promise<LinkPreview | null> =>
  isPreview() ? import("../nebula/mockThread").then((m) => m.mockLinkPreview(url)) : invoke<LinkPreview | null>("link_preview", { url });

/** A card for the GitHub or web link under the pointer, after a short
 *  pause: what it is, from the link's own page. Public links only, and
 *  nothing at all when it can't be fetched.
 *  Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
 *  src/renderer/src/components/native-chat/links/previews/NativeChatLinkPeek.tsx */
function LinkPeek({ scroller }: { scroller: React.RefObject<HTMLDivElement | null> }) {
  const [card, setCard] = useState<{ got: LinkPreview; left: number; top: number; above: boolean } | null>(null);
  useEffect(() => {
    const el = scroller.current;
    const host = el?.parentElement;
    if (!el || !host) return;
    let over: HTMLAnchorElement | null = null;
    let wait = 0;
    const onOver = (e: PointerEvent) => {
      const a = (e.target as HTMLElement).closest?.<HTMLAnchorElement>("a[href]");
      if (!a || a === over || e.pointerType === "touch") return;
      const href = a.getAttribute("href") ?? "";
      if (!previewable(href)) return;
      over = a;
      window.clearTimeout(wait);
      wait = window.setTimeout(() => {
        void previewFor(href, fetchCard).then((got) => {
          if (over !== a || !got) return;
          const at = a.getBoundingClientRect();
          const box = host.getBoundingClientRect();
          const above = at.bottom + 170 > box.bottom;
          setCard({
            got,
            left: Math.max(12, Math.min(at.left - box.left, box.width - 340)),
            top: above ? at.top - box.top - 8 : at.bottom - box.top + 8,
            above,
          });
        });
      }, 450);
    };
    const onOut = (e: PointerEvent) => {
      if (!over || over.contains(e.relatedTarget as Node | null)) return;
      over = null;
      window.clearTimeout(wait);
      setCard(null);
    };
    const onScroll = () => setCard(null);
    el.addEventListener("pointerover", onOver);
    el.addEventListener("pointerout", onOut);
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.clearTimeout(wait);
      el.removeEventListener("pointerover", onOver);
      el.removeEventListener("pointerout", onOut);
      el.removeEventListener("scroll", onScroll);
    };
  }, [scroller]);
  if (!card) return null;
  const { got } = card;
  const line = got.kind === "github" ? githubLine(got) : "";
  return (
    <div className={`rd-peek${card.above ? " is-above" : ""}`} style={{ left: card.left, top: card.top }} role="tooltip">
      <p className="rd-peek-site">{got.site}</p>
      <p className="rd-peek-title">{got.title}</p>
      {line && <p className={`rd-peek-state is-${got.state ?? "none"}`}>{line}</p>}
      {got.description && <p className="rd-peek-about">{got.description}</p>}
    </div>
  );
}

/** A checkout's files and skills, read once per checkout while the app
 *  runs; files again after a minute, as agents add them. */
const pickables = new Map<string, { at: number; files: Promise<string[]>; skills: Promise<Pick[]> }>();

function loadPickables(root: string) {
  const had = pickables.get(root);
  if (had && Date.now() - had.at < 60_000) return had;
  const got = isPreview()
    ? import("../nebula/mockThread").then((m) => m.mockPickables())
    : null;
  const next = {
    at: Date.now(),
    files: got
      ? got.then((g) => g.files)
      : invoke<string[]>("reader_files", { root }).catch(() => had?.files ?? Promise.resolve([] as string[])),
    skills:
      had?.skills ??
      (got
        ? got.then((g) => g.skills)
        : invoke<{ name: string; description: string }[]>("reader_skills", { root }).then(
            (s) => s.map((x) => ({ name: x.name, description: x.description, skill: true })),
            () => [],
          )),
  };
  pickables.set(root, next);
  return next;
}

/** What the reply box's picker offers for the token at the caret. */
function usePicks(root: string, token: Token | null): Pick[] {
  const [files, setFiles] = useState<string[]>([]);
  const [skills, setSkills] = useState<Pick[]>([]);
  const kind = token?.kind ?? null;
  useEffect(() => {
    if (!kind || !root) return;
    let live = true;
    const p = loadPickables(root);
    if (kind === "file") void p.files.then((f) => live && setFiles(f));
    else void p.skills.then((s) => live && setSkills(s));
    return () => {
      live = false;
    };
  }, [root, kind]);
  return useMemo(() => {
    if (!token) return [];
    if (token.kind === "slash") {
      // A skill named like a command (or like another skill) is listed once.
      const named = new Set<string>();
      const all = [...SLASH_COMMANDS, ...skills].filter((p) => !named.has(p.name) && !!named.add(p.name));
      return filterPicks(all, token.query).slice(0, 30);
    }
    return filterFiles(files, token.query).map((f) => ({ name: f }));
  }, [token?.kind, token?.query, files, skills]);
}

/** The picker over the reply box: commands and skills after `/`, files
 *  after `@`. ↑ and ↓ move, Enter or Tab choose, Esc closes. */
function PickerMenu({ kind, picks, at, onChoose, onHover }: { kind: Token["kind"]; picks: Pick[]; at: number; onChoose: (p: Pick) => void; onHover: (i: number) => void }) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-i="${at}"]`)?.scrollIntoView({ block: "nearest" });
  }, [at]);
  return (
    <div ref={list} className="rd-picker" role="listbox" id="rd-picker" aria-label={kind === "slash" ? "Commands" : "Files"}>
      {picks.map((p, i) => {
        const cut = p.name.lastIndexOf("/") + 1;
        return (
          <button
            key={p.name}
            id={`rd-pick-${i}`}
            data-i={i}
            role="option"
            aria-selected={i === at}
            className={`rd-pick${i === at ? " is-at" : ""}`}
            // Before the box loses focus: it keeps the caret.
            onPointerDown={(e) => {
              e.preventDefault();
              if (e.button === 0) onChoose(p);
            }}
            onMouseMove={(e) => (e.movementX || e.movementY) && i !== at && onHover(i)}
          >
            {kind === "slash" ? (
              <>
                <span className="rd-pick-name">/{p.name}</span>
                {p.description && <span className="rd-pick-about">{p.description}</span>}
                {p.skill && <span className="rd-pick-tag">Project skill</span>}
              </>
            ) : (
              <>
                <span className="rd-pick-name">{p.name.slice(cut)}</span>
                <span className="rd-pick-about">{p.name.slice(0, cut)}</span>
              </>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** A todo's mark: a circle to do, a dotted one under way, a checked one
 *  done. */
function TodoMark({ status }: { status: TodoStatus }) {
  return (
    <svg className="rd-todo-mark" width="14" height="14" viewBox="0 0 16 16" aria-hidden>
      <circle
        cx="8"
        cy="8"
        r="6.25"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeDasharray={status === "in_progress" ? "2 2.2" : undefined}
      />
      {status === "completed" && (
        <path d="M5.2 8.3l1.9 1.9 3.7-4" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
      )}
    </svg>
  );
}

const TODO_SAID: Record<TodoStatus, string> = { pending: "To do", in_progress: "Under way", completed: "Done" };

/** A todo list: the one under way in medium weight, done ones struck
 *  through.
 *  Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
 *  src/renderer/src/components/native-chat/tools/tasks/NativeChatTaskList.tsx */
function TodoList({ todos }: { todos: Todo[] }) {
  return (
    <ul className="rd-todos" aria-label="Tasks">
      {todos.map((t, i) => (
        <li key={i} className={`rd-todo is-${t.status}`}>
          <TodoMark status={t.status} />
          <span className="sr-only">{TODO_SAID[t.status]}: </span>
          <span className="rd-todo-text">{t.content}</span>
        </li>
      ))}
    </ul>
  );
}

/** The thread's todo list over the reply box while some of it is left: how
 *  many are done and what's under way, opening to the whole list.
 *  Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
 *  src/renderer/src/components/native-chat/tools/tasks/NativeChatDockedTaskList.tsx */
function DockedTodos({ todos }: { todos: Todo[] }) {
  const now = currentTodo(todos);
  return (
    <details className="rd-open rd-docked-todos">
      <summary>
        <span className="rd-docked-now">{now ?? "Tasks"}</span>
        <span className="rd-docked-count" aria-label={`${todosDone(todos).replace("/", " of ")} done`}>
          {todosDone(todos)}
        </span>
        <span className="rd-open-fold" aria-hidden />
      </summary>
      <TodoList todos={todos} />
    </details>
  );
}

/** How long the turn under way has run, ticking. */
function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  if (!since) return null;
  return <span className="rd-elapsed">{clock((now - since) / 1000)}</span>;
}

type Undecided = ReturnType<typeof openDecisions>[number];

const NO_TAPS = { entry: -1, picks: {}, seen: {} };

/** Decisions left open on earlier replies, folded to a line above the box.
 *  An option puts its answer in the box, said against that reply. */
function OpenDecisions({
  open,
  onShow,
  onAnswer,
  onDismiss,
}: {
  open: Undecided[];
  onShow: (n: number) => void;
  onAnswer: (d: Undecided, n: number, letter: string) => void;
  onDismiss: (d: Undecided) => void;
}) {
  const count = open.reduce((k, d) => k + d.asks.length, 0);
  return (
    <details className="rd-open">
      {/* Stays at the top while the list scrolls, with Hide at the right to
          fold it from wherever you are. */}
      <summary>
        <span>{count === 1 ? "1 earlier decision still open" : `${count} earlier decisions still open`}</span>
        <span className="rd-open-fold" aria-hidden />
      </summary>
      {open.map((d) => (
        <div key={d.entry} className="rd-open-reply">
          <div className="rd-open-head">
            <button className="link-btn rd-quote" onClick={() => onShow(d.entry)} title="Show this reply">
              “{d.quote}”
            </button>
            <button className="link-btn" onClick={() => onDismiss(d)} aria-label="Put these away" title="Put these away">
              ×
            </button>
          </div>
          {d.asks.map((a) => (
            <div key={a.n} className="rd-q">
              <AskText n={a.n} text={a.text} />
              <span className="rd-opts">
                {a.options.map((o) => (
                  <button key={o.letter} className="rd-opt" onClick={() => onAnswer(d, a.n, o.letter)}>
                    <b>{o.letter}</b> <span dangerouslySetInnerHTML={{ __html: toHtml(o.label, true) }} />
                  </button>
                ))}
                <button className="rd-opt rd-decline" onClick={() => onAnswer(d, a.n, DECLINE)} title={`Answer "${a.n}: ${DECLINE}": none of these`}>
                  Decline
                </button>
              </span>
            </div>
          ))}
        </div>
      ))}
    </details>
  );
}

const EDIT_TOOLS = new Set(["Edit", "MultiEdit", "Write", "NotebookEdit"]);

/** A run of tool calls, said in one sentence that opens to each call: a
 *  live run's sentence pulses, a finished one gets a check, and what failed
 *  is counted beside it. A command says how long it took, and its exit code
 *  when it failed.
 *  Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
 *  src/renderer/src/components/native-chat/tools/runs/NativeChatToolRun.tsx */
function Steps({
  entry,
  root,
  fresh,
  live,
  plans,
  agents,
  onOpenAgent,
}: {
  entry: Entry;
  root: string;
  fresh: boolean;
  live: boolean;
  plans: Plans;
  /** Where the thread is, for how its subagents are going. */
  agents: SubagentLive;
  onOpenAgent?: (sub: Subagent) => void;
}) {
  const rel = (t: string) => (root && t.startsWith(`${root}/`) ? t.slice(root.length + 1) : t);
  // Subagents get rows of their own under the run, in view without opening it.
  const others = entry.steps.filter((s) => !isSubagentStep(s));
  const subs = entry.steps.flatMap((s) => {
    const sub = subagentOf(s, { running: agents.running, thisTurn: entry.n > agents.turnFrom });
    return sub ? [sub] : [];
  });
  const failed = failedSteps(others);
  const running = live && others.some((s) => s.ok === null);
  const done = !running && others.every((s) => s.ok === true);
  // The plan as this run left it, under its last step that set or read it.
  const plan = runPlan(entry, plans);
  const rows = subs.length > 0 && (
    <div className={`rd-subs${fresh ? " is-new" : ""}`}>
      {subs.map((sub, i) => (
        <SubagentRow key={sub.call ?? i} sub={sub} onOpen={sub.call ? onOpenAgent : undefined} />
      ))}
    </div>
  );
  if (!others.length) return rows || null;
  return (
    <>
      <details className={`rd-steps${failed ? " has-failed" : ""}${fresh ? " is-new" : ""}`}>
        <summary aria-live="polite">
          <span className={`rd-steps-say${running ? " is-live" : ""}`}>{stepsSentence(others, running)}</span>
          {failed > 0 && <span className="rd-steps-failed"> · {failed} failed</span>}
          {done && (
            <span className="rd-steps-done" aria-label="All done">
              ✓
            </span>
          )}
        </summary>
        <ul>
          {entry.steps.map((s, i) => {
            if (isSubagentStep(s)) return null;
            const took = s.tool === "Bash" ? stepTook(s) : null;
            const exit = stepExit(s);
            const change = s.detail && EDIT_TOOLS.has(s.tool) && s.ok !== false ? parseStepDiff(s.detail) : null;
            const planned = isPlanStep(s);
            // A Task step names its task; a TodoWrite's list says it all.
            const named = s.tool === "TaskCreate" ? s.target : plans.named.get(stepKey(entry.n, i));
            return (
              <li key={i}>
                <span className={`ts-mark ${s.ok === null ? "is-pending" : s.ok ? "is-ok" : "is-bad"}`} aria-hidden>
                  {s.ok === null ? "…" : s.ok ? "✓" : "✕"}
                </span>
                <span className="rd-tool">{planned ? planStepSaid(s) : s.tool.replace(/^mcp__.+?__/, "")}</span>
                {planned
                  ? named && <span className="rd-task-name">{named}</span>
                  : s.target && <code title={s.target}>{rel(s.target)}</code>}
                {plan?.at === i && plan.list.length > 0 && <TodoList todos={plan.list} />}
                {(exit || took || change) && (
                  <span className="rd-step-meta">
                    {change && <Counts added={change.added} removed={change.removed} />}
                    {change?.truncated && <span>Diff truncated</span>}
                    {exit && <span className="is-bad">{exit}</span>}
                    {took && <span>{took}</span>}
                  </span>
                )}
                {s.detail && <StepDetail detail={s.detail} failed={s.ok === false} output={s.ok === false || s.tool === "Bash"} />}
              </li>
            );
          })}
        </ul>
      </details>
      {rows}
    </>
  );
}

/** Where a thread is, for its subagent rows: whether it runs, and the
 *  entry its turn under way started at. */
interface SubagentLive {
  running: boolean;
  turnFrom: number;
}

/** The time now, a second at a time while `on`. */
function useNow(on: boolean): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [on]);
  return now;
}

/** A subagent's mark: a turning ring while it runs (a dotted one when
 *  motion is reduced), a check when done, a cross when it failed, a bar when
 *  it stopped without word back. Drawn like the todo marks. */
function SubagentMark({ state }: { state: SubagentState }) {
  return (
    <svg className={`rd-sub-mark is-${state}`} width="14" height="14" viewBox="0 0 16 16" aria-hidden>
      {state === "running" ? (
        <circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.3" strokeDasharray="13 26.3" strokeLinecap="round" />
      ) : (
        <circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.3" />
      )}
      {state === "done" && (
        <path d="M5.2 8.3l1.9 1.9 3.7-4" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
      )}
      {state === "failed" && <path d="M6 6l4 4M10 6l-4 4" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />}
      {state === "stopped" && <path d="M5.5 8h5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />}
    </svg>
  );
}

/** How long a subagent has run, ticking while it does, and what it spent.
 *  The ticking digits stay out of what a screen reader announces. */
function SubagentFacts({ sub, kind = true }: { sub: Subagent; kind?: boolean }) {
  const running = sub.state === "running";
  const time = subagentClock(sub, useNow(running));
  return (
    <span className="rd-sub-facts">
      {kind && sub.kind && <span className="rd-sub-kind">{sub.kind}</span>}
      {time && <span aria-hidden={running || undefined}>{time}</span>}
      {sub.tokens !== undefined && <span>{tokensLine(sub.tokens)}</span>}
    </span>
  );
}

/** A subagent as a row: how it's going, what it was sent to do, its kind,
 *  how long it's run and what it spent. A click opens what it did.
 *  Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
 *  src/renderer/src/components/native-chat/subagents/NativeChatSubagentRun.tsx,
 *  src/renderer/src/components/native-chat/subagents/NativeChatSubagentHead.tsx */
function SubagentRow({ sub, onOpen }: { sub: Subagent; onOpen?: (sub: Subagent) => void }) {
  const inner = (
    <>
      <SubagentMark state={sub.state} />
      <span className="sr-only">{stateLine(sub)}: </span>
      <span className="rd-sub-about">{sub.about}</span>
      <SubagentFacts sub={sub} />
      {onOpen && (
        <svg className="rd-sub-open" width="12" height="12" viewBox="0 0 16 16" aria-hidden>
          <path d="M6 3.5L10.5 8 6 12.5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
    </>
  );
  return onOpen ? (
    <button type="button" className={`rd-sub is-${sub.state}`} onClick={() => onOpen(sub)} title="Open what this subagent did">
      {inner}
    </button>
  ) : (
    <div className={`rd-sub is-${sub.state}`}>{inner}</div>
  );
}

/** `sub` as its row in `entries` says it is now, or as it was when it was
 *  opened if they don't have it. `live` says where the thread is at an entry. */
function follow(sub: Subagent, entries: Entry[], live: (e: Entry) => { running: boolean; thisTurn: boolean }): Subagent {
  for (const e of entries) for (const s of e.steps) if (s.id === sub.call) return subagentOf(s, live(e)) ?? sub;
  return sub;
}

/** What a subagent did, read as it grows: from transcript.rs, or made up in
 *  the browser preview. Read again while it runs; nothing for no subagent. */
function useSubagentTranscript(session: string, sub: Subagent | null): Transcript | null | undefined {
  // What was read, and for which call: another call shows nothing until read.
  const [got, setGot] = useState<{ call: string; t: Transcript | null } | null>(null);
  const call = sub?.call ?? "";
  const running = sub?.state === "running";
  useEffect(() => {
    if (!call) return;
    let live = true;
    const read = async () => {
      let t: Transcript | null = null;
      try {
        t = isPreview()
          ? await (await import("../nebula/mockThread")).mockSubagent(call)
          : await invoke<Transcript | null>("subagent_transcript", { session, call, agent: sub?.agentId ?? null, from: null });
      } catch {
        // No log to read: the sheet says so.
      }
      if (!live) return;
      // Nothing new: keep what's shown as it is.
      setGot((prev) =>
        prev?.call === call && prev.t && t && JSON.stringify(prev.t.entries) === JSON.stringify(t.entries) ? prev : { call, t },
      );
    };
    void read();
    const timer = running ? window.setInterval(read, 2500) : undefined;
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [session, call, sub?.agentId, running]);
  return call && got?.call === call ? got.t : undefined;
}

/** What a subagent was asked, folded to a line like thinking is: the
 *  prompts are long, and written for it, not for you. */
function SubagentPrompt({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rd-thought rd-sub-prompt">
      <button className={`rd-thought-line${open ? " is-open" : ""}`} aria-expanded={open} onClick={() => setOpen(!open)}>
        What it was asked
      </button>
      {open && (
        <div className="rd-thought-body" tabIndex={0}>
          <Md text={text} />
        </div>
      )}
    </div>
  );
}

const TABBABLE = 'a[href], button:not(:disabled), input:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex="-1"])';

/** Tab and Shift+Tab wrap inside the sheet.
 *  Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
 *  src/renderer/src/components/native-chat/subagents/native-chat-subagent-sheet-tab.ts */
function trapTab(e: React.KeyboardEvent, sheet: HTMLElement) {
  if (e.key !== "Tab" || e.altKey || e.ctrlKey || e.metaKey) return;
  const items = [...sheet.querySelectorAll<HTMLElement>(TABBABLE)].filter((el) => el.offsetParent !== null);
  const first = items[0];
  const last = items[items.length - 1];
  const active = document.activeElement;
  const to = !first ? sheet : e.shiftKey ? (active === first || active === sheet ? last : null) : active === last ? first : null;
  if (to) {
    e.preventDefault();
    to.focus();
  }
}

/** A subagent's own thread in a sheet over most of the Read pane: what it
 *  was asked, then its steps and replies, set as the thread's are. Esc or a
 *  click outside closes it; Back goes to the subagent that sent this one.
 *  Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
 *  src/renderer/src/components/native-chat/subagents/NativeChatSubagentSheet.tsx,
 *  src/renderer/src/components/native-chat/subagents/NativeChatSubagentSheetHeader.tsx */
function SubagentSheet({
  sub,
  session,
  root,
  running,
  back,
  onOpen,
  onBack,
  onClose,
}: {
  sub: Subagent;
  session: string;
  root: string;
  /** Whether the thread it's from still runs. */
  running: boolean;
  /** The subagent that sent this one, to go back to. */
  back: Subagent | null;
  onOpen: (sub: Subagent) => void;
  onBack: () => void;
  onClose: () => void;
}) {
  const t = useSubagentTranscript(session, sub);
  // Focus starts on what scrolls, so the arrow keys and Space read on.
  const body = useRef<HTMLDivElement>(null);
  const entries = useMemo(() => t?.entries ?? [], [t]);
  const plans = useMemo(() => replayPlans(entries), [entries]);
  const last = entries[entries.length - 1];
  // Its own subagents are going while it is.
  const agents = useMemo(() => ({ running: running && sub.state === "running", turnFrom: -1 }), [running, sub.state]);
  useLayoutEffect(() => {
    body.current?.focus({ preventScroll: true });
  }, [sub.call]);
  return (
    <>
      <div className="rd-sheet-scrim" aria-hidden onClick={onClose} />
      <div
        className="rd-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="rd-sheet-title"
        tabIndex={-1}
        onKeyDown={(e) => {
          trapTab(e, e.currentTarget);
          if (e.key === "Escape" && !e.nativeEvent.isComposing) {
            e.preventDefault();
            e.stopPropagation();
            if (back) onBack();
            else onClose();
          }
        }}
      >
        <div className="rd-sheet-head">
          {back && (
            <button type="button" className="link-btn rd-sheet-back" onClick={onBack} title={`Back to ${back.about}`}>
              ‹ Back
            </button>
          )}
          <SubagentMark state={sub.state} />
          <h3 id="rd-sheet-title" className="rd-sheet-title" title={sub.about}>
            {sub.about}
          </h3>
          {sub.kind && <span className="rd-sheet-kind">{sub.kind}</span>}
          <span className="rd-sheet-state" aria-live="polite">
            {stateLine(sub)}
            <SubagentFacts sub={sub} kind={false} />
          </span>
          <button type="button" className="rd-sheet-close" onClick={onClose} aria-label="Close" title="Close (Esc)">
            ×
          </button>
        </div>
        <div className="rd-sheet-body" ref={body} tabIndex={-1}>
          <div className="rd-col">
            {t === undefined ? (
              <p className="rd-note">Reading what it did…</p>
            ) : !entries.length ? (
              <p className="rd-note">{sub.state === "running" ? "Nothing from it yet." : "Its log isn't on this Mac."}</p>
            ) : (
              entries.map((e, i) => (
                <Fragment key={e.n}>
                  {e.thought && e.kind !== "you" && <Thought thought={e.thought} />}
                  {e.kind === "you" ? (
                    i === 0 ? (
                      <SubagentPrompt text={e.text} />
                    ) : (
                      <div className="rd-you">{e.text}</div>
                    )
                  ) : e.kind === "claude" ? (
                    <div className="rd-reply">
                      <Md text={e.text} />
                    </div>
                  ) : e.kind === "steps" ? (
                    <Steps
                      entry={e}
                      root={root}
                      fresh={false}
                      live={sub.state === "running" && e === last}
                      plans={plans}
                      agents={agents}
                      onOpenAgent={onOpen}
                    />
                  ) : (
                    <p className="rd-note">Stopped</p>
                  )}
                </Fragment>
              ))
            )}
            {sub.state === "running" && entries.length > 0 && (
              <p className="rd-note rd-working">
                <span className="rd-pulse" aria-hidden />
                <span className="rd-doing">{last && liveStep(entries, false) ? doingLine(liveStep(entries, false)!) : "Working…"}</span>
              </p>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

/** The thread as something to read: your prompts, Claude's replies set as
 *  prose, and the work between them folded to a line each. Replies go in
 *  from the box at the bottom. */
export function Reader({
  agent,
  root,
  onTerminal,
  question,
  onPick,
}: {
  agent: Agent;
  root: string;
  onTerminal: () => void;
  question: Question | null;
  onPick: (c: Choice) => void;
}) {
  const t = useTranscript(agent);
  const state = useAppState();
  // The project guard's ask (S32): a thread about to leave its project.
  const leaving = question ? leavingProject(question) : null;
  // Its turn is over and only subagents are out: it reads what you send now,
  // as its terminal would, though the daemon still says running.
  const turnEndedAt = t?.turnEndedAt ?? null;
  const atPrompt = heldAtPrompt(agent, turnEndedAt);
  // Every picture the thread shows, in order, for the preview to step through.
  const gallery = useMemo(
    () => [
      ...new Set(
        (t?.entries ?? []).flatMap((e) =>
          e.kind === "claude" ? readCard(e.text).images : e.kind === "you" ? picturesIn(e.text).map((p) => p.path) : [],
        ),
      ),
    ],
    [t?.entries],
  );
  const where = useMemo(() => {
    const project = state.worktrees[agent.worktree_id]?.project_id;
    const pr = Object.values(state.worktrees)
      .filter((w) => w.project_id === project)
      .map((w) => state.prs[w.id])
      .find((p) => p?.kind === "found");
    return { from: agent.id, root, prUrl: pr?.kind === "found" ? pr.pr.url : null, turnEndedAt, gallery };
  }, [agent.id, agent.worktree_id, root, state.worktrees, state.prs, turnEndedAt, gallery]);
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const lastTop = useRef(0);
  // Entries there when the thread opened sit still; later ones arrive.
  const known = useRef<number | null>(null);
  if (t && known.current === null) known.current = t.entries.length ? t.entries[t.entries.length - 1].n : -1;
  const fresh = (e: Entry) => known.current !== null && e.n > known.current;
  const lastN = useRef<number | null>(null);
  // Where you'd read to last time, and what that makes of the thread as it
  // opened: a line where the new part starts, earlier turns folded away.
  const plan = useRef<ReturnType<typeof readPlan> | null>(null);
  if (t && !plan.current) plan.current = readPlan(t.entries, readTo(agent.id));
  const [unfolded, setUnfolded] = useState(false);
  const foldTo = unfolded ? null : (plan.current?.foldTo ?? null);
  const seenAll = () => lastN.current !== null && markRead(agent.id, lastN.current);
  // Something arrived below while you were scrolled up.
  const [behind, setBehind] = useState(false);
  const [draft, setDraftState] = useState(() => draftFor(agent.id));
  const setDraft = (text: string) => {
    keepDraft(agent.id, text);
    setDraftState(text);
    // Text set from elsewhere leaves the caret at its end, so a picker
    // doesn't open on where it used to be. Typing sets it right after.
    setCaret(text.length);
  };
  // What you typed in the terminal and didn't send comes over into the box,
  // and off the terminal's line: left there, it would go out unseen in
  // front of whatever you send from here.
  useEffect(() => {
    if (!agent.alive || agent.status === "needs_feedback") return;
    const line = unsentLine(agent.id);
    if (!line?.trim()) return;
    sendInput({ Agent: agent.id }, rubOut(line)).then(
      () => {
        const had = draftFor(agent.id);
        setDraft(had.trim() ? `${had.trimEnd()}\n${line}` : line);
      },
      () => {},
    );
  }, []);
  // A glide down to the latest is under way; resizes leave it be.
  const gliding = useRef(false);
  const waiting = agent.status === "needs_feedback";
  // Answers tapped on the latest reply, until you send them, with the
  // version of each decision they were tapped on: one tapped on a version
  // that's no longer up doesn't go (see `stale`).
  const [tapped, setTapped] = useState<{ entry: number; picks: Record<number, string>; seen: Record<number, Seen> }>(NO_TAPS);
  const latest = useMemo(() => {
    const all = t?.entries ?? [];
    const last = [...all].reverse().find((e) => e.kind === "claude");
    return last && !all.some((e) => e.kind === "you" && e.n > last.n) ? last.n : -1;
  }, [t?.entries]);
  // Answers queued while it works, shown as sent until your message lands.
  const [queued, setQueued] = useState<{ entry: number; picks: Record<number, string>; text: string; how: "sent" | "queued" }>({
    entry: -1,
    picks: {},
    text: "",
    how: "sent",
  });
  // Decisions whose answer was held back because the card changed under it,
  // marked until you pick on them again; `flash` plays the mark again.
  const [changed, setChanged] = useState<{ entry: number; ns: number[]; flash: number }>({ entry: -1, ns: [], flash: 0 });
  // Catch me up was asked after this entry, at this time; the button stays
  // busy until a reply follows your ask, or the agent stops after it went
  // out. A queued ask (`queued` is its id in the queue) goes out when the
  // turn before it ends; taken back or edited instead, it's not coming.
  const [catching, setCatching] = useState<{ after: number; at: number; queued: string | null } | null>(null);
  const queue = state.queue[agent.id];
  const caughtUp = useMemo(() => {
    if (catching === null) return false;
    const { queued } = catching;
    const sent = queued === null ? catching.at : queuedSentAt(queued);
    if (sent === undefined) return !(queue ?? []).some((q) => q.id === queued);
    const all = t?.entries ?? [];
    const ask = all.find((e) => e.kind === "you" && e.n > catching.after && e.text.trim() === CATCH_UP);
    if (ask && all.some((e) => e.kind === "claude" && e.n > ask.n)) return true;
    return agent.status !== "running" && agent.status_changed_at > sent;
  }, [catching, queue, t?.entries, agent.status, agent.status_changed_at]);
  useEffect(() => {
    if (caughtUp) setCatching(null);
  }, [caughtUp]);
  // A reply on its way, shown in the thread until the agent's copy lands.
  const [outbox, setOutbox] = useState<{ text: string; after: number; sent: boolean } | null>(null);
  // The thread's own copy of a reply you sent takes the Sending bubble's
  // place, which already rose in, so it doesn't rise a second time.
  const landedN = outbox ? (t?.entries ?? []).find((e) => e.kind === "you" && e.n > outbox.after)?.n : undefined;
  const landed = landedN !== undefined;
  // A queued message you took back out of the queue no longer counts.
  const stillGoing = queued.how === "sent" || (getState().queue[agent.id] ?? []).some((q) => q.text === queued.text);
  // What you answered each earlier reply with, read from the message after it.
  const answered = useMemo(() => {
    const out: Record<number, Record<number, string>> = {};
    let reply = -1;
    for (const e of t?.entries ?? []) {
      if (e.kind === "claude" && readCard(e.text).asks.length) reply = e.n;
      else if (e.kind === "you" && reply >= 0) {
        // A message pointing at a reply says which first, then the answers.
        const said = answersSaid(e.text);
        out[reply] = Object.keys(said).length ? said : answersSaid(e.text.split(/\n\s*\n/).slice(1).join("\n\n"));
        reply = -1;
      }
    }
    return out;
  }, [t?.entries]);
  // A command run outside any turn: the status won't say, so this does.
  const runs = state.shellRuns[agent.id];
  const run = runs?.[0];
  const runStep = useMemo(() => (run ? ({ tool: "Bash", target: run.command, ok: null } as const) : null), [run]);
  // The step under way, said as what it's doing; its kind and the run's
  // failed steps are for the cat on the working line.
  const { doing, act, failed } = useMemo(() => {
    const last = t?.entries[t.entries.length - 1];
    const steps = last?.kind === "steps" ? last.steps : [];
    const live = liveStep(t?.entries, !!run);
    return {
      doing: live ? doingLine(live) : null,
      act: live ? actOf(live) : null,
      failed: steps.filter((s) => s.ok === false).length,
    };
  }, [t?.entries, !!run]);
  useEffect(() => {
    for (const r of runs ?? []) {
      const step = stepOf(r, t?.entries ?? []);
      if (!step) continue;
      endRun(agent.id, r);
      if (step.ok === null) flash("It's still going in the background. The Terminal view has it.", 6000);
    }
  }, [runs, t?.entries, agent.id]);
  const latestCard = useMemo(() => {
    const e = t?.entries.find((x) => x.n === latest);
    return e ? readCard(e.text) : null;
  }, [t?.entries, latest]);
  // Taps made on a version of a decision that isn't the one up now: the
  // reply was replaced, a newer one came, or it asks differently.
  const stale = useMemo(() => stalePicks(tapped.picks, tapped.seen, latest, latestCard), [tapped, latest, latestCard]);
  const picks = useMemo(
    () => (stale.length ? Object.fromEntries(Object.entries(tapped.picks).filter(([n]) => !stale.includes(Number(n)))) : tapped.picks),
    [tapped.picks, stale],
  );
  const changedNow = [...new Set([...(changed.entry === latest ? changed.ns : []), ...stale])];
  // Taps, each kept with the version of its decision on the card now.
  const tap = (next: Record<number, string>) => {
    const seen: Record<number, Seen> = {};
    for (const [n, l] of Object.entries(next)) {
      const at = l && latestCard ? seenOf(latestCard, latest, Number(n)) : null;
      if (at) seen[Number(n)] = at;
    }
    setTapped({ entry: latest, picks: next, seen });
    const left = changed.ns.filter((n) => !next[n]);
    if (left.length !== changed.ns.length) setChanged((c) => ({ ...c, ns: left }));
  };
  const latestThread = useMemo(() => (t && latest >= 0 ? { n: latest, entries: t.entries } : undefined), [t?.entries, latest]);
  // The PRs the latest reply's verdict waits on, once they've all landed.
  const prsLanded = useLanded(state.worktrees[agent.worktree_id]?.path, latestCard?.verdict ?? null);
  // Status cards asked for on their own while it says something's running.
  const latestAt = t?.entries.find((x) => x.n === latest)?.at ?? null;
  const checkIn = useCheckIn(agent, latestCard?.verdict, latestAt);
  // Answers typed or dictated into the box ("2 a, 3 b") light up as taps.
  const typed = typedAnswers(latestCard, draft);
  const shown = { ...typed.picks, ...Object.fromEntries(Object.entries(picks).filter(([, l]) => l)) };
  const showQueued = queued.entry === latest && stillGoing && !answerText(shown, "");
  const pick = (n: number, letter: string) => {
    // Tapping takes over the typed answers, so they aren't said twice.
    const base = Object.keys(typed.picks).length ? { ...typed.picks, ...picks } : picks;
    if (Object.keys(typed.picks).length) setDraft(typed.rest);
    tap({ ...base, [n]: base[n] === letter ? "" : letter });
  };
  // Opening the Read view from its switch puts you in the thread, so ⌘F and
  // ⌘↑ work at once; a box you're typing in keeps its focus.
  useEffect(() => {
    // Come here with Send & next: straight into the reply box.
    if (focusBoxNext) {
      focusBoxNext = false;
      // A frame on: the terminal behind takes focus as it attaches.
      if (box.current) return void requestAnimationFrame(() => box.current?.focus({ preventScroll: true }));
    }
    const at = document.activeElement;
    if (!at || at === document.body || at.closest("[role=radiogroup]")) scroller.current?.focus({ preventScroll: true });
  }, []);
  // ⌘F finds in the thread while you're in it; ⌘↑/⌘↓ go from one of your
  // messages to the one before or after, ⇧⌘↑/⇧⌘↓ to either end.
  const [finding, setFinding] = useState(false);
  const readerEl = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const inside = readerEl.current?.contains(document.activeElement);
      // Under a subagent's sheet the thread is out of reach, keys and all.
      if (!e.metaKey || e.altKey || e.ctrlKey || !inside || sheetAgent) return;
      if (e.key === "f") {
        e.preventDefault();
        setUnfolded(true);
        setFinding(true);
        return;
      }
      // ⌘↵ after tapping an option, as from the box: send, then the next
      // thread. On a terminal prompt there's nothing to send: just go on.
      if (e.key === "Enter" && !e.shiftKey && !(document.activeElement as HTMLElement).matches("textarea, input")) {
        e.preventDefault();
        if (e.repeat) return;
        if (waiting) goNext();
        else void send(!!nextUp);
        return;
      }
      if ((e.key !== "ArrowUp" && e.key !== "ArrowDown") || (document.activeElement as HTMLElement).matches("textarea, input")) return;
      const el = scroller.current;
      if (!el) return;
      e.preventDefault();
      const up = e.key === "ArrowUp";
      if (e.shiftKey) {
        if (up) {
          setUnfolded(true);
          stick.current = false;
          el.scrollTop = 0;
        } else toBottom("auto");
        return;
      }
      const top = el.getBoundingClientRect().top;
      const mine = [...el.querySelectorAll<HTMLElement>(".rd-you:not(.is-queued, .is-sending)")];
      const next = up
        ? mine.filter((m) => m.getBoundingClientRect().top < top - 4).pop()
        : mine.find((m) => m.getBoundingClientRect().top > top + 20);
      if (next) {
        stick.current = false;
        el.scrollTop += next.getBoundingClientRect().top - top - 16;
      } else if (up && foldTo !== null) setUnfolded(true);
      else if (!up) toBottom("auto");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  // Decisions earlier replies asked that you haven't answered, kept in view
  // until you answer or put them away.
  // Entry numbers start over with each session, so what you put away is kept per session.
  const thread = `${agent.id}:${agent.session_id}`;
  const [dismissed, setDismissed] = useState<Set<number>>(() => dismissedFor.get(thread) ?? new Set());
  useEffect(() => void dismissedFor.set(thread, dismissed), [thread, dismissed]);
  const undecided = useMemo(
    () => openDecisions(t?.entries ?? [], latest).filter((d) => !dismissed.has(d.entry)),
    [t?.entries, latest, dismissed],
  );
  const turns = useMemo(() => turnsOf(t?.entries ?? []), [t?.entries]);
  // Decisions a later reply asks again, and the newest asking of each.
  const revs = useMemo(() => revisions(t?.entries ?? []), [t?.entries]);
  // The latest todo list, over the reply box while some of it is left.
  const plans = useMemo(() => replayPlans(t?.entries ?? []), [t?.entries]);
  const docked = useMemo(() => openTodos(t?.entries ?? [], plans), [t?.entries, plans]);
  // Subagents: how they're going reads off the thread's own status, and one
  // opens in a sheet over the pane (one it sent opens over that, with Back).
  const agents = useMemo(
    () => ({ running: subagentsRunning(agent.status), turnFrom: turnStart(t?.entries ?? []) }),
    [agent.status, t?.entries],
  );
  // The sheets open, kept with the thread they were opened in: another
  // thread starts with none.
  const [sheetsOpen, setSheetsOpen] = useState<{ thread: string; subs: Subagent[] }>({ thread, subs: [] });
  const sheets = sheetsOpen.thread === thread ? sheetsOpen.subs : [];
  const setSheets = (change: (was: Subagent[]) => Subagent[]) =>
    setSheetsOpen((o) => ({ thread, subs: change(o.thread === thread ? o.subs : []) }));
  const opener = useRef<HTMLElement | null>(null);
  const openAgent = (sub: Subagent) => {
    if (!sheets.length) opener.current = document.activeElement as HTMLElement | null;
    setSheets((was) => [...was, sub]);
  };
  const closeSheets = () => {
    setSheets(() => []);
    // Back to the row it was opened from.
    requestAnimationFrame(() => opener.current?.focus({ preventScroll: true }));
  };
  // A sheet follows its row as things move on: one opened from the thread,
  // the thread's row; one opened from a subagent's sheet, the row in that
  // subagent's thread, read again here while it shows.
  const first = useMemo(
    () => (sheets[0] ? follow(sheets[0], t?.entries ?? [], (e) => ({ running: agents.running, thisTurn: e.n > agents.turnFrom })) : null),
    [sheets, t?.entries, agents],
  );
  const parent = sheets.length === 2 ? first : sheets.length > 2 ? sheets[sheets.length - 2] : null;
  const parentThread = useSubagentTranscript(agent.session_id ?? "", parent);
  const sheetAgent =
    sheets.length <= 1
      ? first
      : follow(sheets[sheets.length - 1], parentThread?.entries ?? [], () => ({
          running: agents.running && parent?.state === "running",
          thisTurn: true,
        }));
  // The turn you're reading, lit on the rail, and what its hover card says.
  const [activeTurn, setActiveTurn] = useState<number | null>(null);
  const turnPreview = (n: number) => {
    const all = t?.entries ?? [];
    const at = all.findIndex((e) => e.n === n);
    const next = all.findIndex((e, i) => i > at && e.kind === "you");
    const reply = all
      .slice(at + 1, next < 0 ? undefined : next)
      .filter((e) => e.kind === "claude")
      .pop();
    const card = reply ? readCard(reply.text) : null;
    return {
      prompt: plainPreview(all[at]?.text ?? ""),
      reply: reply ? plainPreview(card?.headline ? `${card.headline} ${card.body}` : reply.text) : "",
    };
  };
  const readingAt = useRef(0);
  const findActiveTurn = () => {
    cancelAnimationFrame(readingAt.current);
    readingAt.current = requestAnimationFrame(() => {
      const el = scroller.current;
      if (!el) return;
      const line = el.getBoundingClientRect().top + el.clientHeight / 3;
      let at: number | null = null;
      for (const you of el.querySelectorAll<HTMLElement>(".rd-you[data-n]")) {
        if (you.getBoundingClientRect().top > line) break;
        at = Number(you.dataset.n);
      }
      setActiveTurn(at);
    });
  };
  useEffect(() => () => cancelAnimationFrame(readingAt.current), []);
  // A finished turn's work folds behind "Worked for 2m 10s", unless it
  // changed files or opened a PR; a click opens or folds it either way.
  const lastLive = (agent.status === "running" && !atPrompt) || !!state.shellRuns[agent.id]?.length;
  const work = useMemo(() => turnWork(t?.entries ?? [], lastLive), [t?.entries, lastLive]);
  const [turnOpen, setTurnOpen] = useState<Record<number, boolean>>({});
  // What each finished turn changed, shown after its last reply.
  const turnFiles = useMemo(() => {
    const out = new Map<number, ChangedFile[]>();
    const byN = new Map((t?.entries ?? []).map((e) => [e.n, e]));
    for (const w of work.values()) {
      if (!w.ended) continue;
      const files = changedFiles(w.work.map((n) => byN.get(n)!).filter(Boolean));
      if (files.length) out.set(w.reply, files);
    }
    return out;
  }, [work, t?.entries]);
  const unread = plan.current?.unread ?? null;
  const folded = useMemo(() => {
    const out = new Set<number>();
    if (finding) return out;
    for (const w of work.values()) if (!(turnOpen[w.prompt] ?? workShows(w, unread))) w.work.forEach((n) => out.add(n));
    return out;
  }, [work, turnOpen, unread, finding]);
  useEffect(findActiveTurn, [t?.entries, folded]);
  // What you might send next, asked of a cheap model once the latest reply
  // is in and the agent has stopped, offered as chips under it. Only for a
  // reply that's new to you, not an old thread opened to read.
  const nextKey = latest >= 0 ? `${thread}:${latest}` : "";
  const [, setNextGot] = useState(0);
  const next = nextKey ? nextFor.get(nextKey) : undefined;
  // Taken when the thread opens, before opening marks it seen.
  const opened = useMemo(() => ({ unseen: agent.unseen, worked: { current: false } }), [agent.id]);
  if (!isIdle(agent)) opened.worked.current = true;
  const suggesting =
    !!suggestCommand(state.prefs.suggestNext, state.prefs.suggestCommand) &&
    isIdle(agent) &&
    freshReply(opened.unseen, opened.worked.current);
  useEffect(() => {
    if (!nextKey || !suggesting || nextFor.has(nextKey)) return;
    const all = t?.entries ?? [];
    const reply = all.find((e) => e.n === latest)?.text ?? "";
    const you = [...all].reverse().find((e) => e.kind === "you" && e.n < latest)?.text ?? "";
    if (!reply.trim()) return;
    nextFor.set(nextKey, "asking");
    runSuggester(buildSuggestPrompt(you, reply), previewSuggestions).then(
      (text) => {
        nextFor.set(nextKey, readSuggestions(text) ?? []);
        setNextGot((n) => n + 1);
      },
      // Off, missing or slow: no chips, and no asking again for this reply.
      () => nextFor.set(nextKey, []),
    );
  }, [nextKey, suggesting]);
  // A reply kept as a note, in the folder picked in Settings.
  const saveNote = async (text: string) => {
    if (!state.prefs.notesFolder) {
      flash("Pick a notes folder first, in Settings under Read view", 6000);
      return;
    }
    const project = state.projects[state.worktrees[agent.worktree_id]?.project_id ?? ""]?.name ?? "";
    const note = noteFor(text, { thread: agent.name, project, date: new Date().toLocaleDateString("sv") });
    if (isPreview()) return flash(`Saved “${note.name}” to your notes`);
    try {
      const path = await invoke<string>("save_note", { name: note.name, text: note.body });
      flash(`Saved to ${path.split("/").pop()}`);
    } catch (e) {
      flash(`Couldn't save the note: ${e}`, 6000);
    }
  };
  // What's left to ship on this thread's checkout, asked of the agent itself.
  const ship = useMemo((): Ship | null => {
    const g = state.git[agent.worktree_id];
    const wt = state.worktrees[agent.worktree_id];
    if (!g || "error" in g || !wt) return null;
    const kind = shipKind(g, wt);
    if (!kind) return null;
    const what = shipWhat(kind, g.branch ?? "this branch");
    return {
      label: SHIP_LABEL[kind],
      title: `Ask ${agent.name} to ${what}`,
      run: () =>
        void enqueue(agent, shipPrompt(kind, g), { turnEndedAt }).then(
          (how) => flash(how === "queued" ? `Queued for ${agent.name}: ${what}` : `Asked ${agent.name} to ${what}`),
          () => flash(`Couldn't ask ${agent.name} to ${what}`, 6000),
        ),
    };
  }, [state.git, state.worktrees, agent, turnEndedAt]);
  const showReply = (n: number, which = ".rd-reply") => {
    if (foldTo !== null && n < foldTo) setUnfolded(true);
    // After the fold opens, if it had to.
    requestAnimationFrame(() => {
      const el = scroller.current?.querySelector<HTMLElement>(`${which}[data-n="${n}"]`);
      if (!el) return;
      stick.current = false;
      el.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      el.classList.remove("is-flash");
      void el.offsetWidth;
      el.classList.add("is-flash");
    });
  };
  // "Point at this": a reply you want looked at, with a screenshot of how it
  // showed, sent along with whatever you say about it.
  const [pointed, setPointed] = useState<{ entry: number; quote: string; shot: string | null; passage?: boolean } | null>(null);
  // Text selected in a reply, offered as "Reply about this" beside it.
  const [selected, setSelected] = useState<{ entry: number; text: string; x: number; y: number } | null>(null);
  const readSelection = () => {
    const sel = window.getSelection();
    const text = sel?.toString().trim() ?? "";
    const reply = sel?.anchorNode?.parentElement?.closest<HTMLElement>(".rd-reply[data-n]");
    const reader = scroller.current?.parentElement;
    if (!text || !reply || !sel?.rangeCount || !reader || !reply.contains(sel.focusNode)) return setSelected(null);
    const box = sel.getRangeAt(0).getBoundingClientRect();
    const at = reader.getBoundingClientRect();
    setSelected({ entry: Number(reply.dataset.n), text, x: box.left - at.left + box.width / 2, y: box.top - at.top });
  };
  useEffect(() => {
    const clear = () => !window.getSelection()?.toString().trim() && setSelected(null);
    document.addEventListener("selectionchange", clear);
    return () => document.removeEventListener("selectionchange", clear);
  }, []);
  const [pointing, setPointing] = useState<number | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  // The reply box's pickers: `/` at the start for commands and skills, `@`
  // for files. Esc shuts one until the text changes.
  const [caret, setCaret] = useState(0);
  const [pickAt, setPickAt] = useState(0);
  const [pickShut, setPickShut] = useState<string | null>(null);
  const token = useMemo(() => (pickShut === draft ? null : tokenAt(draft, caret)), [draft, caret, pickShut]);
  const offered = usePicks(root, token);
  const picking = !!token && offered.length > 0;
  useEffect(() => setPickAt(0), [token?.kind, token?.query]);
  const pickIt = (p: Pick) => {
    if (!token) return;
    const next = choose(draft, token, p.name);
    setDraft(next.text);
    setCaret(next.caret);
    requestAnimationFrame(() => {
      box.current?.focus();
      box.current?.setSelectionRange(next.caret, next.caret);
    });
  };
  // A file sent here from the Files list lands in the box, ready to say why.
  useEffect(
    () =>
      onDraftAdded((id) => {
        if (id !== agent.id) return;
        setDraftState(draftFor(id));
        requestAnimationFrame(() => {
          const el = box.current;
          if (!el) return;
          el.focus();
          el.setSelectionRange(el.value.length, el.value.length);
        });
      }),
    [agent.id],
  );
  // What the latest card recommends, offered in the empty box like the
  // terminal's ghost text: Tab taps those answers, Enter sends them.
  const recommended = useMemo(() => (latestCard ? suggested(latestCard) : {}), [latestCard]);
  const ghost = !draft && !answerText(picks, "") && !pointed && !showQueued ? answerText(recommended, "") : "";
  const said = answerText(picks, draft);
  const outgoing =
    pointed && said
      ? pointed.passage
        ? passageText(pointed.quote, said)
        : pointerText(pointed.quote, pointed.shot, said)
      : pointed
        ? ""
        : said;
  const point = async (e: Entry) => {
    if (pointing !== null) return;
    setPointing(e.n);
    const saved = await saveMoment().catch(() => null);
    setPointing(null);
    if (saved?.noScreenshot) flash(saved.noScreenshot, 6000);
    setPointed({ entry: e.n, quote: replyQuote(e.text), shot: saved && !saved.noScreenshot ? `${saved.dir}/screenshot.png` : null });
    box.current?.focus();
  };

  // Stay at the bottom while new entries come in, unless you scrolled up;
  // then say something new is below instead.
  useLayoutEffect(() => {
    const el = scroller.current;
    const n = t?.entries.length ? t.entries[t.entries.length - 1].n : null;
    const grew = lastN.current !== null && n !== null && n > lastN.current;
    const opening = lastN.current === null;
    lastN.current = n;
    if (!el) return;
    // Polls hand back a new list even when nothing changed; only arrivals move you.
    // Opening on something new starts you where it starts, not at the end.
    const since = opening ? el.querySelector<HTMLElement>(".rd-since") : null;
    const at = since ? since.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - 24 : 0;
    if (since && at + el.clientHeight < el.scrollHeight) {
      stick.current = false;
      el.scrollTop = at;
      lastTop.current = el.scrollTop;
      setBehind(true);
    } else if (stick.current && (grew || opening)) toBottom(opening ? "auto" : "smooth");
    else if (grew) setBehind(true);
    if (stick.current) seenAll();
  }, [t?.entries]);

  // Pictures and folds change the height after the entries land; stay at
  // the bottom through that too.
  useEffect(() => {
    const el = scroller.current;
    const col = el?.firstElementChild;
    if (!el || !col) return;
    const watch = new ResizeObserver(() => {
      if (stick.current && !gliding.current) el.scrollTop = el.scrollHeight;
    });
    watch.observe(col);
    return () => watch.disconnect();
  }, [!t]);

  const toBottom = (how: ScrollBehavior) => {
    const el = scroller.current;
    if (!el) return;
    stick.current = true;
    setBehind(false);
    const smooth = how === "smooth" && !matchMedia("(prefers-reduced-motion: reduce)").matches;
    gliding.current = smooth;
    // WebKit has no scrollend; reaching the bottom ends the glide, or this.
    if (smooth) window.setTimeout(() => (gliding.current = false), 700);
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
  };

  // Behind a queued prompt, a reply still waits its turn.
  const canSend = isIdle(agent) || (atPrompt && !queue?.length);
  // The next thread waiting on you, as Decisions lists them: Send & next
  // answers this one and opens that, so a round of answers needs no hunting.
  // Taken in the list's order from where this thread is, so skipping goes on
  // down the list rather than back and forth between the top two.
  const waitingNow = useWaiting();
  const nextUp = useMemo(() => {
    const order = (waitingNow ?? []).filter((w) => !w.agent.archived && justSent.get(w.agent.id) !== w.agent.status_changed_at);
    const i = order.findIndex((w) => w.agent.id === agent.id);
    if (i < 0) return order[0] ?? null;
    return order.length > 1 ? order[(i + 1) % order.length] : null;
  }, [waitingNow, agent.id]);
  // A send under way: a second ⌘↵ mustn't leave before it's known to have gone.
  const sending = useRef(false);
  const goNext = () => {
    if (!nextUp || sending.current) return;
    focusBoxNext = true;
    const a = nextUp.agent;
    setState((s) => ({ selectedProject: s.worktrees[a.worktree_id]?.project_id ?? s.selectedProject, selectedSession: { Agent: a.id } }));
  };
  const send = async (thenNext = false) => {
    const text = outgoing;
    if (sending.current) return;
    // A decision changed after you tapped it: its answer doesn't go, and
    // nothing else does either until you've picked on what's up now. (Once
    // you've spoken since the reply, there's nothing up to answer.)
    if (stale.length && latest >= 0) {
      setTapped((was) => ({
        ...was,
        picks: Object.fromEntries(Object.entries(was.picks).filter(([n]) => !stale.includes(Number(n)))),
        seen: Object.fromEntries(Object.entries(was.seen).filter(([n]) => !stale.includes(Number(n)))),
      }));
      setChanged((c) => ({ entry: latest, ns: [...new Set([...(c.entry === latest ? c.ns : []), ...stale])], flash: c.flash + 1 }));
      if (latest >= 0) showReply(latest);
      const which = stale.length === 1 ? `Decision ${stale[0]} changed` : `Decisions ${stale.join(", ")} changed`;
      flash(
        latestCard?.asks.length
          ? `${which} before your answer went. Here's the new version: pick again.`
          : "The reply you were answering changed before your answer went. Nothing was sent.",
        6000,
      );
      return;
    }
    // Nothing to send skips to the next, unless you'd pointed at something.
    if (thenNext && !text) return pointed ? undefined : goNext();
    if (!text || waiting) return;
    sending.current = true;
    const was = { draft, tapped, pointed };
    setDraft("");
    setTapped(NO_TAPS);
    setPointed(null);
    stick.current = true;
    const after = t?.entries.length ? t.entries[t.entries.length - 1].n : -1;
    setOutbox({ text, after, sent: false });
    try {
      const how = await enqueue(agent, text, { turnEndedAt });
      setQueued({ entry: latest, picks, text, how });
      // A queued one shows in the queue instead, a command on the working line.
      setOutbox(how === "queued" || commandOf(text) !== null ? null : { text, after, sent: true });
      if (how === "queued") flash(`Queued for ${agent.name}: sent when its turn ends`);
      justSent.set(agent.id, agent.status_changed_at);
      sending.current = false;
      // Once it's gone, not before: a send that fails puts your reply back here.
      if (thenNext) goNext();
    } catch {
      sending.current = false;
      setOutbox(null);
      // It didn't go: put back what you wrote and picked.
      setDraft(was.draft);
      setTapped(was.tapped);
      setPointed(was.pointed);
      flash(`Couldn't send to ${agent.name}. Your reply is still in the box.`, 6000);
    }
  };

  // A prompt queued before the turn ended would otherwise wait out the agents,
  // or, on a thread that's done, whatever held it back.
  const sendNow = async (q: Queued) => {
    stick.current = true;
    const after = t?.entries.length ? t.entries[t.entries.length - 1].n : -1;
    setOutbox({ text: q.text, after, sent: false });
    setQueued((was) => (was.text === q.text ? { ...was, how: "sent" } : was));
    try {
      await sendQueued(agent, q.id, turnEndedAt);
      setOutbox({ text: q.text, after, sent: true });
    } catch {
      setOutbox(null);
      setQueued((was) => (was.text === q.text ? { ...was, how: "queued" } : was));
      flash(`Couldn't send to ${agent.name}. It's still queued.`, 6000);
    }
  };

  return (
    <Where.Provider value={where}>
      <div
        ref={readerEl}
        className={`reader${state.prefs.readerText ? ` is-text-${state.prefs.readerText}` : ""}${state.prefs.readerWidth === "wide" ? " is-wide" : ""}`}
      >
        {/* Out of reach under a subagent's sheet, still in view. */}
        <div className="rd-under" inert={sheetAgent !== null}>
        {finding && (
          <ReaderFind
            scroller={scroller}
            version={t?.entries}
            onClose={() => {
              setFinding(false);
              scroller.current?.focus();
            }}
          />
        )}
        <LinkPeek scroller={scroller} />
        {turns.length >= 3 && (
          <TurnRail turns={turns} active={activeTurn} preview={turnPreview} onPick={(n) => showReply(n, ".rd-you")} />
        )}
        <div
          className="rd-scroll"
          tabIndex={-1}
          ref={scroller}
          onMouseUp={readSelection}
          onKeyUp={(e) => e.shiftKey && readSelection()}
          onScroll={(e) => {
            if (selected) setSelected(null);
            findActiveTurn();
            // Only scrolling up lets go of the bottom, so a smooth glide down
            // to a new entry doesn't count as leaving it.
            const el = e.currentTarget;
            // Content shrinking (a fold closing, the working line going)
            // pulls scrollTop back too; that isn't you, unless it leaves
            // you away from the bottom.
            const near = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
            if (el.scrollTop < lastTop.current - 2 && !near) stick.current = false;
            else if (near) {
              if (!stick.current) seenAll();
              stick.current = true;
              gliding.current = false;
              setBehind(false);
            }
            lastTop.current = el.scrollTop;
          }}
        >
          <div className="rd-col">
            <ReaderHero agent={agent} work={t ? t.entries.reduce((n, e) => n + 1 + e.steps.length, 0) : 0} />
            {!t ? (
              <p className="rd-note">Reading the thread…</p>
            ) : t.entries.length === 0 ? (
              <p className="rd-note">Nothing said yet.</p>
            ) : (
              <>
                {t.dropped > 0 && <p className="rd-note">Earlier messages aren't shown; the terminal has them.</p>}
                {foldTo !== null && (
                  <button className="rd-earlier" onClick={() => setUnfolded(true)}>
                    {plan.current!.turns === 1 ? "1 earlier turn" : `${plan.current!.turns} earlier turns`}
                  </button>
                )}
                {t.entries.filter((e) => (foldTo === null || e.n >= foldTo) && !folded.has(e.n)).flatMap((e) => [
                  ...(e.n === plan.current?.unread
                    ? [
                        <p key="since" className="rd-since" role="separator">
                          <span>New since you were here</span>
                        </p>,
                      ]
                    : []),
                  ...(e.thought && e.kind !== "you" ? [<Thought key={`thought-${e.n}`} thought={e.thought} />] : []),
                  e.kind === "you" ? (
                    <Fragment key={e.n}>
                      <div data-n={e.n} className={`rd-you${fresh(e) && e.n !== landedN ? " is-new" : ""}`}>
                        {e.text}
                        <Pictures paths={picturesIn(e.text).map((p) => p.path)} from={agent.id} />
                      </div>
                      <Stamp at={e.at} className="rd-time rd-you-time" />
                      {work.get(e.n)?.ended && (
                        <WorkedFor
                          line={workedLine(work.get(e.n)!)}
                          open={!work.get(e.n)!.work.some((n) => folded.has(n))}
                          onToggle={(open) => setTurnOpen((was) => ({ ...was, [e.n]: open }))}
                        />
                      )}
                    </Fragment>
                  ) : e.kind === "claude" ? (
                    <Revealed
                      key={e.n}
                      data-n={e.n}
                      on={fresh(e)}
                      className={`rd-reply${pointed?.entry === e.n ? " is-pointed" : ""}${fresh(e) ? " is-new" : ""}`}
                    >
                      <Reply
                        ship={e.n === latest && !waiting ? ship : null}
                        text={e.text}
                        from={agent.id}
                        live={e.n === latest && !waiting}
                        sent={e.n !== latest || showQueued}
                        picks={e.n !== latest ? (answered[e.n] ?? {}) : showQueued ? queued.picks : shown}
                        onPick={pick}
                        onClose={e.n === latest && agent.status === "finished" && !agent.archived ? () => closeThread(agent) : undefined}
                        landed={e.n === latest ? prsLanded : null}
                        checkIn={
                          e.n === latest && agent.status === "finished" && !agent.archived
                            ? { ...checkIn, toggle: () => setCheckIn(agent.id, !checkIn.on) }
                            : null
                        }
                        thread={e.n === latest ? latestThread : undefined}
                        marks={revs.get(e.n)}
                        changed={e.n === latest ? changedNow : undefined}
                        flashKey={changed.flash}
                      />
                      <div className="rd-tools">
                        <Stamp at={e.at} />
                        <button className="rd-point" onClick={() => copy(e.text, "the reply")} title="Copy this reply as Markdown. To copy part of it, select that part and press ⌘C">
                          Copy
                        </button>
                        <button
                          className="rd-point"
                          onClick={() => void saveNote(e.text)}
                          title={
                            state.prefs.notesFolder
                              ? `Save this reply as a Markdown note in ${state.prefs.notesFolder}`
                              : "Save this reply as a Markdown note, in a folder you pick in Settings"
                          }
                        >
                          Save as note
                        </button>
                        {!waiting && (
                          <button
                            className={`rd-point${pointing === e.n ? " is-busy" : ""}`}
                            disabled={pointing !== null}
                            onClick={() => void point(e)}
                            title="Take a screenshot of this reply and tell the agent what to change about it"
                          >
                            {pointing === e.n ? "Capturing…" : "Point at this"}
                          </button>
                        )}
                      </div>
                    </Revealed>
                  ) : e.kind === "steps" ? (
                    <Steps
                      key={e.n}
                      entry={e}
                      root={root.replace(/\/+$/, "")}
                      fresh={fresh(e)}
                      live={lastLive && e.n === t.entries[t.entries.length - 1].n}
                      plans={plans}
                      agents={agents}
                      onOpenAgent={agent.kind === "codex" ? undefined : openAgent}
                    />
                  ) : (
                    <p key={e.n} className={`rd-note${fresh(e) ? " is-new" : ""}`}>
                      Stopped by you
                    </p>
                  ),
                  ...(turnFiles.has(e.n) ? [<TurnFiles key={`files-${e.n}`} files={turnFiles.get(e.n)!} root={root.replace(/\/+$/, "")} />] : []),
                ])}
                {outbox && !landed && (
                  <div className="rd-you is-sending">
                    {outbox.text}
                    <Pictures paths={picturesIn(outbox.text).map((p) => p.path)} from={agent.id} />
                    <span className="rd-queued-bar" role="status">
                      <span>
                        {!outbox.sent
                          ? agent.alive
                            ? "Sending…"
                            : `Waking ${agent.name} to send it…`
                          : `Sent. ${agent.name} is picking it up`}
                      </span>
                    </span>
                  </div>
                )}
                {(state.queue[agent.id] ?? []).map((q) => (
                  <div key={q.id} className="rd-you is-queued">
                    {q.text}
                    <span className="rd-queued-bar">
                      <span>
                        {atPrompt
                          ? "Queued, sent when its agents finish"
                          : isIdle(agent)
                            ? "Queued. Its turn is over, so it goes in a moment"
                            : "Queued, sent when its turn ends"}
                      </span>
                      {(atPrompt || isIdle(agent)) && (
                        <button className="link-btn" onClick={() => void sendNow(q)}>
                          Send now
                        </button>
                      )}
                      <button
                        className="link-btn"
                        onClick={() => {
                          unqueue(agent.id, q.id);
                          setDraft(draft.trim() ? `${q.text}\n\n${draft}` : q.text);
                          box.current?.focus();
                        }}
                      >
                        Edit
                      </button>
                      <button className="link-btn" onClick={() => unqueue(agent.id, q.id)}>
                        Take back
                      </button>
                    </span>
                  </div>
                ))}
                {suggesting && !run && Array.isArray(next) && next.length > 0 && !draft && !outbox && !(state.queue[agent.id] ?? []).length && (
                  <div className="rd-next" role="group" aria-label="Suggested next prompts">
                    {next.map((p) => (
                      <button
                        key={p}
                        className="rd-next-chip"
                        title="Put this in the reply box, to send as is or change first"
                        onClick={() => {
                          setDraft(p);
                          requestAnimationFrame(() => {
                            const el = box.current;
                            el?.focus();
                            el?.setSelectionRange(p.length, p.length);
                          });
                        }}
                      >
                        {p}
                      </button>
                    ))}
                  </div>
                )}
                {(agent.status === "running" || run) && (
                  <p className="rd-note rd-working">
                    {state.prefs.pet !== false ? (
                      <WorkCat act={act ?? (runStep && actOf(runStep))} what={doing ?? run?.command ?? ""} failed={failed} />
                    ) : (
                      <span className="rd-pulse" aria-hidden />
                    )}
                    <span className="rd-doing" title={run?.command}>
                      {atPrompt && !run ? "Agents are working in the background. You can keep talking." : (doing ?? (runStep ? doingLine(runStep) : "Working…"))}
                    </span>
                    <Elapsed since={run?.at ?? agent.status_changed_at} />
                  </p>
                )}
              </>
            )}
          </div>
          {selected && (
            <button
              className="rd-about"
              style={{ left: selected.x, top: selected.y }}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setPointed({ entry: selected.entry, quote: selected.text, shot: null, passage: true });
                setSelected(null);
                window.getSelection()?.removeAllRanges();
                box.current?.focus();
              }}
            >
              Reply about this
            </button>
          )}
          {behind && (
            <div className="rd-latest-at">
              <button className="rd-latest" onClick={() => toBottom("smooth")}>
                ↓ Jump to latest
              </button>
            </div>
          )}
        </div>
        {!waiting && t && t.entries.length > 0 && (
          <button
            className={`link-btn rd-catchup${catching !== null ? " is-busy" : ""}`}
            disabled={catching !== null}
            aria-busy={catching !== null}
            onClick={() => {
              const asked = { after: t.entries[t.entries.length - 1].n, at: Date.now(), queued: null };
              setCatching(asked);
              void enqueue(agent, CATCH_UP, { turnEndedAt }).then(
                (how) => {
                  // The ask just went on the end of the queue.
                  const id = getState().queue[agent.id]?.at(-1)?.id ?? null;
                  if (how === "queued") setCatching((c) => (c === asked ? { ...asked, queued: id } : c));
                  flash(how === "queued" ? `Queued for ${agent.name}: catch you up` : `Asked ${agent.name} to catch you up`);
                },
                () => {
                  setCatching(null);
                  flash(`Couldn't ask ${agent.name} to catch you up`, 6000);
                },
              );
            }}
            title={catching !== null ? `${agent.name} is writing you a fresh card` : "Ask for a fresh card: where it stands, and every decision still open"}
          >
            <span className="rd-catchup-icon" aria-hidden>
              ↻
            </span>{" "}
            {catching !== null ? "Catching you up…" : "Catch me up"}
          </button>
        )}
        {!waiting && docked && <DockedTodos todos={docked} />}
        {!waiting && undecided.length > 0 && (
          <OpenDecisions
            open={undecided}
            onShow={showReply}
            onAnswer={(d, n, letter) => {
              const line = `About your reply that starts "${d.quote}": ${answerText({ [n]: letter }, "")}`;
              setDraft(draft.trim() ? `${draft.trimEnd()}\n${line}` : line);
              box.current?.focus();
            }}
            onDismiss={(d) => setDismissed((x) => new Set(x).add(d.entry))}
          />
        )}
        <div className="rd-compose">
          {waiting && question ? (
            <div className="rd-ask">
              {leaving && <h4 className="rd-ask-leaving">Leaving {leaving}</h4>}
              {question.detail && <pre className="rd-ask-detail">{question.detail.join("\n")}</pre>}
              {question.prompt && <p className="rd-wait">{question.prompt}</p>}
              <AskChoices question={question} onPick={onPick} />
            </div>
          ) : null}
          {waiting && nextUp && (
            <button className="link-btn rd-sendnext" onClick={goNext} title={`Leave this for now and open ${nextUp.agent.name}, the next thread waiting on you (⌘↵)`}>
              Next <span className="rd-sendnext-name">→ {nextUp.agent.name}</span> <kbd>⌘↵</kbd>
            </button>
          )}
          {waiting && question ? null : waiting ? (
            <p className="rd-wait">
              It's waiting on a choice in the terminal.{" "}
              <button className="link-btn" onClick={onTerminal}>
                Answer there
              </button>
            </p>
          ) : (
            <>
              {pointed && (
                <span className="rd-picked rd-pointed" title={pointed.shot ?? "No screenshot"}>
                  <span className="rd-quote">{pointed.passage ? "On" : "About"} “{pointed.quote}”</span>
                  <button className="link-btn" onClick={() => setPointed(null)} aria-label="Stop pointing at that reply">
                    ×
                  </button>
                </span>
              )}
              {answerText(picks, "") && (
                <span className="rd-picked" title={answerText(picks, "")}>
                  <span className="rd-picked-text">{answerText(picks, "")}</span>
                  <button className="link-btn" onClick={() => setTapped(NO_TAPS)} aria-label="Clear the answers">
                    ×
                  </button>
                </span>
              )}
              <Attached
                draft={draft}
                from={agent.id}
                onRemove={(token) => {
                  setDraft(withoutToken(draft, token));
                  box.current?.focus();
                }}
              />
              {picking && token && <PickerMenu kind={token.kind} picks={offered} at={pickAt} onChoose={pickIt} onHover={setPickAt} />}
              <textarea
                ref={box}
                rows={2}
                value={draft}
                placeholder={
                  ghost
                    ? `${ghost}    Tab to use it`
                    : pointed
                    ? pointed.passage
                      ? "What do you want to ask or change about it?"
                      : "What should change about it?"
                    : answerText(picks, "")
                    ? "Add anything else, or just send"
                    : isIdle(agent)
                      ? `Reply to ${agent.name}`
                      : canSend
                        ? `Reply to ${agent.name}. Its agents keep working`
                        : `Queue a reply for when ${agent.name} is done`
                }
                aria-label="Reply"
                aria-autocomplete="list"
                aria-expanded={picking}
                aria-controls={picking ? "rd-picker" : undefined}
                aria-activedescendant={picking ? `rd-pick-${pickAt}` : undefined}
                onChange={(e) => {
                  setDraft(e.target.value);
                  setCaret(e.target.selectionStart);
                }}
                onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
                onKeyDown={(e) => {
                  if (picking && !e.nativeEvent.isComposing) {
                    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                      e.preventDefault();
                      const step = e.key === "ArrowDown" ? 1 : -1;
                      setPickAt((i) => (i + step + offered.length) % offered.length);
                      return;
                    }
                    if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey && !e.metaKey) {
                      e.preventDefault();
                      pickIt(offered[pickAt] ?? offered[0]);
                      return;
                    }
                    if (e.key === "Escape") {
                      e.preventDefault();
                      e.stopPropagation();
                      setPickShut(draft);
                      return;
                    }
                  }
                  if (e.key === "Tab" && !e.shiftKey && ghost) {
                    e.preventDefault();
                    tap(recommended);
                  } else if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    // Enter sends, like the terminal; Shift-Enter starts a new line;
                    // ⌘-Enter sends and opens the next thread waiting on you.
                    e.preventDefault();
                    if (!e.repeat) void send(e.metaKey && !!nextUp);
                  }
                }}
              />
              <button className="btn btn-primary" disabled={!outgoing} onClick={() => void send()} title="Send (↵). Shift-↵ for a new line">
                {canSend ? "Send" : "Queue"}
              </button>
              {nextUp && (
                <button
                  className="link-btn rd-sendnext"
                  onClick={() => void send(true)}
                  title={`${outgoing ? `${canSend ? "Send" : "Queue"} this, then open` : "Open"} ${nextUp.agent.name}, the next thread waiting on you (⌘↵)`}
                >
                  {outgoing ? (canSend ? "Send & next" : "Queue & next") : "Next"} <span className="rd-sendnext-name">→ {nextUp.agent.name}</span>{" "}
                  <kbd>⌘↵</kbd>
                </button>
              )}
            </>
          )}
        </div>
        </div>
        {sheetAgent && (
          <SubagentSheet
            key={sheets.length}
            sub={sheetAgent}
            session={agent.session_id ?? ""}
            root={root.replace(/\/+$/, "")}
            running={agents.running}
            back={parent}
            onOpen={openAgent}
            onBack={() => setSheets((was) => was.slice(0, -1))}
            onClose={closeSheets}
          />
        )}
      </div>
    </Where.Provider>
  );
}
