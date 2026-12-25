// Settings › Leads: every project's lead, the top lead over all of them, and
// how tasks ask one. Moved out of Settings.tsx to keep it under the size ratchet.
import { useEffect, useRef, useState } from "react";
import { writeClipboard } from "../nebula/clipboard";
import { useCards } from "../nebula/cards";
import { pickFolder } from "../nebula/client";
import { leadState } from "../nebula/lead";
import { ASK_LINE_TEMPLATE, countsText, TOP_LEAD_NAME, TOP_NOTES, type LogCounts } from "../nebula/leadAsk";
import { openLeadChat } from "../nebula/leadCalls";
import { leadRunOf, leadRunWords, newLeadRun, sameRun, type LeadRun } from "../nebula/leadModel";
import { modelsNow } from "../nebula/models";
import { petOf } from "../nebula/leadChat";
import { levelOf } from "../nebula/leadLevel";
import { answerCounts, defaultTopFolder, levelFlash, openAnswersLog, removeTopLead, setLeadLevel, setTopLeadPet, setTopLeadRun, startTopLead } from "../nebula/leadRunner";
import { flash, useAppState } from "../nebula/store";
import { LeadAvatar } from "./LeadAvatar";
import { LevelPicker, PetPicker, RunPicker, useLeadSettings } from "./LeadCard";
import { LeadStateMark, openLeadSettings } from "./LeadDialog";
import { ContextMenu } from "./Menu";
import { isAssistant } from "../nebula/assistant";
import { isChats } from "../nebula/chats";
import { Group, More, Setting } from "./SettingsKit";

/** Every project's lead, one row each: its face, whether it runs, its
 *  level, and Edit… for the rest (LeadDialog). Projects without one are
 *  offered after, so a lead can be started from here too. */
function ProjectLeadsList() {
  const cards = useCards();
  const { projects, agents, machineOf } = useAppState();
  const all = Object.values(projects)
    .filter((p) => !isAssistant(p) && !isChats(p))
    .sort((a, b) => a.name.localeCompare(b.name));
  const rows = all.flatMap((p) => {
    const lead = cards[p.id]?.lead;
    return lead ? [{ id: p.id, name: p.name, lead }] : [];
  });
  const without = all.filter((p) => !cards[p.id]?.lead);
  const [adding, setAdding] = useState<{ x: number; y: number } | null>(null);
  const addBtn = useRef<HTMLButtonElement>(null);
  return (
    <Setting id="project-leads" stack search={`personality instructions pet looks like ${rows.map((r) => r.name).join(" ")}`}>
      <div className="setting-text">
        <span className="setting-hint">
          One thread per project that hears of its tasks and answers their questions.{" "}
          <More>
            The app refuses anything above a lead's level,
            and keeps it to its own project's folder, threads and worktrees.
          </More>
        </span>
      </div>
      {rows.length > 0 && (
        <ul className="lead-rows" aria-label="Project leads">
          {rows.map((r) => {
            const state = leadState(r.lead, agents);
            return (
              <li key={r.id} className="lead-row">
                <LeadAvatar pet={petOf(r.lead, r.name)} size={28} />
                <span className="lead-row-name">
                  <span>{machineOf[r.id] ? `${r.name} on ${machineOf[r.id]}` : r.name}</span>
                  <LeadStateMark state={state} small />
                </span>
                <LevelPicker
                  id={`set-lead-level-${r.id}`}
                  compact
                  level={levelOf(r.lead)}
                  onPick={(level) => {
                    setLeadLevel(r.id, r.lead, level);
                    flash(levelFlash(r.name, level));
                  }}
                />
                <button className="btn btn-sm" onClick={() => openLeadSettings(r.id)} aria-label={`Edit ${r.name}'s lead`}>
                  Edit…
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {without.length > 0 && (
        <div className="setting-inline">
          <button
            ref={addBtn}
            className="btn btn-sm"
            aria-haspopup="menu"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setAdding({ x: r.left, y: r.bottom + 4 });
            }}
          >
            {rows.length ? "Add a lead…" : "Start a project's first lead…"}
          </button>
          {adding && (
            <ContextMenu
              {...adding}
              label="Projects without a lead"
              // From the button, so focus comes back to it when the dialog closes.
              items={without.map((p) => ({ label: p.name, run: () => (addBtn.current?.focus(), openLeadSettings(p.id)) }))}
              onClose={() => setAdding(null)}
            />
          )}
        </div>
      )}
    </Setting>
  );
}

/** The top lead over every project, today's answers from the leads, and
 *  the ask line for a CLAUDE.md (leadAsk.ts). */
export function LeadsSettings() {
  const { prefs, agents, worktrees, machineOf } = useAppState();
  const top = prefs.topLead;
  const state = leadState(top, agents);
  const [folder, setFolder] = useState(top?.path ?? "");
  const [notes, setNotes] = useState(top?.notes || TOP_NOTES);
  const [busy, setBusy] = useState(false);
  const [counts, setCounts] = useState<LogCounts | null>(null);
  const [copied, setCopied] = useState(false);
  const [removing, setRemoving] = useState(false);
  const agent = top ? agents[top.agentId] : undefined;
  const machine = machineOf[worktrees[agent?.worktree_id ?? ""]?.project_id ?? ""] ?? null;
  const settings = useLeadSettings(machine);
  const saved = top ? leadRunOf(top, agent?.kind) : newLeadRun(settings);
  const [picked, setPicked] = useState<LeadRun | null>(null);
  const run = picked ?? saved;
  const runName = (r: LeadRun) => leadRunWords(r, modelsNow(r.kind, machine));
  // Picked on a running top lead, but not restarted on yet.
  const runPending = state === "running" && !sameRun(run, saved);
  useEffect(() => setPicked(null), [top?.agentId, top?.kind, top?.model, top?.effort]);
  const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

  useEffect(() => {
    if (!folder) void defaultTopFolder().then((f) => setFolder((now) => now || f)).catch(() => {});
    let live = true;
    const load = () => void answerCounts().then((c) => live && setCounts(c)).catch(() => live && setCounts(null));
    load();
    const timer = setInterval(load, 30_000);
    return () => {
      live = false;
      clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const start = () => {
    if (!folder.trim()) return flash("Pick the folder the top lead runs in.");
    setBusy(true);
    startTopLead({ path: folder.trim(), ...run, notes: notes.trim() || TOP_NOTES })
      .then(() => flash("Started the top lead"))
      .catch((e) => flash(`Couldn't start the top lead: ${errText(e)}`, 6000))
      .finally(() => setBusy(false));
  };
  const pickRun = (next: LeadRun) => {
    setPicked(next);
    // A running one switches on Restart; a stopped one just remembers it.
    if (!top || state === "running" || sameRun(next, saved)) return;
    setTopLeadRun(top, next)
      .then(() => flash(`The top lead will run on ${runName(next)}`))
      .catch((e) => flash(`Couldn't switch the top lead's model: ${errText(e)}`));
  };

  return (
    <>
      <Group title="Project leads">
        <ProjectLeadsList />
      </Group>
      <Group title="Top lead">
        <Setting id="top-lead" stack>
          <div className="setting-text">
            <span className="setting-label">
              Over every project{" "}
              {state !== "none" && (
                <LeadStateMark state={state} small />
              )}
            </span>
            <span className="setting-hint">
              {state === "stopped" ? (
                "Its thread was archived or deleted, so tasks only ask their project's lead. Restart starts a fresh one from its notes."
              ) : (
                <>
                  One thread over every project, that tasks ask about the others.{" "}
                  <More>
                    It&apos;s named {TOP_LEAD_NAME}. It answers facts and past decisions with a source from its notes, the projects&apos; CLAUDE.md and
                    README, memory and your vault, passes a question about one project to that project&apos;s lead, and sends anything else back to
                    you. It never acts on a question. Off until you start it; it costs nothing till then.
                  </More>
                </>
              )}
            </span>
          </div>
          <div className="top-lead-fields">
            <label className="card-cap">
              Folder
              <input
                className="setting-input"
                value={folder}
                onChange={(e) => setFolder(e.target.value)}
                disabled={state === "running"}
                spellCheck={false}
                aria-label="The folder the top lead runs in"
              />
            </label>
            {state !== "running" && (
              <button
                className="btn btn-sm"
                onClick={() => void pickFolder(folder || undefined, "Choose where the top lead runs").then((d) => d && setFolder(d))}
              >
                Choose…
              </button>
            )}
            <label className="card-cap">
              Notes
              <input
                className="setting-input"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                disabled={state === "running"}
                spellCheck={false}
                aria-label="The top lead's notes file"
              />
            </label>
            <RunPicker cap="Model" run={run} settings={settings} machine={machine} label="What the top lead runs on" onPick={pickRun} />
            {top && (
              <PetPicker
                cap="Looks like"
                pet={petOf(top, null)}
                label="What the top lead looks like"
                onPick={(pet) => void setTopLeadPet(top, pet).then(() => flash(`The top lead is a ${pet.kind} now`))}
              />
            )}
          </div>
          {runPending && (
            <span className="dialog-note lead-pending">
              Restart to switch it to {runName(run)}. Until then it stays on {runName(saved)}.
            </span>
          )}
          <div className="setting-inline">
            {state === "running" && agent && (
              <button
                className="link-btn"
                onClick={() => openLeadChat(agent.id)}
              >
                Open its chat
              </button>
            )}
            <button
              className={runPending ? "btn btn-primary" : "btn"}
              disabled={busy}
              onClick={start}
              title={state === "running" ? "Archive its thread and start a fresh one from its notes" : undefined}
            >
              {busy ? "Starting…" : state === "none" ? "Start the top lead" : runPending ? `Restart on ${runName(run)}` : "Restart"}
            </button>
            {state !== "none" &&
              (removing ? (
                <span className="lead-confirm">
                  Remove the top lead?
                  <button
                    className="btn btn-sm btn-danger"
                    onClick={() => {
                      setRemoving(false);
                      void removeTopLead().then(
                        (how) => flash(how === "archived" ? "The top lead is off, and its thread is archived" : "The top lead is off"),
                        (e) => flash(`Couldn't archive the top lead's thread, so it's still on: ${errText(e)}`),
                      );
                    }}
                  >
                    Remove
                  </button>
                  <button className="btn btn-sm" autoFocus onClick={() => setRemoving(false)}>
                    Keep it
                  </button>
                </span>
              ) : (
                <button className="link-btn hint lead-remove" onClick={() => setRemoving(true)}>
                  Remove…
                </button>
              ))}
          </div>
        </Setting>
      </Group>
      <Group title="How tasks ask a lead">
        <Setting id="lead-answers">
          <div className="setting-text">
            <span className="setting-label">Answers</span>
            <span className="setting-hint">
              {counts ? `${countsText(counts)}.` : "Couldn't read the answers log."}{" "}
              <More>
                Every lead writes one line per answer to <code>answers.log</code> beside its notes.
              </More>
            </span>
          </div>
          <button
            className="btn"
            onClick={() => void openAnswersLog().catch((e) => flash(`Couldn't open the log: ${errText(e)}`))}
          >
            Open the log
          </button>
        </Setting>
        <Setting id="ask-line" stack>
          <div className="setting-text">
            <span className="setting-label">Ask a lead first</span>
            <span className="setting-hint">
              Dispatch&apos;s tasks and Start task get this line when a lead is running.{" "}
              <More>
                For threads you start yourself, put it in a project&apos;s <code>CLAUDE.md</code>, with the project&apos;s name.
              </More>
            </span>
          </div>
          <pre className="handoff-text">{ASK_LINE_TEMPLATE}</pre>
          <div>
            <button
              className="btn btn-sm"
              onClick={() =>
                void writeClipboard(ASK_LINE_TEMPLATE)
                  .then(() => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1800);
                  })
                  .catch(() => flash("Couldn't copy it; select the text instead."))
              }
            >
              {copied ? "Copied" : "Copy the ask line"}
            </button>
          </div>
        </Setting>
      </Group>
    </>
  );
}
