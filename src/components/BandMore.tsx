// A branch's ⋯ in the narrow river list: the buttons its head has no room
// for (start the project, open it in an editor, a new shell) ahead of the
// branch's own menu (open, review, note, delete).
import { request } from "../nebula/client";
import { setState, useAppState } from "../nebula/store";
import type { Worktree } from "../nebula/types";
import { chosenEditor, openInEditor, useEditors } from "./Editor";
import type { MenuItem } from "./Menu";
import { runTerminal } from "../nebula/runs";
import { RunSetupDialog, useStart } from "./Run";
import type { OpenMenu } from "./SessionRow";

export function BandMore({ worktree, onMenu }: { worktree: Worktree; onMenu: OpenMenu }) {
  const state = useAppState();
  const { setup, setSetup, start } = useStart(worktree);
  const app = chosenEditor(useEditors());
  const running = !!runTerminal(state, worktree.id)?.alive;
  const extra: MenuItem[] = [
    ...(!worktree.is_main && !running ? [{ label: "Start the project", run: () => void start() }] : []),
    ...(app && !state.machineOf[worktree.id] ? [{ label: `Open in ${app}`, run: () => void openInEditor(worktree, app) }] : []),
    {
      label: "New shell",
      run: () =>
        void request("CreateTerminal", { worktree: worktree.id, name: null }).then((c) => {
          if (c && "Terminal" in c) setState({ selectedSession: { Terminal: c.Terminal } });
        }),
    },
  ];
  return (
    <>
      <button
        className="icon-btn band-more"
        aria-haspopup="menu"
        aria-label={`More for ${worktree.branch}`}
        title="Start, open in an editor, a new shell, and the branch's menu"
        onClick={(e) => onMenu(e, { Worktree: worktree, extra })}
      >
        ⋯
      </button>
      {setup && <RunSetupDialog worktree={worktree} onClose={() => setSetup(false)} onSaved={() => void start()} />}
    </>
  );
}
