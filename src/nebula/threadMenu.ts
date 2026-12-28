// A thread row's right-click menu: which items a thread gets for the state
// it's in, their order and their groups. Every list of threads opens this one
// (RowMenu.tsx gives each act its doing). The order is the order of use:
// say more to it, mark it, change it, the rarely used clusters behind a
// submenu each, and what puts it away last, with Delete apart at the very
// end. Opening it isn't here, since a click on the row does that in every
// list; opening it apart, in a tab or a window of its own, or at its place
// under its project, comes first.
// Grouping after Orca's worktree menu (a Copy submenu, destructive last).
import { nextPriority, PRIORITIES, type Priority } from "./priority.ts";
import { noteLabel } from "./branchNotes.ts";


export type ThreadAct =
  | "tab"
  | "window"
  | "show"
  | "prompt"
  | "review"
  | "browser"
  | "cloudSend"
  | "active"
  | "flag"
  | "pin"
  | "unpinAll"
  | "rename"
  | "duplicate"
  | "move"
  | "workspace"
  | "continue"
  | "restart"
  | "color"
  | "tags"
  | `priority:${Priority | "none"}`
  | "care"
  | "run"
  | "openWorktree"
  | "note"
  | "issue"
  | "deleteWorktree"
  | "copyName"
  | "copyBranch"
  | "copyPath"
  | "copyLink"
  | "archive"
  | "unarchive"
  | "delete";

/** What the menu needs to know about the thread, read off the store by its caller. */
export interface ThreadFacts {
  archived: boolean;
  /** A cloud session: nothing of it runs on a machine of yours. */
  cloud: boolean;
  active: boolean;
  flagged: boolean;
  pinned: boolean;
  /** Its branch has pins besides this thread's own. */
  otherPins: boolean;
  /** Its checkout, when the app knows it. */
  checkout: {
    branch: string;
    /** The project's own folder, which can't be deleted from here. */
    main: boolean;
    /** The machine it's on, when that isn't this one. */
    machine: string | null;
    /** Its run command is going. */
    running: boolean;
    /** Its branch note, when it has one. */
    note: string | undefined;
    /** Git has been read and there's nothing to review: no changed files
     *  and no commits of its own. */
    clean: boolean;
  } | null;
  /** The browser build: no Finder to open a folder in, and threads have links. */
  web: boolean;
  /** Where it can open apart from the open thread: not on the phone, and a
   *  window only from the app itself. */
  apart: { tab: boolean; window: boolean };
  /** Its row is somewhere other than under its project, so the menu can go there. */
  elsewhere: boolean;
  hasIssue: boolean;
  /** The name of the workspace it's in, null in none; unset where its project has none. */
  workspace?: string | null;
  priority: Priority | null;
  /** How carefully its work is checked, e.g. "Default (Standard)". */
  care: string;
}

/** Whether a checkout has nothing to review: git has been read without
 *  trouble, no file is changed, and (off the project's own folder) its
 *  branch has no commits main lacks. Unknown counts as something. */
export function nothingToReview(git: { staged: number; unstaged: number; untracked: number; conflicted: number; baseAhead: number | null } | { error: string } | undefined, main: boolean): boolean {
  if (!git || "error" in git) return false;
  return git.staged + git.unstaged + git.untracked + git.conflicted === 0 && (main || git.baseAhead === 0);
}

export interface ThreadMenuItem {
  label: string;
  run: () => void;
  keys?: string;
  separated?: boolean;
  destructive?: boolean;
  /** One of a set of choices: ticked when it's the one in force. */
  checked?: boolean;
  /** A choice that unticks the others in its group. */
  radio?: boolean;
  /** Why it can't be picked now: shown dimmed, with this at its right. */
  disabled?: string;
  sub?: ThreadMenuItem[];
}

type Entry =
  | { act: ThreadAct; label: string; keys?: string; destructive?: boolean; checked?: boolean; radio?: boolean; disabled?: string }
  | { label: string; sub: Group[] };
type Group = (Entry | false | null | undefined)[];

/** The groups as menu items: a rule above each group but the first, empty
 *  groups and submenus left out. */
function build(groups: Group[], run: (act: ThreadAct) => void): ThreadMenuItem[] {
  const items: ThreadMenuItem[] = [];
  for (const group of groups) {
    let first = true;
    for (const e of group) {
      if (!e) continue;
      let item: ThreadMenuItem;
      if ("sub" in e) {
        const sub = build(e.sub, run);
        if (!sub.length) continue;
        item = { label: e.label, sub, run: () => {} };
      } else {
        const { act, ...rest } = e;
        item = { ...rest, run: () => run(act) };
      }
      if (first && items.length) item.separated = true;
      first = false;
      items.push(item);
    }
  }
  return items;
}

/** What a key pressed on a thread's row does, wherever threads are listed
 *  (threadRowKey in organize.ts does it): F flags it to come back to or
 *  clears the flag, A marks it active or clears that, P steps its priority.
 *  Only on the row itself (not a button inside it), lower case with nothing
 *  held, and not while the key repeats. An archived thread keeps only F. */
export function threadRowAct(e: { key: string; target: unknown; currentTarget: unknown; repeat: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean }, archived: boolean): "flag" | "active" | "priority" | null {
  if (e.target !== e.currentTarget || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return null;
  if (e.key === "f") return "flag";
  if (archived) return null;
  return e.key === "a" ? "active" : e.key === "p" ? "priority" : null;
}

/** The menu for one thread. `run` is called with the act of the item picked. */
export function threadMenuItems(f: ThreadFacts, run: (act: ThreadAct) => void): ThreadMenuItem[] {
  const co = f.checkout;
  // A, F and P are the row's own keys (threadRowAct), shown beside what
  // each does: P beside the priority it would step to.
  const step = nextPriority(f.priority ?? undefined) ?? "none";
  const priority = (id: Priority | "none", label: string): Entry => ({ act: `priority:${id}`, label, checked: (f.priority ?? "none") === id, radio: true, keys: id === step ? "P" : undefined });
  const flag: Entry = { act: "flag", label: f.flagged ? "Clear flag" : "Flag for follow-up", keys: "F" };
  const del: Entry = { act: "delete", label: "Delete…", destructive: true };
  const note: Entry | null = co && { act: "note", label: noteLabel(co.note) };
  const duplicate: Entry = { act: "duplicate", label: "Duplicate…" };
  const workspace: Entry | false = f.workspace !== undefined && { act: "workspace", label: f.workspace === null ? "Add to a workspace…" : `Workspace: ${f.workspace}…` };
  // One thing to copy is an item; several are a submenu.
  const link = f.web && !f.cloud;
  const copy: Entry =
    co || link
      ? {
          label: "Copy",
          sub: [
            [
              { act: "copyName", label: "Name" },
              co && { act: "copyBranch", label: "Branch name" },
              co && { act: "copyPath", label: "Worktree path" },
              link && { act: "copyLink", label: "Link" },
            ],
          ],
        }
      : { act: "copyName", label: "Copy name" };
  const issue: Entry | false = f.hasIssue && { act: "issue", label: "Open issue" };

  if (f.archived) {
    return build([[{ act: "unarchive", label: "Unarchive" }, duplicate], [flag, { act: "tags", label: "Tags…" }], [issue, copy], [del]], run);
  }

  const mark: Group = [
    { act: "active", label: f.active ? "Clear active mark" : "Mark active", keys: "A" },
    flag,
    { act: "pin", label: f.pinned ? "Unpin" : "Pin to top" },
    f.otherPins && { act: "unpinAll", label: `Unpin all on ${co?.branch ?? "this branch"}` },
  ];
  const rename: Entry = { act: "rename", label: "Rename…" };
  const care: Entry = { act: "care", label: `Care: ${f.care}…` };
  const label: Entry = {
    label: "Label",
    sub: [
      [
        { act: "color", label: "Color…" },
        { act: "tags", label: "Tags…" },
      ],
      // Its priority, picked here: the one in force is ticked.
      [
        priority("none", "No priority"),
        ...PRIORITIES.map((p) => priority(p.id, `${p.label} priority`)),
      ],
    ],
  };
  const apart: Group = [
    f.apart.tab && { act: "tab", label: "Open in new tab", keys: "⌥ click" },
    f.apart.window && { act: "window", label: "Open in new window" },
    f.elsewhere && { act: "show", label: "Show in the list" },
  ];
  const away: Group = [{ act: "archive", label: "Archive" }];

  if (f.cloud) {
    return build(
      [
        apart,
        [
          { act: "browser", label: "Open in browser" },
          { act: "cloudSend", label: "Send a message…" },
        ],
        mark,
        [rename, duplicate, workspace, note],
        [label, care, issue, copy],
        away,
        [del],
      ],
      run,
    );
  }
  return build(
    [
      apart,
      [
        { act: "prompt", label: "Send a prompt…" },
        co && { act: "review", label: "Review changes", disabled: co.clean ? "none" : undefined },
      ],
      mark,
      [rename, duplicate, workspace, { act: "move", label: "Move to project…" }],
      [
        label,
        // The agent doing its work: start it again, hand it on, or say how
        // carefully it's checked.
        {
          label: "Agent",
          sub: [
            [
              { act: "restart", label: "Restart" },
              { act: "continue", label: "Continue in another agent…" },
            ],
            [care],
          ],
        },
        {
          label: "Branch",
          sub: co
            ? [
                [
                  { act: "run", label: co.running ? "Stop run" : "Start run" },
                  // Finder and the Open command are this machine's: not for
                  // a checkout on another one, nor in a browser.
                  !f.web && !co.machine && { act: "openWorktree", label: "Open worktree" },
                  note,
                ],
                [!co.main && { act: "deleteWorktree", label: "Delete worktree…", destructive: true }],
              ]
            : [],
        },
        issue,
        copy,
      ],
      away,
      [del],
    ],
    run,
  );
}
