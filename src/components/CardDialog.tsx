import { useEffect, useRef, useState } from "react";
import { readCardSources } from "../nebula/client";
import {
  cardFor,
  useCards,
  clearHome,
  draftCard,
  draftChecks,
  homeCard,
  isFolderKey,
  saveCard,
  splitList,
  withConcurrency,
  withPolicy,
  type CardSources,
  type ProjectCard,
} from "../nebula/cards";
import { flash, getState, useAppState } from "../nebula/store";
import { leadState } from "../nebula/lead";
import { Switch } from "./SettingsKit";
import { LeadStateMark, onLeadDialogLeave, openLeadSettings } from "./LeadDialog";
import { PermissionLog } from "./PermissionLog";
import { Scrim } from "./Scrim";

/** Which card to edit: a project's (keyed by its id), or a plain folder's
 *  Home card (`folder:<path>`). `makeHome` opens it flagged as Home. */
export interface CardTarget {
  cardKey: string;
  name: string;
  folder: string;
  makeHome?: boolean;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** What a card's draft was read from, for the note under the description. */
const draftedFrom = (s: CardSources) =>
  s.files.some((f) => !f.path.startsWith(".claude/"))
    ? `Drafted from ${s.files
        .filter((f) => !f.path.startsWith(".claude/"))
        .map((f) => f.path)
        .join(", ")}.`
    : "No CLAUDE.md, AGENTS.md or README to draft from.";

/** A project's card: what lives there and how tasks run, for Dispatch to
 *  route against. Opened with a saved card, or a draft from the folder. */
export function CardDialog({ target, onClose }: { target: CardTarget; onClose: () => void }) {
  const { cardKey, folder } = target;
  const folderHome = isFolderKey(cardKey);
  const saved = useRef(cardFor(cardKey)).current;
  const [card, setCard] = useState<ProjectCard | null>(() =>
    saved && target.makeHome ? { ...saved, isHome: true } : saved,
  );
  const [skills, setSkills] = useState(saved?.skills.join(", ") ?? "");
  const [kinds, setKinds] = useState(saved?.taskKinds.join(", ") ?? "");
  // As typed, so the field can be cleared on the way to a new number.
  const [cap, setCap] = useState(String(saved?.concurrency ?? 1));
  const [budget, setBudget] = useState(saved?.dailyBudget ? String(saved.dailyBudget) : "");
  // One command per line. A card saved before checks existed gets its draft
  // once the folder is read.
  const [checks, setChecks] = useState(saved?.checks?.join("\n") ?? "");
  const [sources, setSources] = useState<CardSources | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const first = useRef<HTMLTextAreaElement>(null);

  const redraft = (draft: ProjectCard) => {
    setCard((c) => ({ ...(c ?? draft), description: draft.description, skills: draft.skills, skillNotes: draft.skillNotes }));
    setSkills(draft.skills.join(", "));
    setChecks((draft.checks ?? []).join("\n"));
  };

  // Read the folder every time: a saved card needs to know whether
  // worktrees are possible, and Redraft needs the files.
  useEffect(() => {
    let live = true;
    readCardSources(folder)
      .then((s) => {
        if (!live) return;
        setSources(s);
        if (saved && !saved.checks) setChecks(draftChecks(s.files).join("\n"));
        if (!saved) {
          const draft = draftCard(s);
          setChecks((draft.checks ?? []).join("\n"));
          setCard(target.makeHome ? { ...withPolicy(draft, s.isGitRepo ? draft.policy : "shared"), isHome: true } : draft);
          setSkills(draft.skills.join(", "));
        }
      })
      .catch((e) => {
        if (!live) return;
        setReadError(errText(e));
        if (!saved) setCard({ ...draftCard({ files: [], isGitRepo: !folderHome }), isHome: !!target.makeHome || folderHome });
      });
    return () => {
      live = false;
    };
  }, [folder, saved, target.makeHome, folderHome]);

  // Focus the description once, when the card first shows.
  const ready = card !== null;
  useEffect(() => {
    if (ready) first.current?.focus();
  }, [ready]);

  // The lead's dialog, opened over this card, went to a chat or a thread:
  // the card goes too, saying so when it had edits.
  const edited = useRef(false);
  useEffect(
    () =>
      onLeadDialogLeave(() => {
        if (edited.current) flash(`Closed ${target.name}'s card without saving your changes`);
        onClose();
      }),
    [onClose, target.name],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // A folder with no git can't have worktrees, so it runs everything Shared.
  const canIsolate = !folderHome && sources?.isGitRepo !== false;
  const home = homeCard();
  const takingHome = card?.isHome && home && home.key !== cardKey;
  const homeName = home && (isFolderKey(home.key) ? home.card.homeFolder : getState().projects[home.key]?.name);

  function save() {
    if (!card) return;
    const names = splitList(skills);
    const next: ProjectCard = {
      ...withConcurrency(canIsolate ? card : withPolicy(card, "shared"), Number(cap)),
      skills: names,
      skillNotes: Object.fromEntries(Object.entries(card.skillNotes).filter(([k]) => names.includes(k))),
      taskKinds: splitList(kinds),
      homeFolder: card.isHome ? folder : null,
      dailyBudget: Number(budget) > 0 ? Number(budget) : undefined,
      // Started or stopped from the lead's dialog meanwhile: as saved, not as opened.
      lead: cardFor(cardKey)?.lead,
      checks: checks
        .split("\n")
        .map((c) => c.trim())
        .filter(Boolean),
    };
    saveCard(cardKey, next);
    flash(next.isHome ? `${target.name} is Home` : `Saved ${target.name}'s card`);
    onClose();
  }

  return (
    <Scrim onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        className="dialog card-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="card-title"
        // Typed in, or a switch or choice flipped.
        onChange={() => (edited.current = true)}
        onClick={(e) => {
          if ((e.target as HTMLElement).closest("[role=switch], [role=radio], .link-btn:not(.card-lead-line .link-btn)")) edited.current = true;
        }}
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <h2 id="card-title">{folderHome ? "Home" : `${target.name} card`}</h2>
        <p className="dialog-note card-folder" title={folder}>
          {folder}
        </p>
        {!folderHome && getState().projects[cardKey] && <CardLeadLine projectId={cardKey} />}

        {!card ? (
          <p className="dialog-body">Reading the project…</p>
        ) : (
          <>
            <section className="card-sec" aria-labelledby="card-sec-about">
              <h3 id="card-sec-about">{folderHome ? "This folder" : "What lives here"}</h3>
              <p className="dialog-note card-sec-why">Dispatch reads this to pick which project a task belongs to.</p>
              <div className="field field-top">
                <label htmlFor="card-desc">Description</label>
                <div className="card-stack">
                  <textarea
                    ref={first}
                    id="card-desc"
                    className="task-box card-desc"
                    rows={3}
                    value={card.description}
                    onChange={(e) => setCard({ ...card, description: e.target.value })}
                    placeholder="What lives here, so the router knows which tasks belong."
                  />
                  <span className="dialog-note">
                    {readError ? `Couldn't read the folder: ${readError}` : sources ? draftedFrom(sources) : ""}{" "}
                    {sources && saved && (
                      <button type="button" className="link-btn" onClick={() => redraft(draftCard(sources))}>
                        Redraft from files
                      </button>
                    )}
                  </span>
                </div>
              </div>

              <div className="field">
                <label htmlFor="card-skills">Skills</label>
                <input id="card-skills" value={skills} onChange={(e) => setSkills(e.target.value)} placeholder="apply, tracker" spellCheck={false} />
              </div>

              <div className="field">
                <label htmlFor="card-kinds">Task kinds</label>
                <input id="card-kinds" value={kinds} onChange={(e) => setKinds(e.target.value)} placeholder="job applications, outreach" />
              </div>
            </section>

            <section className="card-sec" aria-labelledby="card-sec-run">
              <h3 id="card-sec-run">How tasks run</h3>
              <div className="field field-top">
                <span className="field-label" id="card-policy">
                  Where
                </span>
                <div className="card-stack">
                  <div className="card-row">
                    <div className="segmented" role="radiogroup" aria-labelledby="card-policy">
                      {(["isolated", "shared"] as const).map((p) => (
                        <button
                          type="button"
                          key={p}
                          role="radio"
                          aria-checked={card.policy === p}
                          className={card.policy === p ? "is-on" : ""}
                          disabled={p === "isolated" && !canIsolate}
                          onClick={() => setCard(withPolicy(card, p))}
                        >
                          {p === "isolated" ? "Own worktree" : "Main checkout"}
                        </button>
                      ))}
                    </div>
                    {card.policy === "shared" && (
                      <label className="card-cap">
                        at most
                        <input
                          type="number"
                          min={1}
                          max={16}
                          value={cap}
                          onChange={(e) => setCap(e.target.value)}
                          onBlur={() => setCap(String(withConcurrency(card, Number(cap)).concurrency))}
                          aria-label="Tasks at once"
                        />
                        at once
                      </label>
                    )}
                  </div>
                  <span className="dialog-note">
                    {card.policy === "isolated"
                      ? "Each task gets its own worktree, so tasks never step on each other."
                      : canIsolate
                        ? "Tasks run side by side in the main checkout. Pick this when the project keeps its own locks."
                        : "This folder isn't a git repo, so tasks run in it side by side."}
                  </span>
                </div>
              </div>

              {canIsolate && (
                <div className="field field-top field-switch">
                  <label htmlFor="card-push">Push</label>
                  <div className="card-stack">
                    <div className="card-row">
                      <Switch id="card-push" on={card.pushAfterTurn} onChange={(on) => setCard({ ...card, pushAfterTurn: on })} />
                      <span className="dialog-note card-flat">Push the branch after every turn</span>
                    </div>
                    {card.pushAfterTurn && (
                      <span className="dialog-note">Fast-forward only, never forced. Only commits go, and never the main branch.</span>
                    )}
                  </div>
                </div>
              )}

              {canIsolate && (
                <div className="field field-top">
                  <label htmlFor="card-setup">Worktree scripts</label>
                  <div className="card-stack">
                    <input
                      id="card-setup"
                      className="setting-input"
                      value={card.setupCommand ?? ""}
                      placeholder="Setup, run in each new worktree: npm install"
                      spellCheck={false}
                      onChange={(e) => setCard({ ...card, setupCommand: e.target.value || undefined })}
                    />
                    <input
                      className="setting-input"
                      aria-label="Archive script"
                      value={card.archiveCommand ?? ""}
                      placeholder="Archive, run before one is removed"
                      spellCheck={false}
                      onChange={(e) => setCard({ ...card, archiveCommand: e.target.value || undefined })}
                    />
                    <div className="card-row">
                      <Switch id="card-orca-yaml" on={card.useOrcaYaml === true} onChange={(on) => setCard({ ...card, useOrcaYaml: on || undefined })} />
                      <label htmlFor="card-orca-yaml" className="dialog-note card-flat">
                        Else use orca.yaml's scripts from the main checkout
                      </label>
                    </div>
                    <span className="dialog-note">
                      Each runs in the worktree with OBSERVATORY_ROOT_PATH, OBSERVATORY_WORKTREE_PATH and
                      OBSERVATORY_WORKSPACE_NAME set, for up to 2 minutes. Setup's output goes to .observatory/setup.log in
                      the worktree, where its thread can read it; a failure is shown but doesn't stop the thread.
                    </span>
                  </div>
                </div>
              )}

              <div className="field field-top">
                <span className="field-label" id="card-perms">
                  Permissions
                </span>
                <div className="card-stack">
                  <div className="card-row">
                    <div className="segmented" role="radiogroup" aria-labelledby="card-perms">
                      {(["ask", "review", "free"] as const).map((p) => {
                        const on = (card.permissions ?? "ask") === p;
                        return (
                          <button
                            type="button"
                            key={p}
                            role="radio"
                            aria-checked={on}
                            className={on ? "is-on" : ""}
                            onClick={() => setCard({ ...card, permissions: p === "ask" ? undefined : p })}
                          >
                            {p === "ask" ? "Ask me" : p === "review" ? "Reviewer approves" : "Run free"}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <span className="dialog-note">
                    {card.permissions === "free"
                      ? "Claude threads here run commands and edit the checkout without asking. Still off limits: ~/Library, your keys and sign-ins, deleting outside the checkout, force-pushing main. Anything else outside the project asks as usual."
                      : card.permissions === "review"
                        ? "When a Claude thread here would ask you, Claude Opus 5.5 decides first: it allows reading, edits in the project, builds and tests, and notes written to Claude's memory, your Obsidian vault, Observatory's settings or the scratchpad. It passes you anything destructive, elsewhere outside the project, touching secrets or changing things online. When it's unsure, slow or fails, you're asked as usual. Each call costs about a cent and takes a few seconds."
                        : "Claude asks before commands and edits, as set in your Claude settings."}
                  </span>
                  {card.permissions === "review" && saved?.permissions === "review" && <PermissionLog root={folder} />}
                </div>
              </div>

              {!folderHome && (
                <div className="field field-top field-switch">
                  <label htmlFor="card-scope">Scope</label>
                  <div className="card-stack">
                    <div className="card-row">
                      <Switch id="card-scope" on={card.scopeOff !== true} onChange={(on) => setCard({ ...card, scopeOff: on ? undefined : true })} />
                      <span className="dialog-note card-flat">Keep threads to this project</span>
                    </div>
                    <span className="dialog-note">
                      {card.scopeOff !== true
                        ? "Threads work freely in their own worktree, and ask before they edit elsewhere in the project or read, edit or start threads outside it."
                        : "Threads here may reach other projects and folders. Who started each thread is still recorded."}
                    </span>
                  </div>
                </div>
              )}

              {!folderHome && (
                <div className="field field-top field-switch">
                  <label htmlFor="card-review">Checks</label>
                  <div className="card-stack">
                    <div className="card-row">
                      <Switch id="card-review" on={card.reviewOff !== true} onChange={(on) => setCard({ ...card, reviewOff: on ? undefined : true })} />
                      <span className="dialog-note card-flat">Check finished work before it shows as done</span>
                    </div>
                    {card.reviewOff !== true && (
                      <>
                        <textarea
                          id="card-checks"
                          className="task-box card-checks"
                          rows={2}
                          value={checks}
                          onChange={(e) => setChecks(e.target.value)}
                          placeholder="npm test"
                          spellCheck={false}
                          aria-label="Check commands, one per line"
                        />
                        <span className="dialog-note">
                          These run in the checkout, one per line, then a read-only reviewer reads the result.
                        </span>
                      </>
                    )}
                  </div>
                </div>
              )}

              {!folderHome && (
                <div className="field field-top">
                  <label htmlFor="card-budget">Daily budget</label>
                  <div className="card-stack">
                    <span className="budget-input">
                      $
                      <input
                        id="card-budget"
                        type="number"
                        min={0}
                        step={5}
                        inputMode="decimal"
                        value={budget}
                        onChange={(e) => setBudget(e.target.value)}
                        placeholder="none"
                        aria-label="Daily budget in dollars"
                      />
                    </span>
                    <span className="dialog-note">Past this today, its Dispatch tasks wait. Running ones carry on.</span>
                  </div>
                </div>
              )}
            </section>

            <section className="card-sec" aria-labelledby="card-sec-home">
              <h3 id="card-sec-home">Home</h3>
              <div className="field field-top field-switch">
                <label htmlFor="card-home">{folderHome ? "Home" : "Use as Home"}</label>
                <div className="card-stack">
                  {folderHome ? (
                    <span className="dialog-note">Errands and scheduling run in this folder.</span>
                  ) : (
                    <div className="card-row">
                      <Switch id="card-home" on={card.isHome} onChange={(on) => setCard({ ...card, isHome: on })} />
                      <span className="dialog-note card-flat">Errands and scheduling run here</span>
                    </div>
                  )}
                  {takingHome && <span className="dialog-note">Home moves here from {homeName ?? "another project"}.</span>}
                </div>
              </div>
              {card.isHome && (
                <div className="field field-top">
                  <label htmlFor="card-sched">Scheduling</label>
                  <div className="card-stack">
                    <textarea
                      id="card-sched"
                      className="task-box card-sched"
                      rows={3}
                      value={card.schedulingInstruction}
                      onChange={(e) => setCard({ ...card, schedulingInstruction: e.target.value })}
                      placeholder="Check my calendar, ask me for a time, then book it."
                    />
                    <span className="dialog-note">
                      How Home books time for tasks that are yours. Empty: they wait on the board as checkboxes.
                    </span>
                  </div>
                </div>
              )}
            </section>
          </>
        )}

        <footer className="dialog-foot">
          {folderHome && cardFor(cardKey) ? (
            <button
              type="button"
              className="link-btn hint"
              onClick={() => {
                clearHome();
                flash("No Home set");
                onClose();
              }}
            >
              Stop using as Home
            </button>
          ) : (
            <span className="hint" />
          )}
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={!card}>
            Save
          </button>
        </footer>
      </form>
    </Scrim>
  );
}

/** Where the lead went: it has its own dialog now, so the card only says
 *  whether there is one and opens it. */
function CardLeadLine({ projectId }: { projectId: string }) {
  const lead = useCards()[projectId]?.lead;
  const { agents } = useAppState();
  return (
    <p className="dialog-note card-lead-line">
      Lead <LeadStateMark state={leadState(lead, agents)} small />
      <button type="button" className="link-btn" onClick={() => openLeadSettings(projectId)}>
        {lead ? "Lead settings…" : "Set one up…"}
      </button>
    </p>
  );
}
