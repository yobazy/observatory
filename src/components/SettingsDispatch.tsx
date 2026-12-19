// Settings' Dispatch & automations section: the agent CLIs that run headless
// for the app (routing, triage, tagging, review, suggestions), how many
// sessions work at once, and which launchd jobs the Automations view lists.
// Kept out of Settings.tsx so that file doesn't grow.
import { useAppState } from "../nebula/store";
import { savePrefs } from "../nebula/theme";
import { DEFAULT_STALE_DAYS, DEFAULT_TRIAGE_COMMAND } from "../nebula/triage";
import { DEFAULT_TASK_BUDGET } from "../nebula/stuck";
import { CODEX_REVIEW_COMMAND, DEFAULT_REVIEW_COMMAND } from "../nebula/review";
import { DEFAULT_PARK_DAYS } from "../nebula/park";
import { setLimit } from "../nebula/machineLoad";
import { defaultPrefixes, parsePrefixes } from "../nebula/automations";
import { Group, InfoToggle, Setting, Switch, TextSetting } from "./SettingsKit";

/** router.rs's DEFAULT_COMMAND: no saved session, no tools. */
const ROUTER_DEFAULT = 'claude -p --no-session-persistence --tools ""';

/** The agent CLI Dispatch routes a list with (router.rs), the one that tags
 *  threads (tagging.ts), and how many sessions it runs at once (batch.ts). */
export function DispatchSettings() {
  const { prefs } = useAppState();
  return (
    <>
      <Group title="Dispatch">
        <Setting id="router">
          <div className="setting-text">
            <label className="setting-label" htmlFor="set-router">
              Router
            </label>
            <InfoToggle />
            <span className="setting-hint">
              The agent CLI that turns a pasted list into a plan, run headless with the prompt on stdin. Codex needs{" "}
              <code>--skip-git-repo-check</code>.
            </span>
          </div>
          <TextSetting
            id="set-router"
            value={prefs.routerCommand ?? ""}
            placeholder={ROUTER_DEFAULT}
            suggestions={[
              ROUTER_DEFAULT,
              'claude -p --model haiku --no-session-persistence --tools ""',
              "codex exec --skip-git-repo-check",
            ]}
            onCommit={(v) => void savePrefs({ ...prefs, routerCommand: v || undefined })}
          />
        </Setting>
        <Setting id="dispatch-cap">
          <div className="setting-text">
            <label className="setting-label" htmlFor="set-dispatch-cap">
              Sessions at once
            </label>
            <span className="setting-hint">
              The most that work at the same time on each machine, however they were started. Automatic goes by its
              cores and memory, 4 to 12. A task also waits while its machine is low on memory or disk, and says so. A
              Shared project's own limit applies as well.
            </span>
          </div>
          <select
            id="set-dispatch-cap"
            className="setting-input"
            value={String(setLimit(prefs.dispatchCap) ?? "")}
            onChange={(e) => void savePrefs({ ...prefs, dispatchCap: Number(e.target.value) || undefined })}
          >
            <option value="">Automatic</option>
            {[1, 2, 3, 4, 5, 6, 8, 10, 12].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </Setting>
        <Setting id="task-budget">
          <div className="setting-text">
            <label className="setting-label" htmlFor="set-task-budget">
              Task budget
            </label>
            <span className="setting-hint">
              What one thread may spend since your last message to it (a Dispatch task: since it started), in the dollars
              the usage view shows. At 85% the queue flags it stuck and a banner says so, then again at 100%. A Dispatch
              task can set its own on the board. Nothing is stopped on its own.
            </span>
          </div>
          <span className="budget-input">
            $
            <input
              id="set-task-budget"
              key={prefs.taskBudget ?? "default"}
              className="setting-input"
              type="number"
              min={1}
              step={1}
              inputMode="decimal"
              defaultValue={prefs.taskBudget ?? DEFAULT_TASK_BUDGET}
              onBlur={(e) => {
                const v = Number(e.target.value);
                const next = v > 0 && v !== DEFAULT_TASK_BUDGET ? v : undefined;
                if (next !== prefs.taskBudget) void savePrefs({ ...prefs, taskBudget: next });
                else e.target.value = String(prefs.taskBudget ?? DEFAULT_TASK_BUDGET);
              }}
              onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
            />
          </span>
        </Setting>
      </Group>
      <Group title="Triage queue">
        <Setting id="triage-on">
          <div className="setting-text">
            <label className="setting-label" htmlFor="set-triage-on">
              Triage queue
            </label>
            <InfoToggle />
            <span className="setting-hint">
              A cheap model reads the end of each open thread that changed since its last read and says in one line what
              it needs from you, ranked at the top of the Dispatch board and walked by ⌘J. Each read is a model call, a
              batch of up to 10 threads at a time; the first one reads every thread that isn't stale. Off, only threads
              waiting on you show.
            </span>
          </div>
          <Switch
            id="set-triage-on"
            on={prefs.triageOn === true}
            onChange={(on) => void savePrefs({ ...prefs, triageOn: on || undefined })}
          />
        </Setting>
        <Setting id="triage-command">
          <div className="setting-text">
            <label className="setting-label" htmlFor="set-triage">
              Triage command
            </label>
            <span className="setting-hint">
              The agent CLI that triages, run headless with the prompt on stdin. Empty uses Haiku with no tools.
            </span>
          </div>
          <TextSetting
            id="set-triage"
            value={prefs.triageCommand ?? ""}
            placeholder={DEFAULT_TRIAGE_COMMAND}
            suggestions={[DEFAULT_TRIAGE_COMMAND, "codex exec --skip-git-repo-check"]}
            onCommit={(v) => void savePrefs({ ...prefs, triageCommand: v || undefined })}
          />
        </Setting>
        <Setting id="triage-stale">
          <div className="setting-text">
            <label className="setting-label" htmlFor="set-triage-stale">
              Stale after
            </label>
            <span className="setting-hint">
              A thread unchanged this long is labelled stale without a model call, and folded away at the end of the queue.
            </span>
          </div>
          <select
            id="set-triage-stale"
            className="setting-input"
            value={String(prefs.triageStaleDays ?? DEFAULT_STALE_DAYS)}
            onChange={(e) => {
              const days = Number(e.target.value);
              void savePrefs({ ...prefs, triageStaleDays: days === DEFAULT_STALE_DAYS ? undefined : days });
            }}
          >
            {[1, 2, 3, 5, 7, 14, 30].map((n) => (
              <option key={n} value={n}>
                {n} {n === 1 ? "day" : "days"}
                {n === DEFAULT_STALE_DAYS ? " (default)" : ""}
              </option>
            ))}
          </select>
        </Setting>
      </Group>
      <Group title="Thread tagging">
        <Setting id="tagger">
          <div className="setting-text">
            <label className="setting-label" htmlFor="set-tagger">
              Thread tagging
            </label>
            <InfoToggle />
            <span className="setting-hint">
              The agent CLI that tags untagged threads from their project's tags, every 10 minutes, run headless with
              the prompt on stdin. A cheap model is plenty. Empty is off; tags you set by hand are never changed. The
              Matrix's Suggest scores runs through it too, or Claude Haiku when it's empty.
            </span>
          </div>
          <TextSetting
            id="set-tagger"
            value={prefs.tagCommand ?? ""}
            placeholder="Off"
            suggestions={["claude -p --model haiku --no-session-persistence", "codex exec --skip-git-repo-check"]}
            onCommit={(v) => void savePrefs({ ...prefs, tagCommand: v || undefined })}
          />
        </Setting>
      </Group>
      <Group title="Check before done">
        <Setting id="review-on">
          <div className="setting-text">
            <label className="setting-label" htmlFor="set-review-on">
              Check before done
            </label>
            <span className="setting-hint">
              When a thread's turn ends with changes in its checkout, the app runs the project's checks there (its page under
              Projects) and a read-only reviewer checks the work against the task. A pass shows it as done and checked; a fail
              goes back to the thread once. Each review is a model call. Only turns that end while the app is open are checked.
              Careful threads are always checked and Quick ones never; set the default under Projects.
            </span>
          </div>
          <Switch
            id="set-review-on"
            on={prefs.reviewOn === true}
            onChange={(on) => void savePrefs({ ...prefs, reviewOn: on || undefined })}
          />
        </Setting>
        <Setting id="review-command">
          <div className="setting-text">
            <label className="setting-label" htmlFor="set-review">
              Review command
            </label>
            <span className="setting-hint">
              The reviewer CLI, run headless in the checkout with the prompt on stdin. Keep it read-only by its own flags;
              the app also throws away any verdict from a reviewer that changed files. Empty uses Claude in plan mode.
            </span>
          </div>
          <TextSetting
            id="set-review"
            value={prefs.reviewCommand ?? ""}
            placeholder={DEFAULT_REVIEW_COMMAND}
            suggestions={[DEFAULT_REVIEW_COMMAND, CODEX_REVIEW_COMMAND]}
            onCommit={(v) => void savePrefs({ ...prefs, reviewCommand: v || undefined })}
          />
        </Setting>
      </Group>
      <Group title="Idle threads">
        <Setting id="park-on">
          <div className="setting-text">
            <label className="setting-label" htmlFor="set-park-on">
              Park idle threads in Ideas
            </label>
            <span className="setting-hint">
              A thread that finished and sat unchanged past the time below becomes an idea in its project, with a brief
              of what was asked and where it got to, and its session is archived. Never one that's running, waiting on
              you, dragged into place, or in a Dispatch batch still going. Resume in Ideas brings a thread back as it
              was; Undo in the sidebar brings back a whole park. The first time, you confirm the list. No model call.
            </span>
          </div>
          <Switch
            id="set-park-on"
            on={prefs.parkOn === true}
            onChange={(on) => void savePrefs({ ...prefs, parkOn: on || undefined })}
          />
        </Setting>
        <Setting id="park-days">
          <div className="setting-text">
            <label className="setting-label" htmlFor="set-park-days">
              Park after
            </label>
            <span className="setting-hint">How long a thread sits unchanged before it's parked. Separate from Stale after.</span>
          </div>
          <select
            id="set-park-days"
            className="setting-input"
            value={String(prefs.parkDays ?? DEFAULT_PARK_DAYS)}
            onChange={(e) => {
              const days = Number(e.target.value);
              void savePrefs({ ...prefs, parkDays: days === DEFAULT_PARK_DAYS ? undefined : days });
            }}
          >
            {[1, 2, 3, 5, 7, 14, 30].map((n) => (
              <option key={n} value={n}>
                {n} {n === 1 ? "day" : "days"}
                {n === DEFAULT_PARK_DAYS ? " (default)" : ""}
              </option>
            ))}
          </select>
        </Setting>
      </Group>
      <Group title="Next-prompt suggestions">
        <Setting id="suggest-on">
          <div className="setting-text">
            <label className="setting-label" htmlFor="set-suggest-on">
              Next-prompt suggestions
            </label>
            <span className="setting-hint">
              A few things you might send next, under a reply that finished while you watched or that you haven't seen
              yet. Each one is a model call.
            </span>
          </div>
          <Switch
            id="set-suggest-on"
            on={prefs.suggestNext === true}
            onChange={(on) => void savePrefs({ ...prefs, suggestNext: on || undefined })}
          />
        </Setting>
        <Setting id="suggest-command">
          <div className="setting-text">
            <label className="setting-label" htmlFor="set-suggest">
              Suggestions command
            </label>
            <span className="setting-hint">
              The agent CLI the suggestions come from, run headless with the prompt on stdin. Empty uses Haiku.
            </span>
          </div>
          <TextSetting
            id="set-suggest"
            value={prefs.suggestCommand ?? ""}
            placeholder="claude -p --model haiku --no-session-persistence"
            suggestions={["claude -p --model haiku --no-session-persistence", "codex exec --skip-git-repo-check"]}
            onCommit={(v) => void savePrefs({ ...prefs, suggestCommand: v || undefined })}
          />
        </Setting>
      </Group>
    </>
  );
}

/** Which launchd agents the Automations view lists, by label prefix. */
export function AutomationsSettings() {
  const { prefs, automations } = useAppState();
  const defaults = defaultPrefixes(automations?.jobs.map((j) => j.label) ?? []);
  return (
    <Group title="Automations">
      <Setting id="automation-labels">
        <div className="setting-text">
          <label className="setting-label" htmlFor="set-automation-labels">
            Jobs to list
          </label>
          <span className="setting-hint">
            Label prefixes of the launchd agents the Automations view shows, separated by commas. Empty lists every
            agent not from Apple, Google, Adobe or Valve. Names come from{" "}
            <code>~/.config/observatory/automations.json</code>, as{" "}
            <code>{'{"jobs": [{"label": "…", "name": "…"}]}'}</code>.
          </span>
        </div>
        <TextSetting
          id="set-automation-labels"
          value={(prefs.automationLabels ?? []).join(", ")}
          placeholder={defaults.join(", ") || "com.example."}
          onCommit={(v) => {
            const list = parsePrefixes(v);
            void savePrefs({ ...prefs, automationLabels: list.length ? list : undefined });
          }}
        />
      </Setting>
    </Group>
  );
}
