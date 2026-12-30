// Where what Home starts will run, said on its box before it starts and
// changed there: a task's machine and checkout, and a chat's machine
// (chatsStart.ts). A chat runs on the assistant's when that's reached, so it
// goes on with the Mac shut, else on this Mac.
import { useMemo } from "react";
import { chatMachine } from "../nebula/chatsStart";
import { machineList } from "../nebula/machines";
import type { RunOnChoice } from "../nebula/runOn";
import type { State } from "../nebula/store";
import { Part, useMachineItems } from "./launch/RunLine";
import { useMachineWord, type useRunOn } from "./RunOnField";

/** `picked`: undefined until one is, by hand. */
export function useChatOn(state: State, picked: string | null | undefined) {
  const choices = useMemo(
    (): RunOnChoice[] => [
      // A chat has no project to be set up anywhere, so nowhere lacks one.
      { machine: null, label: "This Mac", ready: true, projectId: "chat" },
      ...machineList(state.prefs).map(({ name }) => ({ machine: name, label: name, ready: state.hubs[name]?.state === "connected", projectId: "chat" })),
    ],
    [state.prefs, state.hubs],
  );
  const at = picked === undefined ? undefined : choices.find((c) => c.machine === picked);
  const machine = at ? at.machine : chatMachine(state);
  const chosen = choices.find((c) => c.machine === machine) ?? choices[0];
  return { choices, machine, label: chosen.label, cant: chosen.ready ? null : `${chosen.label} can't be reached, so a chat can't start there now.` };
}

type ChatOn = ReturnType<typeof useChatOn>;

export function ChatOnPart({ on, busy, onPick }: { on: ChatOn; busy: boolean; onPick: (machine: string | null) => void }) {
  const items = useMachineItems(on.choices, on.machine, onPick);
  if (on.choices.length < 2) return null;
  return (
    <span className="task-run-pair">
      <span className="task-run-word">on</span>
      <Part name="Machine" words={on.label} items={items} changed={!!on.cant} disabled={busy} />
    </span>
  );
}

/** Under the box: where it runs, and what it can see there. */
export function ChatNote({ on }: { on: ChatOn }) {
  return <p className={`home-note${on.cant ? " is-bad" : ""}`}>{on.cant ?? `Runs on ${on.label === "This Mac" ? "this Mac" : on.label}, in no project: it knows what you write here and any files you attach.`}</p>;
}

/** The machine, when there's more than one to run on, and the checkout. */
export function RunOnParts({ runOn, fresh, freshPicked, onFresh }: { runOn: ReturnType<typeof useRunOn>; fresh: boolean; freshPicked: boolean; onFresh: (fresh: boolean) => void }) {
  const word = useMachineWord();
  const ready = runOn.choices.filter((c) => c.ready || c.machine === runOn.machine);
  return (
    <>
      {runOn.choices.length > 1 && (
        <Part
          name="Machine"
          words={runOn.chosen?.label ?? "This Mac"}
          changed={!!runOn.cantRun}
          items={ready.map((c) => ({ label: c.label, hint: word(c) ?? undefined, checked: c.machine === runOn.machine, run: () => runOn.pick(c.machine) }))}
        />
      )}
      <Part
        name="Checkout"
        words={fresh ? "new worktree" : "main checkout"}
        changed={freshPicked}
        items={[
          { label: "Main checkout", hint: "Your own copy of the project, as it is now", checked: !fresh, run: () => onFresh(false) },
          { label: "New worktree", hint: "A copy on a branch of its own, so it can't trip over other work", checked: fresh, run: () => onFresh(true) },
        ]}
      />
    </>
  );
}
