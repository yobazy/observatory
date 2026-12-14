// An open thread's name on the phone (S103), as a messaging app heads a
// chat: its project's icon on a disc of the project's colour, then the
// thread's name with ⌄. A tap opens the thread's actions (ThreadSheet.tsx),
// as ⋯ does.
import type { CSSProperties } from "react";
import { colorOf, hueOf } from "../nebula/projectIcons";
import { useAppState } from "../nebula/store";
import type { Agent, Project } from "../nebula/types";
import { ProjectIcon } from "../components/ProjectIcon";
import { openThreadSheet } from "./ThreadSheet";
import "./chat.css";

export function PhoneTitle({ agent, project }: { agent: Agent; project: Project | undefined }) {
  const { prefs } = useAppState();
  const hue = project ? (colorOf(project, prefs.projectColors) ?? hueOf(project.name)) : hueOf(agent.name);
  return (
    <button
      type="button"
      className="phone-title"
      style={{ "--rd-hue": hue } as CSSProperties}
      onClick={openThreadSheet}
      aria-haspopup="dialog"
      aria-label={`${agent.name}${project ? `, in ${project.name}` : ""}: actions`}
    >
      {project && (
        <span className="phone-title-icon" aria-hidden>
          <ProjectIcon project={project} size={18} />
        </span>
      )}
      <h2 className="pane-name">{agent.name}</h2>
      <svg className="phone-title-chev" width="12" height="12" viewBox="0 0 12 12" aria-hidden>
        <path d="m2.5 4.5 3.5 3.5 3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );
}
