// A reply's Markdown on screen: links that open outside, code blocks with
// their own Copy and Run, paths that open in the preview, "#75" as a link
// to that PR. Shared by the Read view, the Inbox and the project chat.
import { writeClipboard } from "../../nebula/clipboard";
import { createContext, memo, useContext, useEffect, useMemo, useRef, type MouseEvent } from "react";
import { marked, type Token } from "marked";
import DOMPurify from "dompurify";
import { flash, getState, subscribe } from "../../nebula/store";
import { findPrRefs, prLink } from "../../nebula/pathtext";
import { fileHref, fileTarget, keptFileHref, type FileTarget } from "../../nebula/fileLinks";
import { breakPath } from "../breakPath";
import { resolve } from "../../nebula/termpaths";
import { enqueue } from "../../nebula/queue";
import { highlightWhenSeen } from "../../nebula/highlight";
import { INERT_HEAD, isHtmlBlock, languageLabel } from "../../nebula/codeBlocks";
import { commandIn } from "../../nebula/command";
import { isRunning } from "../../nebula/shellruns";
import { fitTables } from "../../nebula/tablecols";
import { backgroundLink, isMarkdown } from "../../nebula/readerFileTabs";
import { openFileAt, openPreview } from "../../nebula/preview";
import { openLink as openWebLink } from "../../nebula/browser";
import { enlargeIn } from "./Enlarged";
import { strangerHtml } from "./strangerHtml";
import { replyHtml } from "../../nebula/safeHtml";
import { textCache } from "../../nebula/textCache";

// A line break in a reply is one on screen too, so lines written one under
// another (a list after a bold label, with no blank line) don't run together.
// Each text is made into HTML once (textCache): every render asks again.
// A link to a file keeps an address the sanitizer lets through (fileLinks.ts).
const walkTokens = (t: Token) => {
  if (t.type === "link") t.href = keptFileHref(t.href);
  // A picture on disk can't load by its path alone: it's named here, and
  // drawn with the reply's other pictures (Media.tsx).
  if (t.type === "image" && !/^(https?|data):/i.test(t.href)) {
    const name = t.text || t.href.split("/").pop() || t.href;
    Object.assign(t, { type: "link", href: keptFileHref(t.href), text: name, tokens: [{ type: "text", raw: name, text: name }] });
  }
};
const blockHtml = textCache((md) => replyHtml(marked.parse(md, { async: false, breaks: true, walkTokens }) as string));
const inlineHtml = textCache((md) => replyHtml(marked.parseInline(md, { async: false, breaks: true, walkTokens }) as string));
export const toHtml = (md: string, inline = false) => (inline ? inlineHtml : blockHtml)(md);

/** What a reply's paths and "#75"s are read against: the thread they're
 *  from, its checkout, and any PR of its project, for the repo's address. */
export const Where = createContext<{
  from: string;
  /** The thread and its conversation: what's kept per message goes by it. */
  thread?: string;
  root: string;
  prUrl: string | null;
  turnEndedAt: number | null;
  /** Whether command blocks get a Run, as "! cmd"; the project chat's lead
   *  runs nothing typed at its prompt. */
  run?: boolean;
  /** Every picture the thread shows, in order, for a click on one to enlarge
   *  them all: ← and → then step across every reply's (Enlarged.tsx). */
  gallery?: string[];
}>({
  from: "",
  root: "",
  prUrl: null,
  turnEndedAt: null,
});

/** Links in a reply open where links go (browser.ts), not in the app's
 *  webview, and with ⌥ in the other place; a path
 *  opens in the preview at its line (⌘-click queues Markdown in the tab strip). A link to a file
 *  that isn't there does nothing. */
export function openLink(e: MouseEvent) {
  const path = (e.target as HTMLElement).closest<HTMLElement>("[data-path], [data-target]");
  if (path) {
    e.preventDefault();
    // One the reply shows as a picture enlarges there instead.
    if (path.dataset.path && !e.metaKey && !e.ctrlKey && enlargeIn(path, path.dataset.path)) return;
    const { path: file, line, from } = path.dataset;
    if (file && backgroundLink(e, file)) void openPreview([file], from, undefined, Number(line) || undefined, true);
    else if (file) openFileAt(e, file, Number(line) || undefined, from || null);
    return;
  }
  const href = (e.target as HTMLElement).closest("a")?.getAttribute("href");
  if (!href) return;
  e.preventDefault();
  if (/^(https?|mailto):/i.test(href)) openWebLink(href, threadOf(e.target as Element), e.altKey);
}

/** The thread the text `el` is in came from, so its `localhost` is its machine's. */
const threadOf = (el: Element) => el.closest<HTMLElement>("[data-thread]")?.dataset.thread || null;

/** Marks `el` as naming the file `t`, to be checked for. */
function markTarget(el: HTMLElement, t: FileTarget) {
  el.dataset.target = t.path;
  if (t.line) el.dataset.line = String(t.line);
}

/** The file names in `root` not yet found, checked against `cwd` (`fresh`:
 *  past the cache); each that's there becomes a link. */
async function findFiles(root: HTMLElement, cwd: string, from: string, fresh: boolean, live: () => boolean) {
  const els = [...root.querySelectorAll<HTMLElement>("[data-target]:not([data-path])")];
  if (!els.length) return;
  const abs = await resolve(
    els.map((el) => el.dataset.target!),
    cwd || null,
    fresh,
  );
  if (!live()) return;
  els.forEach((el, i) => {
    const path = abs[i];
    if (!path) return;
    el.classList.add("rd-path");
    el.dataset.path = path;
    el.dataset.from = from;
    el.title = `Open ${path}${el.dataset.line ? ` at line ${el.dataset.line}` : ""} (⌘-click: ${isMarkdown(path) ? "in a background tab" : "in its app"})`;
  });
}

/** Put `text` on the clipboard and say so. */
export function copy(text: string, what: string) {
  writeClipboard(text).then(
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

/** Puts a fenced block that names its language in a box under a 30px
 *  header: the language (or, for HTML, Code and Preview), a wrap toggle, and
 *  the block's own Run and Copy, `acts`. Returns the box. An HTML preview
 *  renders what DOMPurify leaves of the block into an iframe sandboxed with
 *  nothing allowed: no scripts, no same origin, nothing fetched.
 *  Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
 *  src/renderer/src/components/native-chat/markdown/code/NativeChatCodeBlock.tsx,
 *  src/renderer/src/components/native-chat/markdown/code/NativeChatHtmlPreview.tsx */
function codeHeader(pre: HTMLElement, lang: string, body: string, acts: HTMLElement, stranger: boolean): HTMLElement {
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
  // No Preview of a stranger's HTML: a link in it would open its page in there.
  if (isHtmlBlock(lang) && !stranger) {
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

/** `stranger`: written by someone else, so nothing in it loads by itself (strangerHtml.ts). */
export const Md = memo(function Md({ text, className = "", stranger = false }: { text: string; className?: string; stranger?: boolean }) {
  const html = useMemo(() => (stranger ? strangerHtml(text) : toHtml(text)), [text, stranger]);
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
      const box = codeHeader(pre, lang, body, acts, stranger);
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
  }, [html, where.from, where.run, stranger]);
  // A table scrolls sideways when it's wide, and its columns drag to resize.
  useEffect(() => (el.current ? fitTables(el.current) : undefined), [html]);
  // A code span or a link that names a file on disk opens it, at the line
  // it says ("a.ts:12", "#L12"); one that isn't there stays text. "#75" goes
  // to that PR.
  useEffect(() => {
    const root = el.current;
    if (!root) return;
    let live = true;
    for (const c of root.querySelectorAll<HTMLElement>("code")) {
      const t = c.closest("pre, a") ? null : fileTarget(c.textContent ?? "");
      if (!t) continue;
      // A long path wraps between its folders, not inside a name, and keeps
      // its file name whole; copying it still copies all of it. In a table
      // a shorter one does too, so its column gives the others room.
      breakPath(c, c.closest("td") ? 16 : 32);
      markTarget(c, t);
    }
    for (const a of root.querySelectorAll<HTMLAnchorElement>("a[href]")) {
      const t = fileHref(a.getAttribute("href") ?? "");
      if (t) markTarget(a, t);
    }
    void findFiles(root, where.root, where.from, false, () => live);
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
  // A turn ending may have written what a reply named: look again.
  const ended = useRef(where.turnEndedAt);
  useEffect(() => {
    if (ended.current === where.turnEndedAt || !el.current) return;
    ended.current = where.turnEndedAt;
    let live = true;
    void findFiles(el.current, where.root, where.from, true, () => live);
    return () => {
      live = false;
    };
  }, [where.turnEndedAt]);
  // Keep the composer focused when the browser would focus a link on press.
  function keepFocus(e: MouseEvent) {
    const path = (e.target as HTMLElement).closest<HTMLElement>("[data-path]")?.dataset.path;
    if (path && backgroundLink(e, path)) e.preventDefault();
  }
  return <div onMouseDown={keepFocus} ref={el} data-thread={where.from || undefined} className={`md-doc rd-md ${className}`} dangerouslySetInnerHTML={{ __html: html }} onClick={openLink} />;
});
