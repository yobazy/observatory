// What the phone can go to when you ask (S175): every machine's threads, each
// project as its channel, its own screens, and for a setting the nearest one
// it has. The words are read by the desktop's rules (@shared/nebula/appDrive).
// Pure, so its tests run over fixtures.
import type { Href } from "expo-router";
import type { Place } from "@shared/nebula/appDrive";
import { isAssistant } from "@shared/nebula/assistant";
import { isChats } from "@shared/nebula/chats";
import type { Page, World as Said } from "@shared/nebula/intent";
import { HAND_ROWS, SETTINGS_TABS, type SettingsTab } from "@shared/nebula/settingsRows";
import type { Machine, ProjectGroup } from "./projectGroups";
import type { Worktree } from "@shared/nebula/types";
import type { World } from "./reducer";
import { channelHref, threadHref } from "./routes";

type Screen = Omit<Page, "go"> & { href: Href; tab?: true };
const SCREENS: Screen[] = [
  { id: "home", label: "Home", words: ["home", "home page"], href: "/", tab: true },
  { id: "chat", label: "Assistant", words: ["chat", "the chat", "assistant", "the assistant"], href: "/chat" },
  { id: "chats", label: "Chats", words: ["chats", "all chats", "my chats"], href: "/chats" },
  { id: "tasks", label: "Tasks", words: ["tasks", "threads", "all threads", "working", "what's working", "what's running"], href: "/tasks", tab: true },
  { id: "decisions", label: "Decisions", words: ["decisions", "decision", "inbox", "waiting", "what's waiting", "what is waiting", "what's waiting on me", "what needs me", "needs me", "needs you"], href: "/decisions", tab: true },
  { id: "projects", label: "Projects", words: ["projects", "all projects"], href: "/projects", tab: true },
  { id: "usage", label: "Usage", words: ["usage", "agent usage"], href: "/usage" },
  { id: "week", label: "Your week", words: ["week", "your week", "this week"], href: "/week" },
  { id: "notifications", label: "Notifications", words: ["notifications", "quiet hours"], href: "/notifications" },
];
// Only the id is read here: the desktop's `go` has nothing to open on a phone.
const PAGES: Page[] = SCREENS.map(({ id, label, words }) => ({ id, label, words, go: { view: "home" } }));

/** Where the phone keeps a section of the desktop's Settings; the rest are the Mac's. */
const SETTINGS: Partial<Record<SettingsTab, Href>> = {
  Appearance: "/settings",
  Notifications: "/notifications",
  Updates: "/settings",
  Sessions: "/every",
  Assistant: "/settings",
  Machines: "/settings",
  Projects: "/projects-settings",
};

export type PlaceMachine = Pick<Machine, "hostId" | "name"> & { world: World };

export function placesWorld(machines: readonly PlaceMachine[], groups: readonly ProjectGroup[], waiting: ReadonlySet<string>, openThread: string | null, nameOf = (_hostId: string, wt: Worktree) => wt.branch): Said {
  const many = machines.length > 1;
  const groupOf = new Map(groups.flatMap((g) => g.locations.map((l) => [`${l.hostId}\n${l.projectId}`, g] as const)));
  const own = (hostId: string, id: string) => {
    const p = machines.find((m) => m.hostId === hostId)?.world.projects[id];
    return !!p && (isAssistant(p) || isChats(p));
  };
  return {
    projects: groups.filter((g) => !g.locations.some((l) => own(l.hostId, l.projectId))).map((g) => ({ id: g.key, name: g.name, machine: null })),
    threads: machines.flatMap((m) =>
      Object.values(m.world.agents).flatMap((a) => {
        const wt = m.world.worktrees[a.worktree_id];
        const project = wt && m.world.projects[wt.project_id];
        if (a.archived || !project || isAssistant(project)) return [];
        const g = groupOf.get(`${m.hostId}\n${project.id}`);
        return [
          {
            id: a.id,
            name: a.name,
            project: g?.key ?? project.id,
            projectName: g?.name ?? project.name,
            branch: nameOf(m.hostId, wt),
            machine: many ? m.name : null,
            busy: a.status === "running",
            needsYou: a.status === "needs_feedback" || waiting.has(`${m.hostId}/${a.id}`),
            recentAt: a.status_changed_at,
          },
        ];
      }),
    ),
    pages: PAGES,
    settingsTabs: SETTINGS_TABS,
    settings: HAND_ROWS,
    openThread,
  };
}

/** The screen for `p`; `tab` when it's one of the tab bar's. Null when only
 *  the Mac has it. */
export function placeHref(p: Place, machines: readonly PlaceMachine[]): { href: Href; tab: boolean } | null {
  const { to } = p;
  if (to.kind === "page") {
    const s = SCREENS.find((x) => x.id === to.page.id);
    return s ? { href: s.href, tab: !!s.tab } : null;
  }
  if (to.kind === "settings") {
    const href = to.tab ? SETTINGS[to.tab as SettingsTab] : "/settings";
    return href ? { href, tab: href === "/settings" } : null;
  }
  if (to.kind === "project") return { href: channelHref(to.id), tab: false };
  const m = machines.find((x) => x.world.agents[to.id]);
  return m ? { href: threadHref(m.hostId, to.id), tab: false } : null;
}

export const onTheMac = (p: Place) => `that's in the Mac app, under ${p.name}, and the iPhone app has no screen for it`;
