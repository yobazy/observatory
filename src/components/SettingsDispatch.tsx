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
import { useMachines } from "../web/machineWatch";
import { whoseBudgets } from "../nebula/budgetWords";
import { BudgetField } from "./BudgetField";
import { Group, More, Setting, Switch, TextSetting, Where } from "./SettingsKit";

/** router.rs's DEFAULT_COMMAND: no saved session, no tools. */
const ROUTER_DEFAULT = 'claude -p --no-session-persistence --tools ""';

/** What tagging runs when it's turned on: a cheap model is plenty. */
const TAGGER_DEFAULT = "claude -p --model haiku --no-session-persistence";

/** The agent CLI Dispatch routes a list with (router.rs), the one that tags
 *  threads (tagging.ts), and how many sessions it runs at once (batch.ts). */
export function DispatchSettings() {
  const { prefs, hubs } = useAppState();
  return (
    <>
      <Group title="Dispatch">
        <Setting id="router" stack>
          <div className="setting-text">
            <label className="setting-label" htmlFor="set-router">
              Router
            </label>
            <span className="setting-hint">
              The command that turns a pasted list into a plan.{" "}
              <More>
                An agent CLI, run with the prompt on its input. Codex needs{" "}
                <code>--skip-git-repo-check</code>.
              </More>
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
              The most threads working at once on each machine.{" "}
              <More>
                However they were started. Automatic goes by its
                cores and memory, 4 to 12. A task also waits while its machine is low on memory or disk, and says so. A
                Shared project's own limit applies as well.
              </More>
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
        <Setting id="budgets" stack>
          <div className="setting-text">
            <span className="setting-label">Budgets</span>
            <span className="setting-hint">
              What all agents may cost before queued tasks wait. {whoseBudgets(useMachines()?.here ?? "This Mac", Object.keys(hubs))}{" "}
              <More>Running threads carry on. Counted in the dollars the usage view shows. While a machine can&apos;t be reached, Usage says what isn&apos;t counted.</More>
            </span>
          </div>
          <div className="budget-pair">
            <BudgetField kind="dailyBudget" label="Daily" />
            <BudgetField kind="weeklyBudget" label="Last 7 days" />
          </div>
        </Setting>
        <Setting id="task-budget">
          <div className="setting-text">
            <label className="setting-label" htmlFor="set-task-budget">
              Task budget
            </label>
            <span className="setting-hint">
              What one thread may spend since your last message to it.{" "}
              <More>
                Counted in the dollars the usage view shows; a Dispatch task counts from its start. At 85% the queue flags it stuck and a banner says so, then again at 100%. A Dispatch
                task can set its own on the board. Nothing is stopped on its own.
              </More>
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
      <Group title="Helpers" note="each asks a model">
        <Setting id="triage-on">
          <div className="setting-text">
            <label className="setting-label" htmlFor="set-triage-on">
              Triage queue
            </label>
            <span className="setting-hint">
              A cheap model says in a line what each changed thread needs from you.{" "}
              <More>
                Ranked at the top of the Dispatch board and walked by ⌘J. Each read is a model call, a
                batch of up to 10 threads at a time; the first one reads every thread that isn't stale. Off, only threads
                waiting on you show.
              </More>
            </span>
          </div>
          <Switch
            id="set-triage-on"
            on={prefs.triageOn === true}
            onChange={(on) => void savePrefs({ ...prefs, triageOn: on || undefined })}
          />
        </Setting>
        {prefs.triageOn && (
          <>
            <Setting id="triage-command" sub stack>
              <div className="setting-text">
                <label className="setting-label" htmlFor="set-triage">
                  Triage command
                </label>
                <span className="setting-hint">
                  The command that reads the threads. Empty uses Haiku with no tools.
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
          </>
        )}
        <Setting id="tagger">
          <div className="setting-text">
            <label className="setting-label" htmlFor="set-tagger">
              Thread tagging
            </label>
            <span className="setting-hint">
              Tags untagged threads from their project's tags, every 10 minutes.{" "}
              <More>
                The command below gets the prompt on its input. A cheap model is plenty. Tags you set by hand are never changed. The
                Matrix's Suggest scores runs through it too, or Claude Haiku when it's empty.
              </More>
            </span>
          </div>
          <Switch
            id="set-tagger"
            on={!!prefs.tagCommand?.trim()}
            onChange={(on) => void savePrefs({ ...prefs, tagCommand: on ? (prefs.tagCommandKept ?? TAGGER_DEFAULT) : undefined, tagCommandKept: on ? undefined : prefs.tagCommand })}
          />
          {prefs.tagCommand?.trim() && (
            <TextSetting
              id="set-tagger-command"
              wide
              label="Tagging command"
              value={prefs.tagCommand}
              suggestions={[TAGGER_DEFAULT, "codex exec --skip-git-repo-check"]}
              onCommit={(v) => void savePrefs({ ...prefs, tagCommand: v || undefined })}
            />
          )}
        </Setting>
        <Setting id="suggest-on">
          <div className="setting-text">
            <label className="setting-label" htmlFor="set-suggest-on">
              Next-prompt suggestions
            </label>
            <span className="setting-hint">
              What you might send next, in the reply box: Tab takes it. From the thread&apos;s own agent.{" "}
              <More>
                Each is a small model call, only after a reply that finished while you watched, or that you haven&apos;t seen yet. The same model says
                in a line what a long command does, when a thread asks to run one that doesn&apos;t say. Claude Code uses Haiku. Codex uses
                its newest Luna. OpenCode uses its small_model, or another light model, from the provider the thread is on. It runs where the
                thread does, and no other agent is asked instead: Cursor, Pi, Muse and Grok threads get none.
              </More>
            </span>
          </div>
          <Switch
            id="set-suggest-on"
            on={prefs.suggestNext !== false}
            onChange={(on) => void savePrefs({ ...prefs, suggestNext: on ? undefined : false })}
          />
        </Setting>
        {prefs.suggestNext !== false && (
          <>
            <Setting id="suggest-command" sub stack>
              <div className="setting-text">
                <label className="setting-label" htmlFor="set-suggest">
                  Suggestions command
                </label>
                <span className="setting-hint">
                  One command for every thread, whichever agent it&apos;s on. Empty asks the thread&apos;s own agent.
                </span>
              </div>
              <TextSetting
                id="set-suggest"
                value={prefs.suggestCommand ?? ""}
                placeholder="The thread's own agent"
                suggestions={['claude -p --model haiku --no-session-persistence --tools ""', "codex exec --ephemeral --skip-git-repo-check --sandbox read-only"]}
                onCommit={(v) => void savePrefs({ ...prefs, suggestCommand: v || undefined })}
              />
            </Setting>
          </>
        )}
      </Group>
      <Group title="Finished work">
        <Setting id="review-on">
          <div className="setting-text">
            <label className="setting-label" htmlFor="set-review-on">
              Check before done
            </label>
            <span className="setting-hint">
              When a turn ends with changes, its checks run, then a read-only reviewer.{" "}
              <More>
                A pass shows it as done and checked; a fail
                goes back to the thread once. Each review is a model call. Only turns that end while the app is open are checked.
                Careful threads are always checked and Quick ones never; set the default under Projects.
              </More>
            </span>
          </div>
          <Switch
            id="set-review-on"
            on={prefs.reviewOn === true}
            onChange={(on) => void savePrefs({ ...prefs, reviewOn: on || undefined })}
          />
        </Setting>
        <Setting id="review-command" stack>
          <div className="setting-text">
            <label className="setting-label" htmlFor="set-review">
              Review command
            </label>
            <span className="setting-hint">
              The command that reviews. It runs in the checkout.{" "}
              <More>
                Keep it read-only by its own flags;
                the app also throws away any verdict from a reviewer that changed files. Empty uses Claude in plan mode.
              </More>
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
        <Setting id="triage-stale">
          <div className="setting-text">
            <label className="setting-label" htmlFor="set-triage-stale">
              Stale after
            </label>
            <span className="setting-hint">
              Unchanged this long, a thread is stale: last in the queue. <More>Stages marks it too.</More>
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
        <Setting id="park-on">
          <div className="setting-text">
            <label className="setting-label" htmlFor="set-park-on">
              Park idle threads in Ideas
            </label>
            <span className="setting-hint">
              A finished thread left alone becomes an idea with a brief, and its session is archived.{" "}
              <More>
                Never one that's running, waiting on
                you, dragged into place, or in a Dispatch batch still going. Resume in Ideas brings a thread back as it
                was; Undo in the sidebar brings back a whole park. The first time, you confirm the list. No model call.
              </More>
            </span>
          </div>
          <Switch
            id="set-park-on"
            on={prefs.parkOn === true}
            onChange={(on) => void savePrefs({ ...prefs, parkOn: on || undefined })}
          />
        </Setting>
        {prefs.parkOn && (
          <>
            <Setting id="park-days" sub>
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
          </>
        )}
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
            Jobs to list{" "}
            <Where />
          </label>
          <span className="setting-hint">
            Label prefixes of launchd jobs to show, commas between.{" "}
            <More>
              Empty lists every
              job not from Apple, Google, Adobe or Valve. Names come from{" "}
              <code>~/.config/observatory/automations.json</code>, as{" "}
              <code>{'{"jobs": [{"label": "…", "name": "…"}]}'}</code>.
            </More>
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
