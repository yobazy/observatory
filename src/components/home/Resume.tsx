// Resume: one piece of work to pick up. The last thing of a project's you
// looked at, the next step its thread wrote down, and a button that says
// where it goes. Questions that come in wait under Decide.
import { useEffect, useMemo, useState } from "react";
import { transcriptOf } from "../../nebula/decisions";
import { openThread } from "../../nebula/miniBoardBridge";
import { baseName, describe, previewUrl, type PreviewFile } from "../../nebula/preview";
import { relativeTime } from "../../nebula/status";
import { useAppState } from "../../nebula/store";
import { counts } from "../../nebula/home/counts";
import { openArtifact } from "../../nebula/home/openArtifact";
import { openLabel, resumable, reviewed, type ResumeProject } from "../../nebula/home/resume";
import { nextStep, type NextStep } from "../../nebula/home/words";
import { Part } from "../launch/RunLine";
import { useKept } from "../useKept";

export function Resume({ onNew }: { onNew: () => void }) {
  const state = useAppState();
  const seen = reviewed.use();
  const all = useMemo(() => resumable(state, seen), [state.agents, state.worktrees, state.projects, state.prefs, state.machineOf, seen]);
  // Kept while the app runs: coming back is to the project you picked.
  const [picked, setPicked] = useKept<string | null>("home.resume", null);
  const at = all.find((p) => p.id === picked) ?? all[0];
  if (!at)
    return (
      <article className="hub-card">
        <h2 className="hub-q">{state.loaded ? "Nothing to pick up yet" : "Reading your threads…"}</h2>
        {state.loaded && (
          <>
            <p className="hub-say">Once a thread has worked on something, the last thing you looked at waits here.</p>
            <div className="hub-actions">
              <button className="btn btn-primary" onClick={onNew}>
                New task
              </button>
            </div>
          </>
        )}
      </article>
    );
  return (
    <div className="hub-resume">
      {all.length > 1 && (
        <p className="hub-choose">
          Project <Part name="Project" words={at.name} items={all.map((p) => ({ label: p.name, hint: relativeTime(p.at), checked: p.id === at.id, run: () => setPicked(p.id) }))} />
        </p>
      )}
      <ResumeCard key={`${at.agent.id}|${at.artifact?.path ?? ""}`} p={at} />
    </div>
  );
}

function ResumeCard({ p }: { p: ResumeProject }) {
  const { agent, artifact } = p;
  // Undefined while it's looked for; null when it can't be shown.
  const [file, setFile] = useState<PreviewFile | null | undefined>(undefined);
  const [step, setStep] = useState<NextStep | null | undefined>(undefined);
  const link = useAppState().hubs[useAppState().machineOf[agent.id] ?? ""]?.state;
  useEffect(() => {
    let live = true;
    if (!artifact) setFile(null);
    else void describe(artifact.path, agent.id).then((f) => live && setFile(f), () => live && setFile(null));
    return () => {
      live = false;
    };
  }, [artifact?.path, agent.id, link]);
  useEffect(() => {
    let live = true;
    const prompts = [...agent.recent_prompts].sort((a, b) => a.submitted_at - b.submitted_at).map((x) => x.text);
    void transcriptOf(agent).then((t) => live && setStep(nextStep(t?.entries ?? [], prompts)));
    return () => {
      live = false;
    };
  }, [agent.id, agent.status_changed_at]);
  const thread = () => {
    counts.note("home.resume_open", { kind: "thread" });
    openThread(agent.id);
  };
  return (
    <article className="hub-card" aria-label={`Resume ${p.name}`}>
      <p className="hub-where">
        {p.name} / {agent.name}
      </p>
      <h2 className="hub-q">{artifact ? `You were looking at ${baseName(artifact.path)}` : "Pick up where you left off"}</h2>
      {file?.kind === "image" && (
        <span className="hub-resume-pic">
          <img src={previewUrl(file.path, file.modified, false, file.machine)} alt={`${baseName(file.path)}, as it is now`} onError={() => setFile(null)} />
        </span>
      )}
      {step !== undefined && (
        <p className="hub-goal">
          {step ? (
            <>
              <b>{step.label}</b> {step.text}
            </>
          ) : (
            "The thread hasn't written down a next step."
          )}
        </p>
      )}
      {artifact && file === null && (
        <p className="hub-note" role="status">
          {baseName(artifact.path)} can&apos;t be opened any more: it was moved or deleted, or its machine is away. The thread it came from is still here.
        </p>
      )}
      <div className="hub-actions">
        {artifact && file !== null ? (
          <>
            <button
              className="btn btn-primary"
              disabled={!file}
              onClick={() => {
                counts.note("home.resume_open", { kind: "preview" });
                void openArtifact(artifact.path, agent.id);
              }}
            >
              {openLabel(artifact.path)}
            </button>
            <button className="btn" onClick={thread}>
              View thread
            </button>
          </>
        ) : (
          <button className="btn btn-primary" onClick={thread}>
            View thread
          </button>
        )}
      </div>
    </article>
  );
}
