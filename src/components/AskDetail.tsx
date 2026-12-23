import { aboutOf } from "../nebula/tallPrompt";

/** What a permission prompt is about: a line saying what it is, over the
 *  command or the edit itself, so a Yes is never said blind. */
export function AskDetail({ detail }: { detail: string[] }) {
  const { about, body } = aboutOf(detail);
  return (
    <>
      {about && <p className="qa-about">{about}</p>}
      {body.length > 0 && <pre className="rd-ask-detail">{body.join("\n")}</pre>}
    </>
  );
}
