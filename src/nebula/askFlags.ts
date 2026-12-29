// What stands out in a command an agent asks to run, in a few words for its
// card (AskDetail.tsx): it deletes files, it sends something somewhere. Read
// off the command itself and never off what the agent or a model says of it.
// It can miss one, so no flag doesn't mean nothing to see.

export interface Flag {
  says: string;
  /** Can't be taken back, or takes over the machine: its command shows whole. */
  danger: boolean;
}

const FLAGS: [RegExp, string, boolean][] = [
  [/\brm\s+(?:-\S+\s+)*-\w*[rf]|\bgit\s+clean\b|\bshutil\.rmtree\b|\bfind\b[^\n]*\s-delete\b/i, "Deletes files", true],
  [/\bgit\s+push\b[^\n]*(?:\s-\w*f\b|\s--force)/i, "Force-pushes", true],
  [/\bgit\s+(?:reset\s+--hard|checkout\s+(?:--|\.)|restore\b)/i, "Throws away changes", true],
  [/\bgit\s+branch\s+-\w*D|\bgit\s+push\b[^\n]*\s--delete\b/, "Deletes a branch", true],
  [/\b(?:drop|truncate)\s+(?:table|database|schema)\b|\bdelete\s+from\b/i, "Deletes data", true],
  [/\bsudo\b/, "Runs as administrator", true],
  [/\b(?:mkfs|shred)\b|\bdd\s+if=/i, "Wipes a disk", true],
  [/\bch(?:mod|own)\s+-\w*R/, "Changes who can open files", true],
  [/\b(?:curl|wget)\b[^\n]*\|\s*(?:sudo\s+)?(?:ba|z)?sh\b/i, "Runs code from the web", true],
  [/\bkill(?:all)?\s+-9|\bpkill\b|\bkillall\b/i, "Stops programs", true],
  [/\bgit\s+push\b/i, "Pushes to git", false],
  [/\bgh\s+pr\s+merge\b/i, "Merges a pull request", false],
  [/\b(?:npm|pnpm|yarn|cargo)\s+publish\b|\bgh\s+release\s+create\b/i, "Publishes a release", false],
  [/\bgh\s+(?:pr|issue)\s+(?:create|comment|review)\b/i, "Posts on GitHub", false],
  [/\bsmtplib\b|\bsendmail\b/i, "Sends email", false],
];

/** `curl` with something to send, or a method that changes things. */
const CURL = /\bcurl\b[^\n|;&]*/g;
const SENDS = /\s(?:-d|-F|-T|--data\S*|--form\S*|--json|--upload-file)(?=[\s=])|\s(?:-X|--request)[\s=]*(?:POST|PUT|PATCH|DELETE)\b/i;
const HOST = /https?:\/\/(?:[^\s/@"']*@)?([^\s/"':?#]+)/i;

export function flagsOf(command: string): Flag[] {
  // A command split over rows with a backslash is one line.
  const text = command.replace(/\\\n\s*/g, " ");
  const out = FLAGS.filter(([test]) => test.test(text)).map(([, says, danger]) => ({ says, danger }));
  const plainPush = out.findIndex((f) => f.says === "Pushes to git");
  if (plainPush >= 0 && out.some((f) => f.says === "Force-pushes")) out.splice(plainPush, 1);
  const sent = new Set<string>();
  for (const [call] of text.matchAll(CURL)) if (SENDS.test(call)) sent.add(HOST.exec(call)?.[1] ?? "a website");
  for (const host of sent) out.push({ says: `Sends to ${host}`, danger: false });
  return out;
}
