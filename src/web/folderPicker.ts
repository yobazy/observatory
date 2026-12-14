// The folder browser for a machine the app can't open a system picker on:
// the web build's own (plugins.ts's `open`), and the Mac app's for a folder
// on another machine (Add a project's On pc, S88), over that machine's
// `list_folders` (serve/folders.rs). The folder you're in shows as crumbs
// (~ › Programming › observatory), its folders as rows with git checkouts
// and projects marked, Home and Programming to jump to; typing a path is
// behind Go to…. The button names the folder it picks. Arrows move, Enter
// opens, Backspace goes up, Esc closes. Plain DOM, so the web shim needs
// nothing from the app.
import { invoke } from "./socket";
import { checkoutSet, childPath, crumbs, folderName, parentPath, quickPlaces, typedPath, type Listing } from "../nebula/folderBrowse";
import "./folderPicker.css";

type Call = <T>(cmd: string, args: Record<string, unknown>) => Promise<T>;

export interface PickOptions {
  title?: string;
  /** The machine's name, for "On pc" and the error; none for the hub's own. */
  machine?: string;
  call?: Call;
  /** Where new projects go there: one of the places to jump to. */
  projectsFolder?: string | null;
  /** The project `path` is on that machine already, by name: that very
   *  folder (`exact`, a row's mark), or one it's in. */
  projectAt?: (path: string, exact: boolean) => string | undefined;
  /** What the button says for the folder you're in (default "Use <name>"). */
  action?: (name: string, project: string | undefined) => string;
  /** Browse folder: the button leads only on a checkout or a project. */
  checkoutsLead?: boolean;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

const SVG = (d: string, cls: string) =>
  `<svg class="${cls}" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const FOLDER = SVG("M1.75 4.25c0-.69.56-1.25 1.25-1.25h3l1.5 1.5H13c.69 0 1.25.56 1.25 1.25v6.25c0 .69-.56 1.25-1.25 1.25H3c-.69 0-1.25-.56-1.25-1.25z", "fp-glyph");
const BRANCH = SVG("M5 3v10M5 13a1.5 1.5 0 1 0 0-.01M11 6a1.5 1.5 0 1 0 0-.01M11 6c0 3-6 2.5-6 5", "fp-mark-glyph");

/** "git" or a project's mark, for a row or the folder you're in. */
function mark(git: boolean, project: string | undefined): HTMLElement | null {
  if (project) return el("span", "fp-mark is-project", "project");
  if (!git) return null;
  const m = el("span", "fp-mark is-git");
  m.innerHTML = `${BRANCH}git`;
  return m;
}

export function pickFolderOnHub(start?: string, o: PickOptions = {}): Promise<string | null> {
  const call = o.call ?? invoke;
  const title = o.title ?? "Pick a folder";
  const where = o.machine ? `On ${o.machine}` : "On the hub";
  return new Promise((resolve) => {
    const back = el("div", "fp-backdrop");
    const box = el("div", "fp");
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-modal", "true");
    box.setAttribute("aria-labelledby", "fp-title");
    box.tabIndex = -1;
    const head = el("div", "fp-head");
    const titles = el("div", "fp-titles");
    const h = el("div", "fp-title", title);
    h.id = "fp-title";
    titles.append(h, el("div", "fp-sub", where));
    const gotoBtn = el("button", "btn btn-sm fp-goto", "Go to…");
    gotoBtn.type = "button";
    gotoBtn.setAttribute("aria-expanded", "false");
    head.append(titles, gotoBtn);

    const typeRow = el("form", "fp-type");
    typeRow.hidden = true;
    const path = el("input", "fp-path");
    path.type = "text";
    path.autocapitalize = "off";
    path.spellcheck = false;
    path.placeholder = "~/Programming/observatory";
    path.setAttribute("autocorrect", "off");
    path.setAttribute("aria-label", "Folder path");
    const goBtn = el("button", "btn btn-sm", "Go");
    typeRow.append(path, goBtn);

    const places = el("div", "fp-places");
    places.setAttribute("role", "group");
    places.setAttribute("aria-label", "Places");
    const crumbBar = el("nav", "fp-crumbs");
    crumbBar.setAttribute("aria-label", "Folder");
    const list = el("div", "fp-list");
    list.setAttribute("role", "group");
    list.setAttribute("aria-label", "Folders");
    const foot = el("div", "fp-foot");
    const hint = el("span", "fp-hint");
    hint.innerHTML = "<kbd>↑</kbd><kbd>↓</kbd> move · <kbd>↵</kbd> open · <kbd>⌫</kbd> up";
    const cancel = el("button", "btn", "Cancel");
    const use = el("button", "btn");
    foot.append(hint, cancel, use);
    box.append(head, typeRow, places, crumbBar, list, foot);
    back.append(box);
    // Focus comes in at once, so Esc closes this and not what's under it,
    // and goes back where it was after.
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.body.append(back);
    box.focus();

    let home: Listing | null = null;
    let current: Listing | null = null;
    let seq = 0;
    const rows = () => [...list.querySelectorAll<HTMLButtonElement>(".fp-row")];
    const tilde = (p: string) => (home && (p === home.path || p.startsWith(`${home.path}/`)) ? `~${p.slice(home.path.length)}` : p);

    const done = (v: string | null) => {
      seq++;
      back.remove();
      if (before?.isConnected) before.focus();
      resolve(v);
    };

    const typed = () => (typeRow.hidden ? "" : path.value.trim());
    // A typed path that hasn't been opened yet is the one you mean.
    const choice = () => {
      const t = typed();
      const p = t ? typedPath(t, home?.path ?? null, current?.path ?? null) : null;
      return p && p !== current?.path ? p : (current?.path ?? null);
    };
    const paintUse = () => {
      const p = choice();
      const project = p ? o.projectAt?.(p, false) : undefined;
      const name = p ? folderName(p, home?.path ?? null).replace(/^~$/, "home") : "";
      use.textContent = !p ? "Use this folder" : o.action ? o.action(name, project) : `Use ${name}`;
      use.disabled = !p;
      const lead = !o.checkoutsLead || (p === current?.path && (current?.repo || !!project));
      use.className = lead ? "btn btn-primary" : "btn";
    };

    const paintPlaces = () => {
      places.replaceChildren();
      for (const q of quickPlaces(home, o.projectsFolder)) {
        const b = el("button", "fp-place", q.label);
        b.type = "button";
        b.title = q.path;
        if (current?.path === q.path) b.setAttribute("aria-current", "true");
        b.onclick = () => void go(q.path);
        places.append(b);
      }
    };

    const paintCrumbs = (at: string) => {
      crumbBar.replaceChildren();
      const all = crumbs(at, home?.path ?? null);
      all.forEach((c, i) => {
        if (i) crumbBar.append(el("span", "fp-sep", "›"));
        const b = el("button", "fp-crumb", c.label);
        b.type = "button";
        if (i === all.length - 1) b.setAttribute("aria-current", "location");
        b.onclick = () => void go(c.path);
        crumbBar.append(b);
      });
      const here = current?.path === at ? mark(current.repo, o.projectAt?.(at, true)) : null;
      if (here) crumbBar.append(here);
    };

    const paintList = (got: Listing, from: string | null) => {
      list.replaceChildren();
      list.removeAttribute("aria-busy");
      const git = checkoutSet(got);
      for (const name of got.folders) {
        const to = childPath(got.path, name);
        const project = o.projectAt?.(to, true);
        const row = el("button", "fp-row");
        row.type = "button";
        row.tabIndex = -1;
        row.innerHTML = FOLDER;
        row.append(el("span", "fp-name", name));
        const m = mark(git.has(name), project);
        if (m) row.append(m);
        row.setAttribute("aria-label", `${name}${project ? ", a project" : git.has(name) ? ", a git repository" : ""}`);
        row.onclick = () => void go(to);
        list.append(row);
      }
      if (!got.folders.length) list.append(el("div", "fp-empty", "No folders in here."));
      // Up a level, the cursor is on the folder you came from.
      const all = rows();
      const cameFrom = from ? all.find((r) => childPath(got.path, r.querySelector(".fp-name")?.textContent ?? "") === from) : undefined;
      const first = cameFrom ?? all[0];
      if (first) first.tabIndex = 0;
      if (document.activeElement !== path) (first ?? use).focus();
    };

    const paintError = (to: string | undefined, e: unknown) => {
      list.replaceChildren();
      list.removeAttribute("aria-busy");
      const msg = el("div", "fp-error");
      msg.setAttribute("role", "alert");
      const shown = to ? tilde(to) : "the home folder";
      msg.append(el("div", "fp-error-title", `Couldn't list ${shown} ${o.machine ? `on ${o.machine}` : "on the hub"}.`), el("div", "fp-error-why", e instanceof Error ? e.message : String(e)));
      const acts = el("div", "fp-error-acts");
      const retry = el("button", "btn btn-sm btn-primary", "Retry");
      retry.onclick = () => void go(to);
      acts.append(retry);
      if (to && home && to !== home.path) {
        const toHome = el("button", "btn btn-sm", "Home");
        toHome.onclick = () => void go(home!.path);
        acts.append(toHome);
      }
      const type = el("button", "btn btn-sm", "Type a path");
      type.onclick = () => showType(true, to);
      acts.append(type);
      msg.append(acts);
      list.append(msg);
      retry.focus();
    };

    /** Open `to` (home when none). `fallback`: when it can't be listed, its
     *  nearest parent that can, else home (where it starts). */
    const go = async (to?: string, fallback = false) => {
      const n = ++seq;
      const from = current?.path ?? null;
      // Rows that stand in while it lists, once it's taken a moment.
      const wait = setTimeout(() => {
        if (n !== seq) return;
        if (to) paintCrumbs(to);
        list.setAttribute("aria-busy", "true");
        list.replaceChildren(...[64, 40, 52, 72, 46].map((w) => {
          const s = el("div", "fp-skel");
          s.style.setProperty("--w", `${w}%`);
          return s;
        }));
      }, 120);
      try {
        const got = await call<Listing>("list_folders", { path: to ?? null });
        if (n !== seq) return;
        if (!to && !home) home = got;
        current = got;
        // Go to…'s box says where you are now, not what was typed to get here.
        if (!typeRow.hidden) path.value = tilde(got.path);
        paintPlaces();
        paintCrumbs(got.path);
        paintList(got, from);
      } catch (e) {
        if (n !== seq) return;
        if (fallback && to) {
          clearTimeout(wait);
          return void go(parentPath(to) ?? undefined, true);
        }
        current = null;
        if (to) paintCrumbs(to);
        else crumbBar.replaceChildren();
        paintError(to, e);
      } finally {
        clearTimeout(wait);
        if (n === seq) paintUse();
      }
    };

    const showType = (on: boolean, value?: string) => {
      typeRow.hidden = !on;
      gotoBtn.setAttribute("aria-expanded", String(on));
      if (on) {
        path.value = tilde(value ?? current?.path ?? "");
        path.focus();
        path.select();
      }
      paintUse();
    };

    const move = (by: number | "first" | "last") => {
      const all = rows();
      if (!all.length) return;
      const at = all.indexOf(document.activeElement as HTMLButtonElement);
      const i = by === "first" ? 0 : by === "last" ? all.length - 1 : Math.max(0, Math.min(all.length - 1, at < 0 ? 0 : at + by));
      all.forEach((r, j) => (r.tabIndex = j === i ? 0 : -1));
      all[i].focus();
    };

    typeRow.onsubmit = (e) => {
      e.preventDefault();
      const t = path.value.trim();
      if (t) void go(typedPath(t, home?.path ?? null, current?.path ?? null));
    };
    path.oninput = paintUse;
    gotoBtn.onclick = () => showType(!!typeRow.hidden);
    box.addEventListener("keydown", (e) => {
      const inField = e.target === path;
      if (e.key === "Tab") {
        // Tab stays inside.
        const stops = [...box.querySelectorAll<HTMLElement>("button, input")].filter((x) => !(x as HTMLButtonElement).disabled && x.tabIndex >= 0 && x.offsetParent !== null);
        const i = stops.indexOf(document.activeElement as HTMLElement);
        if (!stops.length) return e.preventDefault();
        if (e.shiftKey ? i <= 0 : i < 0 || i === stops.length - 1) {
          e.preventDefault();
          stops[e.shiftKey ? stops.length - 1 : 0].focus();
        }
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (!inField) return done(null);
        showType(false);
        (rows()[0] ?? use).focus();
      } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        if (!use.disabled) use.click();
      } else if (inField) {
        return;
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        move(e.key === "ArrowDown" ? 1 : -1);
      } else if (e.key === "Home" || e.key === "End") {
        e.preventDefault();
        move(e.key === "Home" ? "first" : "last");
      } else if (e.key === "Backspace" || (e.key === "ArrowLeft" && e.metaKey)) {
        e.preventDefault();
        if (current?.parent) void go(current.parent);
      }
    });
    // The app's own shortcuts wait while it's up.
    back.addEventListener("keydown", (e) => e.stopPropagation());
    cancel.onclick = () => done(null);
    back.onmousedown = (e) => e.target === back && done(null);
    use.onclick = () => done(choice());

    // Home as well, for ~ and the places, unless that's where it starts.
    paintUse();
    if (start) {
      void call<Listing>("list_folders", { path: null }).then(
        (l) => {
          home = l;
          paintPlaces();
          if (current) paintCrumbs(current.path);
        },
        () => {},
      );
    }
    void go(start, true);
  });
}
