// Every Settings row written by hand in Settings.tsx and SettingsMore.tsx,
// by the id it carries as `data-setting`, so search, ⌘K and links elsewhere
// in the app can open it. Rows declared as data (settings.ts) get theirs from
// their key (settingsIndex.ts). tests/settingsIndex.test.mjs checks every
// rendered row has an id listed here, and its label is the row's.

/** Settings' sections, in the order the list down its side shows them. A
 *  section's name is its id: what `tab` holds here and in openSettings. */
export const SETTINGS_TABS = [
  "Appearance",
  "Notifications",
  "Shortcuts",
  "Privacy",
  "Updates",
  "Sessions",
  "Reading & previews",
  "Agents",
  "Dispatch & automations",
  "Assistant",
  "Leads",
  "Quick commands",
  "Machines",
  "n8n",
  "Terminal app",
  "Projects",
] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];

/** The sections under the headings the list groups them by: the app itself,
 *  the work it does, what it reaches, what few people change, and last the
 *  projects, however many there are. */
export const SETTINGS_NAV: { title: string; tabs: SettingsTab[] }[] = [
  { title: "App", tabs: ["Appearance", "Notifications", "Shortcuts", "Privacy", "Updates"] },
  { title: "Work", tabs: ["Sessions", "Reading & previews", "Agents", "Dispatch & automations", "Assistant", "Leads", "Quick commands"] },
  { title: "Connections", tabs: ["Machines", "n8n"] },
  { title: "Advanced", tabs: ["Terminal app"] },
  { title: "Projects", tabs: ["Projects"] },
];

/** Where a tab saved before the sections came opens now. */
const RENAMED: Record<string, SettingsTab> = { General: "Sessions", Project: "Projects", "Project commands": "Projects", Experimental: "Terminal app" };

/** The Projects section's page of defaults for every project, as
 *  `settingsProject` holds it; any other value is a card key (a project's
 *  id, or `folder:<path>` for Home's plain folder), and null is the project
 *  you're in. */
export const DEFAULTS_PAGE = "defaults";

/** The rows on that page; every other Projects row is on a project's page. */
export const PROJECT_DEFAULT_ROWS = ["projects-folder", "permissions-default", "care-default", "main-sync-default"];

/** The rows Home's plain folder page has (ProjectPage.tsx): no commands,
 *  worktrees, care, scope, checks, budget or lead, since it isn't a project. */
export const FOLDER_PAGE_ROWS = [
  "project-description",
  "project-skills",
  "project-task-kinds",
  "project-where",
  "project-permissions",
  "project-home",
  "project-scheduling",
];

/** The section to open for a remembered tab: itself, where it went, or the first. */
export function settingsTabOf(saved: string): SettingsTab {
  if ((SETTINGS_TABS as readonly string[]).includes(saved)) return saved as SettingsTab;
  return RENAMED[saved] ?? SETTINGS_TABS[0];
}

export interface SettingEntry {
  id: string;
  tab: SettingsTab;
  /** The group it's under in its tab, if any. */
  group?: string;
  label: string;
  hint?: string;
  /** Other words people look for it by. */
  keywords?: string[];
  /** The row that shows this one: a link to it lands there while it's folded away. */
  parent?: string;
  /** A shortcut in the Shortcuts tab: found in Settings, not offered in ⌘K. */
  shortcut?: boolean;
}

type Hand = Omit<SettingEntry, "tab" | "group">;

const rows = (tab: SettingsTab, group: string | undefined, list: Hand[]): SettingEntry[] => list.map((r) => ({ ...r, tab, group }));

export const HAND_ROWS: SettingEntry[] = [
  ...rows("Appearance", "Desktop app", [
    { id: "app-mode", label: "Appearance", hint: "System follows macOS. Black is pure black, for OLED screens.", keywords: ["dark", "light", "black", "mode", "theme"] },
    { id: "app-theme", label: "Theme", hint: "The window's colors, in the appearance above. The iPhone app has the same themes, in its own Settings.", keywords: ["theme", "colors", "colours", "palette", "look", "graphite", "dusk", "moss", "ember", "tide"] },
    { id: "app-size", label: "App size", hint: "How big everything is: text, icons and spacing.", keywords: ["text size", "font size", "zoom", "scale", "bigger", "larger", "smaller", "accessibility"] },
    { id: "color-theme", label: "Accent", hint: "Default is the theme's own. The others are shared with the terminal app.", keywords: ["accent", "colour", "color theme"] },
    { id: "sidebar-cat", label: "Pet", hint: "Your pet in the window's corner: say what you want and it starts the thread. And a cat that keeps a working thread company in the Read view.", keywords: ["cat", "jaguar", "assistant", "corner", "sidebar cat"] },
    { id: "status-bar", label: "Status bar", hint: "A line along the bottom of the window: usage, threads, the branch, dev servers, keep awake and the daemon." },
    { id: "one-column-sidebar", label: "One-column sidebar", hint: "Projects fold open in place to show their tasks. Off, projects and tasks are two columns side by side.", keywords: ["layout", "river", "rail"] },
  ]),
  ...rows("Appearance", "Terminal text", [
    { id: "terminal-size", label: "Size", hint: "On top of the app's size. ⌘+ and ⌘− change it from anywhere; ⌘0 puts it back.", keywords: ["font size", "text size", "zoom"] },
    { id: "terminal-line-spacing", label: "Line spacing", hint: "Tight fits more lines on screen; Relaxed is easier to read.", keywords: ["line height"] },
    { id: "terminal-font", label: "Font", hint: "Shown in your size and spacing. Picking one changes the terminal now.", keywords: ["typeface", "monospace"] },
  ]),
  ...rows("Sessions", "Threads", [
    { id: "auto-close", label: "Close safe threads after a day", hint: "A thread whose last reply ends Safe to close is archived once it has sat finished for 24 hours.", keywords: ["archive"] },
    { id: "made-under-rows", label: "Show what threads made under them", hint: "The newest pictures a thread made, small under its row in the sidebar.", keywords: ["thumbnails", "pictures", "images", "screenshots"] },
  ]),
  ...rows("Sessions", "Worktrees", [
    { id: "code-editor", label: "Code editor", hint: "What a branch's </> button opens its checkout in.", keywords: ["vs code", "cursor", "zed", "ide"] },
    { id: "autoclean", label: "Clean up worktrees on their own", hint: "On each machine: merged ones half an hour after their threads go quiet and, if you turn them on, unchanged and inactive ones. You see what goes first.", keywords: ["merged", "unchanged", "inactive", "idle", "old", "days", "archive", "delete", "remove", "pc", "machine"] },
  ]),
  ...rows("Sessions", "Drafting messages", [
    { id: "draft-command", label: "Draft command", hint: "Draft beside Commit & push and Open PR runs this in the worktree with the diff on its input.", keywords: ["commit message", "pull request"] },
  ]),
  ...rows("Reading & previews", "Read view", [
    { id: "reader-text-size", label: "Text size", hint: "How large replies read when a thread is shown as Read, on top of the app's size.", keywords: ["font"] },
    { id: "reader-width", label: "Width", hint: "A column kept to a comfortable line length, or the whole pane." },
    { id: "chat-bubbles", label: "Chat bubbles", hint: "Your messages in the project's colour and replies in soft bubbles, with the time only where time has passed.", keywords: ["messages", "colour", "color", "time"] },
    { id: "read-detail", label: "Detail", hint: "How much of the work a thread shows as Read: Normal, Thinking or Verbose. A thread's ⋯ can set its own.", keywords: ["normal", "thinking", "verbose", "steps", "tool calls", "output"] },
    { id: "preselect-recommended", label: "Preselect the recommended option", hint: "A decision starts with the reply's own pick picked, so Confirm sends it at once. Off, Confirm waits for you to pick.", keywords: ["decision", "confirm", "default", "pick"] },
    { id: "waiting-panel", label: "Answer other threads from here", hint: "While you're in a thread, a prompt another one stops at shows in the corner, to answer without leaving. Off, it waits in the Inbox.", keywords: ["prompt", "permission", "yes", "panel", "corner"] },
    { id: "notes-folder", label: "Notes folder", hint: "Where Save as note on a reply writes it, as Markdown: an Obsidian vault, or any folder.", keywords: ["obsidian", "vault"] },
  ]),
  ...rows("Reading & previews", "Previews", [
    { id: "preview-placement", label: "Open previews", hint: "Clicking a path in a terminal opens the file: an HTML mockup, a Markdown doc, an image.", keywords: ["over", "beside"] },
    { id: "preview-hover", label: "Preview on hover", hint: "Resting the pointer on a path shows a small preview of the file." },
    { id: "preview-shown-files", label: "Open files agents show", hint: "When an agent runs nebula open on a file, it opens in the preview." },
    { id: "dev-servers", label: "Open dev servers here", hint: "A dev server's address opens in the preview. Off, it opens in your browser.", keywords: ["browser", "localhost"] },
    { id: "web-links", label: "Open web links", hint: "Where a link in a thread opens. Hold ⌥ for the other one, or right-click it.", keywords: ["browser", "url", "github", "external", "tabs"] },
  ]),
  ...rows("Dispatch & automations", "Dispatch", [
    { id: "router", label: "Router", hint: "The command that turns a pasted list into a plan." },
    { id: "dispatch-cap", label: "Sessions at once", hint: "The most that work at the same time on each machine, however they were started.", keywords: ["limit", "concurrency", "parallel", "memory", "disk", "automatic"] },
    { id: "budgets", label: "Budgets", hint: "What all agents may cost in a day or 7 days before queued tasks wait. Every machine counts.", keywords: ["cost", "money", "spend", "daily", "weekly", "limit"] },
    { id: "task-budget", label: "Task budget", hint: "What one thread may spend since your last message to it, in the dollars the usage view shows.", keywords: ["cost", "money", "spend"] },
  ]),
  ...rows("Dispatch & automations", "Helpers", [
    { id: "triage-on", label: "Triage queue", hint: "A cheap model reads the end of each open thread that changed and says in one line what it needs from you.", keywords: ["⌘J"] },
    { id: "triage-command", label: "Triage command", hint: "The command that reads the threads. Empty uses Haiku with no tools.", parent: "triage-on" },
    { id: "tagger", label: "Thread tagging", hint: "Tags untagged threads from their project's tags, every 10 minutes.", keywords: ["tags"] },
    { id: "suggest-on", label: "Next-prompt suggestions", hint: "A few things you might send next, under a reply, and what a long command does when a thread asks to run one. The thread's own agent writes them, on a small model." },
    { id: "suggest-command", label: "Suggestions command", hint: "One command for every thread. Empty asks each thread's own agent: Haiku, Codex Luna or OpenCode's small model.", parent: "suggest-on" },
  ]),
  ...rows("Dispatch & automations", "Finished work", [
    { id: "review-on", label: "Check before done", hint: "When a thread's turn ends with changes, the app runs the project's checks and a read-only reviewer.", keywords: ["review"] },
    { id: "review-command", label: "Review command", hint: "The command that reviews. It runs in the checkout." },
    { id: "triage-stale", label: "Stale after", hint: "A thread unchanged this long is stale: last in the queue, and marked in Stages." },
    { id: "park-on", label: "Park idle threads in Ideas", hint: "A thread that finished and sat unchanged becomes an idea in its project, and its session is archived." },
    { id: "park-days", label: "Park after", hint: "How long a thread sits unchanged before it's parked.", parent: "park-on" },
  ]),
  ...rows("Dispatch & automations", "Automations", [
    { id: "automation-labels", label: "Jobs to list", hint: "Label prefixes of the launchd agents the Automations view shows.", keywords: ["launchd"] },
  ]),
  ...rows("Agents", "Starting agents", [
    { id: "trust-preflight", label: "Trust new worktrees for the agent", hint: "Mark a new worktree as trusted the way its CLI would, so the task's prompt isn't held up." },
    { id: "agent-teams", label: "Let threads work with other agents", hint: "A thread can start a teammate on Claude Code, Codex, Cursor, Pi or OpenCode and trade messages with it.", keywords: ["team", "teammate", "orchestration", "multi-agent", "mail", "second opinion"] },
    { id: "launch-table", label: "What each agent gets at launch", hint: "nebula passes the model and effort today.", keywords: ["plan mode", "flags"] },
  ]),
  ...rows("Agents", "Agent CLI updates", [
    { id: "agent-cli-check", label: "Tell me when an agent CLI has an update", hint: "Compares the Claude Code, Codex, Pi and OpenCode you have installed with their newest release, after launch and daily.", keywords: ["upgrade", "version", "npm", "homebrew", "claude update"] },
    { id: "agent-cli-check-now", label: "Check agent CLIs now", hint: "Looks for agent CLI updates right away.", keywords: ["upgrade", "version"] },
  ]),
  ...rows("Agents", "Status hooks", [
    { id: "status-hooks", label: "Hear more from Claude Code", hint: "Observatory writes five hook entries into .claude/settings.local.json in every nebula worktree." },
    { id: "status-hooks-remove", label: "Remove Observatory's status hooks", hint: "Takes Observatory's five entries out of every worktree's .claude/settings.local.json." },
  ]),
  ...rows("Agents", "Sessions", [
    { id: "idle-compaction", label: "Compact idle Claude threads", hint: "Sends /compact to a long idle Claude thread before its one-hour prompt cache runs out.", keywords: ["context", "cache", "compact"] },
    { id: "auto-continue", label: "Continue after a usage limit", hint: "Tells a thread stopped at a usage limit to continue a minute after the limit resets.", keywords: ["rate limit", "resume", "quota"] },
  ]),
  ...rows("Agents", "Handing tasks between projects", [
    { id: "handoff", label: "Let agents start tasks in other projects", hint: "Put this in your global CLAUDE.md or AGENTS.md.", keywords: ["handoff"] },
  ]),
  ...rows("Quick commands", "Commands", [
    { id: "quick-commands", label: "Quick commands", hint: "Prompts and terminal text you send to the thread you're on, from the palette or the Quick button.", keywords: ["snippets", "saved prompts", "macros", "shell"] },
  ]),
  ...rows("Assistant", "Assistant", [
    { id: "assistant-home", label: "Where the assistant lives", hint: "Answers quick questions about every project, from the pet, Quick entry and the phone.", keywords: ["machine", "off", "restart", "pet", "question"] },
  ]),
  ...rows("Leads", "Project leads", [
    { id: "project-leads", label: "Project leads", hint: "One thread per project that hears of its tasks and answers their questions.", keywords: ["level", "personality", "instructions", "pet"] },
  ]),
  ...rows("Leads", "Top lead", [
    { id: "top-lead", label: "Top lead", hint: "One thread over every project. Tasks ask it about other projects.", keywords: ["folder", "model", "notes"] },
  ]),
  ...rows("Leads", "How tasks ask a lead", [
    { id: "lead-answers", label: "Answers", hint: "Every lead writes one line per answer to answers.log beside its notes." },
    { id: "ask-line", label: "Ask a lead first", hint: "Dispatch's tasks and Start task get this line when a lead is running." },
  ]),
  ...rows("Projects", "Defaults for every project", [
    { id: "projects-folder", label: "Where new projects go", hint: "The folder Add a project clones into and creates new projects in.", keywords: ["projects folder", "clone", "create", "programming", "parent"] },
    { id: "permissions-default", label: "Permissions", hint: "How threads get their tool calls approved in a project that doesn't set its own.", keywords: ["run free", "reviewer approves", "ask me", "global"] },
    { id: "care-default", label: "Care", hint: "The care a thread gets when neither it nor its project picks one.", keywords: ["quick", "standard", "careful", "global"] },
    { id: "main-sync-default", label: "Keep main up to date", hint: "Fetch each project's main branch and fast-forward it when that's safe.", keywords: ["sync", "pull", "fetch", "fast-forward", "origin", "git"] },
  ]),
  ...rows("Projects", "How tasks run", [
    { id: "project-where", label: "Where tasks run", hint: "Each task in its own worktree, or side by side in the main checkout.", keywords: ["policy", "worktree", "shared", "isolated", "concurrency"] },
    { id: "project-base", label: "Start new work from", hint: "The branch new worktrees are cut from: New task, Dispatch and the lead.", keywords: ["base", "branch", "worktree", "develop"] },
    { id: "project-push", label: "Push after every turn", hint: "Push the branch each time a thread's turn ends. Fast-forward only.", keywords: ["git"] },
    { id: "project-main-sync", label: "Keep main up to date", hint: "Fast-forward this project's main branch to origin's on its own: Default, On or Off.", keywords: ["sync", "pull", "fetch", "origin", "git"] },
    { id: "project-shared-files", label: "Shared files", hint: "Files each new worktree gets from the main checkout, copied or linked, such as .env.", keywords: ["env", "node_modules", "symlink", "link", "copy", "worktree"] },
    { id: "project-scripts", label: "Worktree scripts", hint: "Setup runs in each new worktree, archive before one is removed.", keywords: ["npm install", "orca.yaml", "setup", "archive"] },
  ]),
  ...rows("Projects", "Permissions and checks", [
    { id: "project-permissions", label: "Permissions", hint: "How its threads get their tool calls approved: ask me, reviewer approves, or run free.", keywords: ["run free", "reviewer approves", "ask me", "lead decides", "delete", "machine", "copy"] },
    { id: "project-care", label: "Care", hint: "The care its threads get when they don't pick one.", keywords: ["quick", "standard", "careful"] },
    { id: "project-scope", label: "Keep threads to this project", hint: "Threads ask before they edit elsewhere or reach outside the project.", keywords: ["scope"] },
    { id: "project-checks", label: "Checks", hint: "Check finished work before it shows as done, with these commands.", keywords: ["review", "tests"] },
    { id: "project-budget", label: "Daily budget", hint: "Past this today, its Dispatch tasks wait.", keywords: ["cost", "money", "spend"] },
  ]),
  ...rows("Projects", "Lead", [
    { id: "project-lead", label: "Lead", hint: "The thread that hears of this project's tasks and answers their questions.", keywords: ["level", "pet"] },
  ]),
  ...rows("Projects", "Commands", [
    { id: "project-run", label: "Run command", hint: "What Start runs in a worktree, e.g. npm run dev.", keywords: ["dev server", "nebula.json"] },
    { id: "project-open", label: "Open command", hint: "What ⇧O runs in the terminal app, to open a worktree.", keywords: ["nebula.json"] },
  ]),
  ...rows("Projects", "What lives here", [
    { id: "project-description", label: "Description", hint: "What lives in the project, so Dispatch knows which tasks belong.", keywords: ["card", "router"] },
    { id: "project-skills", label: "Skills", hint: "The skills its agents have, from .claude/skills." },
    { id: "project-task-kinds", label: "Task kinds", hint: "Kinds of task that belong here, e.g. job applications." },
  ]),
  ...rows("Projects", "Home", [
    { id: "project-home", label: "Use as Home", hint: "Errands and scheduling run here.", keywords: ["errands"] },
    { id: "project-scheduling", label: "Scheduling", hint: "How Home books time for tasks that are yours.", parent: "project-home", keywords: ["calendar"] },
  ]),
  ...rows("Machines", "This Mac", [
    { id: "phone-serve", label: "Let my phone connect", hint: "Runs Observatory's server for the iPhone app on this Mac, on your tailnet only, and keeps it running.", keywords: ["phone", "iphone", "mobile", "serve", "tailscale", "server"] },
    { id: "pair-phone", label: "Pair a phone", hint: "A QR code and a code for the iPhone app, good once for 10 minutes.", keywords: ["qr", "code", "mobile", "iphone"] },
    { id: "paired-devices", label: "Paired devices", hint: "The phones that can reach this Mac, and Revoke.", keywords: ["revoke", "unpair", "phone", "mobile"] },
    { id: "phone-updates", label: "App updates", hint: "Where the iPhone app takes its updates from: pc.", keywords: ["ota", "update", "phone"] },
  ]),
  ...rows("n8n", "Instance", [
    {
      id: "n8n-instance",
      label: "n8n instance",
      hint: "Its address and an API key, for the Pipelines page: connect, replace the key or remove it.",
      keywords: ["n8n", "pipelines", "workflows", "api key", "connector", "ingestion"],
    },
  ]),
  ...rows("Machines", "All machines", [
    { id: "machine-name", label: "This machine's name", hint: "What the machine chips and the status bar call this machine.", keywords: ["hostname", "rename"] },
    {
      id: "machines",
      label: "Other machines",
      hint: "Each one running observatory serve behind its own tailnet address: add, test, edit or remove one. Their threads join this list.",
      keywords: ["add machine", "remote", "server", "pc", "tailnet", "retry", "asleep"],
    },
    {
      id: "pair-machine",
      label: "Pair with a machine",
      hint: "Trade the code observatory pair shows on another machine for this Mac's own key to it, so its threads reach this list from any build.",
      keywords: ["pair", "code", "token", "link", "pc", "remote"],
    },
    {
      id: "lead-hands",
      label: "Act for project leads with this app closed",
      hint: "A machine's server starts tasks, nudges, merges and archives for the project leads on it while your Mac sleeps.",
      keywords: ["lead", "overnight", "asleep", "pc", "server", "merge", "unattended"],
    },
    {
      id: "new-tasks-run-on",
      label: "New tasks run on",
      hint: "Where a project's first task starts, This Mac or another machine. After that, where its last one ran.",
      keywords: ["run on", "default machine", "pc", "new task", "where"],
    },
  ]),
  ...rows("Updates", "Updates", [
    { id: "updates", label: "Check for updates", hint: "The version you're on, and whether a newer one is ready.", keywords: ["version", "upgrade", "release"] },
  ]),
  ...rows("Notifications", "Sounds", [
    { id: "sounds", label: "Sounds", hint: "A soft chime when a turn ends or a task starts waiting on you, unless you're looking at it.", keywords: ["volume", "chime", "notification sound"] },
    { id: "sand-sound", label: "Sand when a thread finishes", hint: "A soft hiss of settling sand instead of the chime, only while the app is in the background.", keywords: ["sound"] },
  ]),
  ...rows("Notifications", "Quiet hours", [
    { id: "quiet-hours", label: "Quiet hours", hint: "No chimes, banners or pushes to the phone between these times.", keywords: ["do not disturb", "notifications", "night", "push"] },
    { id: "quiet-days", label: "On these nights", hint: "The day each quiet stretch starts.", keywords: ["weekend", "weekdays", "quiet hours"] },
  ]),
  ...rows("Notifications", "Pushes to the phone", [
    { id: "phone-pushes", label: "Pushed at once", hint: "Waiting on you and stopped with an error, unless the phone turns them off.", keywords: ["push", "phone", "notifications"] },
    { id: "phone-check-ins", label: "Check-ins", hint: "Finished threads, gathered into a few pushes a day.", keywords: ["push", "phone", "gathered", "finished"] },
    { id: "phone-brief", label: "Morning brief", hint: "One push in the morning: what finished overnight, what waits on you, the Matrix's top idea.", keywords: ["push", "phone", "morning", "brief"] },
  ]),
  ...rows("Notifications", "Menu bar", [
    { id: "menu-bar", label: "Keep running in the menu bar", hint: "Closing the window hides it. The menu bar icon counts tasks waiting on you.", keywords: ["badge", "count"] },
  ]),
  ...rows("Privacy", "Conversation search", [
    { id: "convo-index", label: "Index my conversations", hint: "So searches find what your threads said. Kept on each machine, never sent.", keywords: ["search", "history", "full text", "threads", "transcripts"] },
  ]),
  ...rows("Privacy", "Workflow metrics", [
    { id: "metrics", label: "Note how I use Observatory", hint: "The views you open, what you start, answer and try again, terminal fallbacks and errors by kind, for the Metrics view. Never what you type.", keywords: ["metrics", "analytics", "workflows", "telemetry"] },
    { id: "metrics-to", label: "Kept on", hint: "This machine, and the machine they're sent to (pc).", keywords: ["metrics"] },
    { id: "metrics-view", label: "Metrics", hint: "Top workflows, funnels, time to answer, terminal fallbacks and errors.", keywords: ["metrics", "report"] },
  ]),
  ...rows("Privacy", "Weekly review", [
    { id: "week-review", label: "Suggest what to fix, once a week", hint: "Your own Claude reads what was counted and the moments you marked, and suggests at most three things. It starts nothing.", keywords: ["weekly", "review", "suggestions", "learning", "improve"] },
    { id: "week-talk", label: "Read what I wrote, in projects I pick", hint: "Your messages that week, to find why things went wrong. No other project's threads are read.", parent: "week-review", keywords: ["conversations", "messages", "threads"] },
    { id: "week-projects", label: "Projects it may read", hint: "Only the ones ticked.", parent: "week-review" },
  ]),
  ...rows("Privacy", "Usage log", [
    { id: "use-log", label: "Keep a usage log", hint: "Notes what you click, the views and dialogs you open, the shortcuts you press and the errors you hit." },
    { id: "use-log-file", label: "The log", hint: "One JSON line per event, in usage-log.jsonl." },
    { id: "moments", label: "Marked moments", hint: "⇧⌘M saves the last minute of this log, what's on screen and a screenshot to a folder." },
  ]),
  ...rows("Shortcuts", "From any app", [
    { id: "quick-entry", label: "Quick entry", hint: "A message box over any app: text the assistant, or start a task with @project.", keywords: ["shortcut", "global", "hotkey", "assistant", "duet", "control option space"] },
    { id: "quick-capture", label: "Quick capture hotkey", hint: "Starts a new task from any app: pick the project, type, done.", keywords: ["shortcut", "global"] },
  ]),
  // Shown under "⌘K commands"; indexed as the palette, so "cmd k" still finds the ⌘K shortcut first.
  ...rows("Shortcuts", "Command palette", [
    {
      id: "do-model",
      label: "Read commands with a local model",
      hint: "When the palette finds no command in what you typed, a local model you set up reads it and offers its guess as a Do row.",
      keywords: ["ollama", "qwen", "pc", "voice", "dictation", "palette", "command k", "ai", "llm"],
    },
    { id: "do-endpoint", label: "Endpoint", hint: "The address and port Ollama listens on, or any OpenAI-compatible server. Nothing is sent until you enter it.", parent: "do-model", keywords: ["ollama", "url", "pc"] },
    { id: "do-model-name", label: "Model", hint: "One that calls tools. Its answers are marked Guessed with its name.", parent: "do-model", keywords: ["qwen", "ollama"] },
    { id: "do-test", label: "Test the model", hint: "Asks it “open the matrix” and says what came back and how long it took.", parent: "do-model", keywords: ["ollama", "try"] },
  ]),
];

/** The desktop app's shortcuts, as the Shortcuts tab lists them. */
export const SHORTCUTS: [string, string][] = [
  ["⌘K", "Command palette: jump to anything, run any action"],
  ["⌃⌥Space", "Quick entry, from any app: text the assistant or start a task (set it above)"],
  ["⇧⌘P", "Your pet: ask the assistant, start a task or an idea"],
  ["⌘N", "New task in the selected project"],
  ["⌘O", "Add a project"],
  ["⌘P", "Open a file in the selected project, by name"],
  ["⇧⌘F", "Search the selected project's files for text"],
  ["⇧⌘E", "Show or hide the file tree, in the inspector"],
  ["⌥⌘I", "Show or hide the inspector: changes, files, PR and servers"],
  ["⌥⌘P", "Filter projects"],
  ["⌘1 – ⌘9", "Jump to a project"],
  ["⇧⌘A", "Mark the open thread active, or clear the mark"],
  ["⌥⌘A", "The project's threads you haven't marked active, to pick up more"],
  ["⌘J", "Next in the triage queue, or the next session waiting on you"],
  ["⌘I", "Write an idea down for later"],
  ["⇧⌘I", "Ideas: everything written down to start later"],
  ["⇧⌘R", "Matrix: what to do next, across projects"],
  ["⇧⌘L", "Stages: every branch by where it is, across projects"],
  ["⌘U", "Agent usage"],
  ["⇧⌘U", "Attach files, in a reply or a task"],
  ["⌘,", "Settings"],
  ["⌘+ ⌘− ⌘0", "Terminal text: larger, smaller, back to normal"],
  ["⌘B", "Hide or show the projects sidebar"],
  ["⌥⌘B", "Hide or show the tasks column"],
  ["⌘G", "Watch up to four tasks in a grid"],
  ["⇧⌘G", "The map: every agent as a star, and who's talking to whom"],
  ["⇧↵", "Newline in a Claude Code prompt"],
  ["⇧⌘M", "Mark this moment: save what the app was doing, and copy where"],
];

export const shortcutId = (keys: string) => `shortcut:${keys}`;

export const SHORTCUT_ROWS: SettingEntry[] = SHORTCUTS.map(([keys, what]) => ({
  id: shortcutId(keys),
  tab: "Shortcuts",
  group: "Desktop app",
  label: what,
  keywords: [keys],
  shortcut: true,
}));

/** A project's own row in a list of matches, placed under the project it
 *  opens at instead of "Projects"; null for any other row, the defaults for
 *  every project among them, and when no project is known. */
export function projectRowPlace(e: Pick<SettingEntry, "id" | "tab" | "group">, project?: string): string | null {
  if (!project || e.tab !== "Projects" || !e.id.startsWith("project-") || PROJECT_DEFAULT_ROWS.includes(e.id)) return null;
  return e.group ? `${project} › ${e.group}` : project;
}
