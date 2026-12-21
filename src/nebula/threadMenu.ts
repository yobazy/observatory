// A thread row's right-click menu: which items a thread gets for the state
// it's in, their order and their groups. Every list of threads opens this one
// (RowMenu.tsx gives each act its doing). The order is the order of use:
// go to it, mark it, change it, the rarely used clusters behind a submenu
// each, and what puts it away last, with Delete apart at the very end.
// Grouping after Orca's worktree menu (a Copy submenu, destructive last).
import { PRIORITIES, type Priority } from "./priority.ts";


export type ThreadAct =
  | "open"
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
    hasNote: boolean;
  } | null;
  /** The browser build: no Finder to open a folder in, and threads have links. */
  web: boolean;
  hasIssue: boolean;
  priority: Priority | null;
  /** How carefully its work is checked, e.g. "Default (Standard)". */
  care: string;
}

export interface ThreadMenuItem {
  label: string;
  run: () => void;
  keys?: string;
  separated?: boolean;
  destructive?: boolean;
  /** One of a set of choices: ticked when it's the one in force. */
  checked?: boolean;
  /** Why it can't be picked now: shown dimmed, with this at its right. */
  disabled?: string;
  sub?: ThreadMenuItem[];
}

type Entry = { act: ThreadAct; label: string; keys?: string; destructive?: boolean; checked?: boolean; disabled?: string } | { label: string; sub: Group[] };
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

/** The menu for one thread. `run` is called with the act of the item picked. */
export function threadMenuItems(f: ThreadFacts, run: (act: ThreadAct) => void): ThreadMenuItem[] {
  const co = f.checkout;
  // A and F are the row's own keys (threadRowKey in organize.ts).
  const flag: Entry = { act: "flag", label: f.flagged ? "Clear flag" : "Flag for follow-up", keys: "F" };
  const del: Entry = { act: "delete", label: "Delete…", destructive: true };
  const note: Entry | null = co && { act: "note", label: co.hasNote ? "Edit branch note…" : "Add branch note…" };
  const copy: Entry = {
    label: "Copy",
    sub: [
      [
        { act: "copyName", label: "Name" },
        co && { act: "copyBranch", label: "Branch name" },
        co && { act: "copyPath", label: "Worktree path" },
        f.web && !f.cloud && { act: "copyLink", label: "Link" },
      ],
    ],
  };
  const issue: Entry | false = f.hasIssue && { act: "issue", label: "Open issue" };

  if (f.archived) {
    return build(
      [
        [{ act: "unarchive", label: "Unarchive" }, { act: "duplicate", label: "Duplicate" }],
        [flag, { act: "tags", label: "Tags…" }],
        [issue, copy],
        [del],
      ],
      run,
    );
  }

  const mark: Group = [
    { act: "active", label: f.active ? "Clear active mark" : "Mark active", keys: "A" },
    flag,
    { act: "pin", label: f.pinned ? "Unpin" : "Pin to top" },
    f.otherPins && { act: "unpinAll", label: `Unpin all on ${co?.branch ?? "this branch"}` },
  ];
  const label: Entry = {
    label: "Label",
    sub: [
      [
        { act: "color", label: "Color…" },
        { act: "tags", label: "Tags…" },
      ],
      // Its priority, picked here: the one in force is ticked.
      [
        { act: "priority:none", label: "No priority", checked: !f.priority },
        ...PRIORITIES.map((p): Entry => ({ act: `priority:${p.id}`, label: `${p.label} priority`, checked: f.priority === p.id })),
      ],
      [{ act: "care", label: `Care: ${f.care}…` }],
    ],
  };
  const away: Group = [{ act: "archive", label: "Archive" }];

  if (f.cloud) {
    return build(
      [
        [
          { act: "browser", label: "Open in browser" },
          { act: "cloudSend", label: "Send a message…" },
        ],
        mark,
        [
          { act: "rename", label: "Rename…" },
          { act: "duplicate", label: "Duplicate" },
        ],
        [label, note, issue, copy],
        away,
        [del],
      ],
      run,
    );
  }
  return build(
    [
      [
        { act: "open", label: "Open" },
        { act: "prompt", label: "Send a prompt…" },
        co && { act: "review", label: "Review changes" },
      ],
      mark,
      [
        { act: "rename", label: "Rename…" },
        { act: "duplicate", label: "Duplicate" },
        { act: "move", label: "Move to project…" },
      ],
      // For one that's stuck.
      [
        { act: "restart", label: "Restart" },
        { act: "continue", label: "Continue with another agent…" },
      ],
      [
        label,
        {
          label: "Branch",
          sub: co
            ? [
                [
                  { act: "run", label: co.running ? "Stop run" : "Start run" },
                  // Finder and the Open command are this machine's.
                  !f.web && { act: "openWorktree", label: "Open worktree", disabled: co.machine ? `on ${co.machine}` : undefined },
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
