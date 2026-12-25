import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { byName } from "../nebula/byName";
import { PRIORITIES, PRIORITY_LABEL, type Idea, type Priority } from "../nebula/ideaList";
import { addIdea } from "../nebula/ideas";
import { sparks, type Spark } from "../nebula/ideaSparks";
import { useKept } from "./useKept";

type ProjectLite = { id: string; name: string; repo_path: string };

/** The big box at the top of Ideas for writing one down, with a few
 *  questions under it to start from: pick one and it sits over the box,
 *  and what you write goes under its project. Return saves; ⇧Return is a
 *  new line. What's half written waits while you look at something else. */
export function IdeaComposer({
  ideas,
  projects,
  focus,
  hueFor,
  onAdded,
}: {
  ideas: Idea[];
  projects: ProjectLite[];
  /** The project in view: a repo path, null for Unsorted, undefined for all. */
  focus: string | null | undefined;
  hueFor: (repo: string | null) => number | null;
  onAdded: (idea: Idea) => void;
}) {
  const [text, setText] = useKept("ideas.text", "");
  const [project, setProject] = useKept<string>("ideas.project", focus ?? "");
  const [priority, setPriority] = useKept<Priority | "">("ideas.priority", "");
  const [deadline, setDeadline] = useKept("ideas.deadline", "");
  const [spark, setSpark] = useKept<Spark | null>("ideas.spark", null);
  const [round, setRound] = useState(0);
  // With ideas on the page the questions wait behind one line.
  const [asking, setAsking] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const offered = useMemo(() => sparks(ideas, projects, round, 3, focus), [ideas, projects, round, focus]);
  const hue = hueFor(project || null);

  // With nothing written, a new idea is for the project in view, or Unsorted
  // with every one: what was picked before was for the words that went.
  useLayoutEffect(() => {
    if (!text.trim()) setProject(spark?.project ?? focus ?? "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus]);

  useLayoutEffect(() => {
    if (text.trim()) return;
    setPriority("");
    setDeadline("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const add = async () => {
    if (!text.trim()) return;
    const made = await addIdea(text, project || null, { kind: "ideas" }, { priority: priority || null, deadline: deadline || null, ...(spark ? { question: spark.prompt } : {}) });
    if (!made) return;
    onAdded(made);
    setText("");
    setDeadline("");
    setPriority("");
    setProject(focus ?? "");
    if (spark) {
      setSpark(null);
      setRound((r) => r + 1);
    }
    box.current?.focus();
  };
  const pick = (s: Spark) => {
    setSpark(s);
    setProject(s.project ?? "");
    box.current?.focus();
  };

  return (
    <div className="ideas-compose-wrap">
      <form
        className={`ideas-compose${hue === null ? "" : " has-color"}`}
        style={hue === null ? undefined : ({ "--pc": hue } as React.CSSProperties)}
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        {spark && (
          <p className="ideas-compose-prompt">
            <span>{spark.prompt}</span>
            <button type="button" className="icon-btn" onClick={() => setSpark(null)} aria-label="Put the question away" title="Put the question away">
              ×
            </button>
          </p>
        )}
        <textarea
          ref={box}
          value={text}
          data-composer
          rows={Math.min(6, Math.max(2, text.split("\n").length))}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void add();
            }
            if (e.key === "Escape" && spark) {
              e.stopPropagation();
              setSpark(null);
            }
          }}
          placeholder={spark ? "Your answer…" : "What's the idea?"}
          aria-label="New idea"
          title="Something to do later. Return saves it; ⇧Return starts a new line."
          spellCheck={false}
        />
        <div className="ideas-compose-foot">
          <label className="ideas-compose-project" title="The project it's for, or Unsorted">
            <span className="ideas-dot" aria-hidden />
            <select value={project} onChange={(e) => setProject(e.target.value)} aria-label="Project">
              <option value="">Unsorted</option>
              {byName(projects).map((p) => (
                <option key={p.id} value={p.repo_path}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <div className="ideas-prio-pick" role="radiogroup" aria-label="Priority">
            {PRIORITIES.map((p) => (
              <button
                key={p}
                type="button"
                role="radio"
                aria-checked={priority === p}
                className={`is-${p}${priority === p ? " is-on" : ""}`}
                onClick={() => setPriority(priority === p ? "" : p)}
                title={`${PRIORITY_LABEL[p]} priority${priority === p ? " (click again for none)" : ""}`}
              >
                {PRIORITY_LABEL[p]}
              </button>
            ))}
          </div>
          <input type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} aria-label="Deadline" title="When it should be done by (optional)" />
          <span className="ideas-compose-hint">↵ saves</span>
          <button className="btn btn-sm btn-primary" type="submit" disabled={!text.trim()}>
            Add idea
          </button>
        </div>
      </form>
      {offered.length > 0 && ideas.length > 0 && !asking && !spark && (
        <div className="ideas-sparks">
          <button type="button" className="link-btn ideas-sparks-open" onClick={() => setAsking(true)} title="Questions about your projects and ideas, to answer in the box above">
            Stuck? Start from a question
          </button>
        </div>
      )}
      {offered.length > 0 && (!ideas.length || asking || spark) && (
        <div className="ideas-sparks" aria-label="Questions to start from">
          <span className="ideas-sparks-label">Stuck? Start from one</span>
          {offered.map((s) => (
            <button
              key={s.prompt}
              type="button"
              className={`idea-spark${spark?.prompt === s.prompt ? " is-on" : ""}${hueFor(s.project) === null ? "" : " has-color"}`}
              style={hueFor(s.project) === null ? undefined : ({ "--pc": hueFor(s.project) } as React.CSSProperties)}
              onClick={() => pick(s)}
              title="Write your answer to it in the box above"
            >
              {s.prompt}
            </button>
          ))}
          <button type="button" className="link-btn ideas-sparks-more" onClick={() => setRound((r) => r + 1)} title="Other questions">
            Others
          </button>
        </div>
      )}
    </div>
  );
}
