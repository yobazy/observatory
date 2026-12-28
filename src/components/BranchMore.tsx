// A branch's ⋯ in the narrow river list: everything but Ship, which its
// head has no room for (a new task, Draft the commit message, start the
// project, open it in an editor, a new shell, its archived threads) ahead of the branch's own menu
// (open, review, note, delete).
import { treeName } from "../nebula/copies";
import { request } from "../nebula/client";
import { attempt } from "../nebula/attempt";
import { flash, getState, setState, useAppState } from "../nebula/store";
import { shipKind, type GitState } from "../nebula/git";
import { takerFor } from "../nebula/actions";
import type { Worktree } from "../nebula/types";
import { chosenEditor, openInEditor, useEditors } from "./Editor";
import type { MenuItem } from "./Menu";
import { runTerminal } from "../nebula/runs";
import { RunSetupDialog, useStart } from "./Run";
import type { OpenMenu } from "./SessionRow";

export function BranchMore({
  worktree,
  git,
  onMenu,
  onNewTask,
  onDraft,
  archived,
}: {
  worktree: Worktree;
  git: GitState | undefined;
  onMenu: OpenMenu;
  onNewTask: () => void;
  onDraft: () => void;
  /** Its archived threads, shown or hidden from here. */
  archived: { count: number; shown: boolean; toggle: () => void };
}) {
  const state = useAppState();
  const { setup, setSetup, start } = useStart(worktree);
  const app = chosenEditor(useEditors());
  const running = !!runTerminal(state, worktree.id)?.alive;
  const commit = !!git && !("error" in git) && shipKind(git, worktree) === "commit";
  const extra: MenuItem[] = [
    { label: `New task on ${treeName(worktree)}`, run: onNewTask },
    ...(commit
      ? [
          {
            label: "Draft the commit message…",
            run: () => {
              const taker = takerFor(getState(), worktree.id);
              if (taker.kind === "busy") flash(`${taker.agent.name} is still working on this branch`);
              else onDraft();
            },
          },
        ]
      : []),
    ...(!worktree.is_main && !running ? [{ label: "Start the project", run: () => void start() }] : []),
    ...(app && !state.machineOf[worktree.id] ? [{ label: `Open in ${app}`, run: () => void openInEditor(worktree, app) }] : []),
    {
      label: "New shell",
      run: () =>
        void attempt(
          request("CreateTerminal", { worktree: worktree.id, name: null }).then((c) => {
            if (c && "Terminal" in c) setState({ selectedSession: { Terminal: c.Terminal } });
          }),
        ),
    },
    ...(archived.count ? [{ label: `${archived.shown ? "Hide" : "Show"} ${archived.count} archived`, run: archived.toggle }] : []),
  ];
  return (
    <>
      <button
        className="icon-btn band-more"
        aria-haspopup="menu"
        aria-label={`More for ${treeName(worktree)}`}
        title="New task, Draft, start, open in an editor, a new shell, archived threads, and the branch's menu"
        onClick={(e) => onMenu(e, { Worktree: worktree, extra })}
      >
        ⋯
      </button>
      {setup && <RunSetupDialog worktree={worktree} onClose={() => setSetup(false)} onSaved={() => void start()} />}
    </>
  );
}
