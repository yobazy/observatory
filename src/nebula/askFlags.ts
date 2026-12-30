// What stands out in a command an agent asks to run, in a few words for its
// card (AskDetail.tsx): it deletes files, it sends something somewhere. Read
// off the command itself and never off what the agent or a model says of it.
// It can miss one, so no flag doesn't mean nothing to see; but what one says
// must be so, since the command may be folded away under it.
import { FED, heredocs, ROW_END, shellCalls, whole, type Call } from "./shellCalls.ts";

export interface Flag {
  says: string;
  /** Can't be taken back, or takes over the machine: its command shows whole. */
  danger: boolean;
}

/** In the order they show. */
const DANGER = ["Deletes files", "Force-pushes", "Throws away changes", "Deletes a branch", "Deletes data", "Runs as administrator", "Wipes a disk", "Changes who can open files", "Runs code from the web", "Stops programs"];
const NOTED = ["Pushes to git", "Merges a pull request", "Publishes a release", "Posts on GitHub", "Sends email"];

/** Words before a program that aren't it. */
const LEAD = new Set(["then", "do", "else", "elif", "if", "while", "until", "!", "{", "time", "nohup", "command", "exec", "builtin", "env", "sudo", "doas", "xargs", "timeout", "nice"]);
/** Their flags that take the next word. */
const LEAD_TAKES: Record<string, RegExp> = { sudo: /^-[ugphCDRrT]$/, doas: /^-[uC]$/, env: /^-[uCS]$/, xargs: /^-[nIPLdEsa]$/, timeout: /^-[ks]$/, nice: /^-n$/ };
const SHELL = /^(?:ba|z|da|k)?sh$/;

/** The program a call runs and its arguments, past `sudo`, `A=b` and the like. */
function programOf(words: string[]): { name: string; args: string[]; first: number; admin: boolean } {
  let admin = false;
  let i = 0;
  while (i < words.length) {
    const w = whole(words[i]);
    if (/^[A-Za-z_]\w*=/.test(w)) i++;
    // Only looks a program up.
    else if (w === "command" && /^-[pvV]*[vV]/.test(words[i + 1] ?? "")) break;
    else if (LEAD.has(w)) {
      if (w === "sudo" || w === "doas") admin = true;
      for (i++; i < words.length && words[i].startsWith("-"); i++) if (LEAD_TAKES[w]?.test(words[i])) i++;
      // How long, before what.
      if (w === "timeout") i++;
    } else break;
  }
  return { name: whole(words[i] ?? "").replace(/^.*\//, ""), args: words.slice(i + 1), first: i + 1, admin };
}

/** Whether a short flag is among them, alone or bundled: -f, -uf. */
const short = (args: string[], letter: string) => args.some((a) => new RegExp(`^-[A-Za-z]*${letter}`).test(a));

function gitSays(args: string[]): string[] {
  let i = 0;
  while (args[i]?.startsWith("-")) i += /^(?:-C|-c|--git-dir|--work-tree|--namespace)$/.test(args[i]) ? 2 : 1;
  const [sub, ...rest] = args.slice(i);
  const has = (...flags: string[]) => rest.some((a) => flags.includes(a));
  switch (sub) {
    case "push": {
      if (has("--dry-run") || short(rest, "n")) return [];
      const force = short(rest, "f") || has("--mirror") || rest.some((a) => /^--force/.test(a) || a.startsWith("+"));
      const gone = has("--delete", "--prune") || short(rest, "d") || rest.some((a) => /^:./.test(a));
      return [...(force ? ["Force-pushes"] : []), ...(gone ? ["Deletes a branch"] : []), ...(force || gone ? [] : ["Pushes to git"])];
    }
    case "clean":
      return short(rest, "n") || has("--dry-run") ? [] : ["Deletes files"];
    case "rm":
      return has("--cached") ? [] : ["Deletes files"];
    case "reset":
      return has("--hard") ? ["Throws away changes"] : [];
    case "checkout":
      return has("--", ".", "--force") || short(rest, "f") ? ["Throws away changes"] : [];
    case "switch":
      return has("--force", "--discard-changes") || short(rest, "f") ? ["Throws away changes"] : [];
    case "restore":
      return (has("--staged") || short(rest, "S")) && !has("--worktree") && !short(rest, "W") ? [] : ["Throws away changes"];
    case "stash":
      return ["drop", "clear"].includes(rest[0]) ? ["Throws away changes"] : [];
    case "branch":
      return short(rest, "[dD]") || has("--delete") ? ["Deletes a branch"] : [];
    default:
      return [];
  }
}

interface Fetcher {
  /** Short flags with a value, and long ones with and without. */
  takes: string;
  long: RegExp;
  bare: RegExp;
  /** Flags that send something. */
  sends: RegExp;
  method: RegExp;
  /** Flags that can send it somewhere else than its address says. */
  elsewhere: RegExp;
}
const FETCHERS: Record<string, Fetcher> = {
  curl: {
    takes: "AbcCDdEeFHKmoPQrtTuUwXxYyz",
    long: /^--(?:data(?:-\w+)*|json|form(?:-string)?|upload-file|request|header|proxy-header|user|user-agent|referer|cookie|cookie-jar|output|output-dir|proxy|url|url-query|max-time|connect-timeout|retry|retry-delay|retry-max-time|write-out|cacert|cert|key|config|resolve|connect-to|range|limit-rate|dump-header|oauth2-bearer|max-redirs)$/,
    bare: /^--(?:silent|show-error|fail|fail-with-body|location|location-trusted|insecure|include|head|get|verbose|compressed|globoff|remote-name|create-dirs|http1\.1|http2|ipv4|ipv6|no-buffer|no-progress-meter|progress-bar|retry-all-errors|retry-connrefused|post30[123])$/,
    sends: /^(?:-[dFT]|--(?:data(?:-\w+)*|json|form(?:-string)?|upload-file))$/,
    method: /^(?:-X|--request)$/,
    elsewhere: /^(?:-K|--config|--resolve|--connect-to)$/,
  },
  wget: {
    takes: "OPoaeitTwQUlARDIXB",
    long: /^--(?:post-file|post-data|body-file|body-data|method|header|user-agent|referer|output-document|output-file|directory-prefix|timeout|tries|user|password)$/,
    bare: /^--(?:quiet|no-verbose|verbose|no-check-certificate|continue|recursive|content-on-error|server-response)$/,
    sends: /^--(?:post-file|post-data|body-file|body-data)$/,
    method: /^--method$/,
    elsewhere: /^(?:-[iBe]|--(?:input-file|base|execute))$/,
  },
};
const CHANGES = /^(?:POST|PUT|PATCH|DELETE)$/i;

/** The site an address names, or null when that isn't certain: a variable in
 *  it, or a row's end where the rest may have wrapped. */
const hostOf = (address: string): string | null => /^(?:https?:\/\/)?(?:[^\s/@?#\0]*@)?([a-z\d](?:[a-z\d.-]*[a-z\d])?)(?::\d+)?(?:[/?#]|$)/i.exec(address)?.[1] ?? null;

/** Where a curl or wget sends something; null for one that only fetches. */
function sentTo(f: Fetcher, args: string[]): (string | null)[] | null {
  const to: string[] = [];
  let sends = false;
  let sure = true;
  const take = (flag: string, value: string) => {
    if (f.sends.test(flag) || (f.method.test(flag) && CHANGES.test(whole(value)))) sends = true;
    if (f.elsewhere.test(flag)) sure = false;
    if (flag === "--url") to.push(value);
  };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith("--")) {
      const [, flag, , value] = /^(--[^=\0]*)(=([^]*))?/.exec(a)!;
      if (value !== undefined) take(flag, value);
      else if (f.long.test(flag)) take(flag, args[++i] ?? "");
      // One not known here may take the next word, which then isn't where it goes.
      else if (!f.bare.test(flag)) sure = false;
    } else if (/^-./.test(a)) {
      for (let k = 1; k < a.length && a[k] !== ROW_END; k++) {
        if (!f.takes.includes(a[k])) continue;
        const rest = a.slice(k + 1);
        take(`-${a[k]}`, rest && rest !== ROW_END ? rest : (args[++i] ?? ""));
        break;
      }
    } else to.push(a);
  }
  if (!sends) return null;
  return sure && to.length ? to.map(hostOf) : [null];
}

/** What a script in another language does, in the words it's written with. */
const CODE: [RegExp, string][] = [
  [/\bshutil\.rmtree\b|\bos\.(?:remove|unlink|rmdir|removedirs)\b|\.unlink\(|\b(?:fs|fsp|promises)\.(?:rm|unlink|rmdir)(?:Sync)?\(|\b(?:unlink|rm|rmdir)Sync\(/, "Deletes files"],
  [/\b(?:drop|truncate)\s+(?:table|database|schema)\b|\bdelete\s+from\b/i, "Deletes data"],
  [/\bsmtplib\b/, "Sends email"],
];
const codeSays = (text: string) => CODE.filter(([test]) => test.test(text)).map(([, says]) => says);
/** The same where a script's own line is read as a command: its top is off the
 *  screen, so nothing says what it's for. */
const codeStarts = (text: string) => CODE.filter(([test]) => test.exec(text)?.index === 0).map(([, says]) => says);
/** Programs whose arguments can be SQL. */
const SQL = /^(?:psql|mysql|mariadb|sqlite3|sqlcmd|duckdb|clickhouse-client)$/;
const LANGUAGE = /^(?:python[\d.]*|node|perl|ruby)$/;
/** Programs that run another one, named somewhere in their words. */
const RUNS_IN = /^(?:docker|podman|kubectl|npx|uv|uvx|poetry|pipenv|bundle)$/;

/** What an interpreter is given to run: a word of its arguments, one that is
 *  the script itself (`-c`) or a file's name, or what it reads. Null when it's
 *  neither, or that isn't certain. */
function programIn(name: string, args: string[]): { at: number; text: boolean } | null {
  if (name === "eval") return args.length ? { at: 0, text: true } : null;
  if (name === "source" || name === ".") return args.length ? { at: 0, text: false } : null;
  const shell = SHELL.test(name);
  if (!shell && !LANGUAGE.test(name)) return null;
  const text = shell ? /^-[a-z]*c$/ : /^python/.test(name) ? /^-[A-Za-z]*c$/ : name === "node" ? /^(?:-[a-z]*[ep]|--eval|--print)$/ : /^-[A-Za-z]*[eE]$/;
  // `-m json.tool`: a module, which is no script of the command's.
  const none = /^python/.test(name) ? /^-[A-Za-z]*m|^-[Vh]$|^--/ : shell ? /^--(?:version|help)$/ : name === "node" ? /^(?:-[vhc]|--)/ : /^-(?:v|h|[A-Za-z]*[eE])|^--/;
  const takes = shell ? /^[-+][a-z]*[oO]$|^--(?:rc|init-)file$/ : /^python/.test(name) ? /^-[WX]$/ : /^-[rI]$/;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "-" || a === "/dev/stdin" || (shell && /^-[a-z]*s$/.test(a))) return { at: FED, text: true };
    if (a === "--") return args[i + 1] === undefined ? { at: FED, text: true } : { at: i + 1, text: false };
    if (text.test(a)) return args[i + 1] === undefined ? null : { at: i + 1, text: true };
    if (none.test(a)) return null;
    if (takes.test(a)) i++;
    else if (!/^[-+]./.test(a)) return { at: i, text: false };
  }
  return { at: FED, text: true };
}

const isFetch = (c: Call) => programOf(c.words).name in FETCHERS;

/** What a heredoc is to the call it's given to: a script of its own, a
 *  language's or SQL's, or null where it's only text. `held`: it comes inside a
 *  word, `bash -c "$(cat <<EOF`. */
function takesAs(call: Call, held = false): "shell" | "code" | null {
  const { name, args: raw } = programOf(call.words);
  const args = raw.map(whole);
  if (SQL.test(name)) return "code";
  if (name === "ssh") {
    const [far] = shellCalls(remote(args));
    return far ? takesAs(far) : "shell";
  }
  if (RUNS_IN.test(name)) {
    const words = runIn(name, args);
    return words ? takesAs({ words, piped: false, inner: [] }, held) : null;
  }
  const program = programIn(name, args);
  if (!program?.text || (program.at === FED) === held) return null;
  return LANGUAGE.test(name) ? "code" : "shell";
}

/** The same for the line a heredoc is on: whichever call has it, and what that
 *  one writes into. What else is on the line has nothing to do with it. */
function heldAs(calls: Call[]): "shell" | "code" | null {
  for (let i = 0; i < calls.length; i++) {
    const held = calls[i].inner.some((n) => n.calls.some((c) => c.doc));
    if (!calls[i].doc && !held) continue;
    let as = takesAs(calls[i], held);
    for (let n = i + 1; !as && calls[n]?.piped; n++) as = takesAs(calls[n]);
    return as;
  }
  return null;
}

/** What ssh runs on the other machine. */
function remote(args: string[]): string {
  let i = 0;
  while (args[i]?.startsWith("-")) i += /^-[BbcDEeFIiJLlmOopQRSWw]$/.test(args[i]) ? 2 : 1;
  return args.slice(i + 1).join(" ");
}

/** What a program that runs another one runs, when it can be told. */
function runIn(name: string, words: string[]): string[] | null {
  const dashes = name === "kubectl" ? words.indexOf("--") : -1;
  const at = dashes >= 0 ? dashes + 1 : words.map(whole).findIndex((a) => SHELL.test(a) || LANGUAGE.test(a) || SQL.test(a));
  return at >= 0 ? words.slice(at) : null;
}

function read(text: string, says: Set<string>, hosts: Set<string>) {
  const { shell, held } = heredocs(text);
  walk(shellCalls(shell), says, hosts);
  for (const { by, body } of held) {
    // `bash -c "$(cat <<EOF`: the word it's in ends below it.
    const as = heldAs(shellCalls(by)) ?? heldAs(shellCalls(`${by}\n)"`));
    if (as === "shell") read(body, says, hosts);
    else if (as) codeSays(body).forEach((s) => says.add(s));
  }
}

function walk(calls: Call[], says: Set<string>, hosts: Set<string>) {
  let web = false;
  for (const call of calls) {
    for (const { calls } of call.inner) walk(calls, says, hosts);
    const { name, args: raw, first, admin } = programOf(call.words);
    const args = raw.map(whole);
    const add = (...s: string[]) => s.forEach((x) => says.add(x));
    if (admin) add("Runs as administrator");
    const program = programIn(name, args);
    // From the web only when the script is: a page it reads is just a page.
    const fetched = (at: number) => call.inner.some((i) => i.at === at && i.calls.some(isFetch));
    if (program && (program.at === FED ? (call.piped && web) || fetched(FED) : fetched(first + program.at))) add("Runs code from the web");
    web = name in FETCHERS || (call.piped && web);
    if (LANGUAGE.test(name) && program?.text && program.at !== FED) add(...codeSays(args[program.at]));
    else if (SQL.test(name)) add(...codeSays(args.join(" ")));
    else add(...codeStarts(call.words.map(whole).join(" ")));

    // Only prints how it's used.
    if (/^(?:rm|unlink|rmdir|git|gh|npm|pnpm|yarn|cargo)$/.test(name) && args.includes("--help")) continue;
    if (/^(?:rm|unlink|rmdir)$/.test(name)) add("Deletes files");
    else if (name === "find") {
      const run = args.findIndex((a) => /^-(?:exec|execdir|ok|okdir)$/.test(a));
      if (args.includes("-delete")) add("Deletes files");
      if (run >= 0) walk([{ words: args.slice(run + 1), piped: false, inner: [] }], says, hosts);
    } else if (name === "git") add(...gitSays(args));
    else if (/^mkfs/.test(name) || name === "shred" || (name === "dd" && args.some((a) => /^of=\/dev\/(?!null|zero|full|std|fd|tty|shm)/.test(a)))) add("Wipes a disk");
    else if (/^ch(?:mod|own)$/.test(name) && (short(args, "R") || args.includes("--recursive"))) add("Changes who can open files");
    else if (/^(?:kill|pkill|killall)$/.test(name)) {
      // Signal 0 only asks whether it's there; -l lists them.
      if (!args.some((a, i) => /^-(?:0|l|L)$|^--(?:list|table)$/.test(a) || (a === "-s" && args[i + 1] === "0"))) add("Stops programs");
    }
    else if (name === "gh") {
      const [what, verb] = args;
      if (what === "pr" && verb === "merge" && !args.includes("--disable-auto")) add("Merges a pull request");
      if (what === "release" && verb === "create") add("Publishes a release");
      if (/^(?:pr|issue)$/.test(what) && /^(?:create|comment|review)$/.test(verb)) add("Posts on GitHub");
    } else if (/^(?:npm|pnpm|yarn|cargo)$/.test(name) && args[0] === "publish" && !args.some((a) => /^--dry-run(?:=true)?$/.test(a)) && !(name === "cargo" && short(args, "n"))) add("Publishes a release");
    else if (/^(?:sendmail|mail|msmtp)$/.test(name)) add("Sends email");
    else if (name in FETCHERS) sentTo(FETCHERS[name], raw)?.forEach((h) => hosts.add(h ?? ""));

    // A command inside a word: `bash -c "…"`, `eval "…"`, `ssh host "…"`.
    if (SHELL.test(name)) {
      if (program?.text && program.at !== FED) read(args[program.at], says, hosts);
    } else if (name === "eval") read(args.join(" "), says, hosts);
    else if (name === "ssh") read(remote(args), says, hosts);
    else if (name === "trap") read(args[0] ?? "", says, hosts);
    else if (RUNS_IN.test(name)) {
      const words = runIn(name, raw);
      if (words) walk([{ words, piped: false, inner: [] }], says, hosts);
    }
  }
}

export function flagsOf(command: string): Flag[] {
  const says = new Set<string>();
  const hosts = new Set<string>();
  // A command split over rows with a backslash is one line.
  read(command.replace(/\\\n/g, ""), says, hosts);
  return [
    ...DANGER.filter((s) => says.has(s)).map((s) => ({ says: s, danger: true })),
    ...NOTED.filter((s) => says.has(s)).map((s) => ({ says: s, danger: false })),
    ...[...hosts].map((h) => ({ says: h ? `Sends to ${h}` : "Sends data to a website", danger: false })),
  ];
}
