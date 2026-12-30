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
  // `/bin/rm` and `.venv/bin/python` are those programs; `./scripts/kill` isn't.
  return { name: whole(words[i] ?? "").replace(/^(?:\/|(?:.*\/)?\.?bin\/)(?:.*\/)?/, ""), args: words.slice(i + 1), first: i + 1, admin };
}

const dry = (args: string[]) => args.some((a) => /^--dry-run(?:=(?!false)|$)/.test(a));
/** Whether a short flag is among them, alone or bundled: -f, -uf. */
const short = (args: string[], letter: string) => args.some((a) => new RegExp(`^-[A-Za-z]*${letter}`).test(a));

function gitSays(args: string[]): string[] {
  let i = 0;
  while (args[i]?.startsWith("-")) i += /^(?:-C|-c|--git-dir|--work-tree|--namespace)$/.test(args[i]) ? 2 : 1;
  const [sub, ...rest] = args.slice(i);
  const has = (...flags: string[]) => rest.some((a) => flags.includes(a));
  switch (sub) {
    case "push": {
      if (dry(rest) || short(rest, "n")) return [];
      const force = short(rest, "f") || has("--mirror") || rest.some((a) => /^--force(?:-with-lease)?(?:=|$)/.test(a) || a.startsWith("+"));
      const gone = has("--delete", "--prune") || short(rest, "d") || rest.some((a) => /^:./.test(a));
      return [...(force ? ["Force-pushes"] : []), ...(gone ? ["Deletes a branch"] : []), ...(force || gone ? [] : ["Pushes to git"])];
    }
    case "clean":
      return short(rest, "n") || dry(rest) ? [] : ["Deletes files"];
    case "rm":
      return has("--cached") || short(rest, "n") || dry(rest) ? [] : ["Deletes files"];
    case "reset":
      return has("--hard") ? ["Throws away changes"] : [];
    case "checkout":
      return has("--", ".", "--force") || rest.some((a) => /^-[qm]*f/.test(a)) ? ["Throws away changes"] : [];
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

/** What deletes files in a script in another language. */
const UNLINKS = /\bshutil\.rmtree\b|\bos\.(?:remove|unlink|rmdir|removedirs)\b|\.unlink\(|\b(?:fs|fsp|promises)\.(?:rm|unlink|rmdir)(?:Sync)?\(|\b(?:unlink|rm|rmdir)Sync\(/;
const DROPS = /(?:^|;)\s*(?:(?:drop|truncate)\s+(?:table|database|schema)\b|delete\s+from\b)/im;
/** SQL that deletes, not one that looks for the words or notes them. */
const drops = (sql: string) => DROPS.test(sql.replace(/'[^']*'|--.*$|\/\*[^]*?\*\//gm, "''"));
/** The strings and comments of a script: words, not what it does. */
const QUOTED = /("""|''')[^]*?\1|"(?:\\[^]|[^"\\\n])*"|'(?:\\[^]|[^'\\\n])*'|`(?:\\[^]|[^`\\])*`|(?:#|\/\/).*$/gm;
/** What comes before a string that is SQL to run: `cur.execute(`. */
const RUNS_SQL = /(?:\bexec\w*|\bquery\w*|\brun|\bprepare|\bunsafe|[rR]aw\w*)\s*\(?\s*[frbu]{0,2}$/;

/** What a script in another language does. */
function codeSays(text: string): string[] {
  let data = false;
  const code = text.replace(QUOTED, (quoted: string, _: unknown, at: number) => {
    if (RUNS_SQL.test(text.slice(Math.max(0, at - 40), at)) && drops(quoted.replace(/^["'`]+|["'`]+$/g, ""))) data = true;
    return '""';
  });
  return [...(UNLINKS.test(code) ? ["Deletes files"] : []), ...(data ? ["Deletes data"] : []), ...(/\bsmtplib\b/.test(code) ? ["Sends email"] : [])];
}
/** The same where a script's own line is read as a command: its top is off the
 *  screen, so nothing says what it's for. */
const codeStarts = (text: string) => (UNLINKS.exec(text)?.index === 0 ? ["Deletes files"] : []);
/** Programs that hand on what they read. */
const PASSES = /^(?:cat|tee|sed|envsubst)$/;
/** Ones that don't read what the command they're in is given. */
const SETS_UP = /^(?:cd|mkdir|export|set|umask|source|\.)$/;
/** Programs whose arguments can be SQL. */
const SQL = /^(?:psql|mysql|mariadb|sqlite3|sqlcmd|duckdb|clickhouse-client)$/;
/** Its flags for SQL that isn't what it reads. */
const SQL_GIVEN = /^(?:-[cfe]|--(?:command|file|execute)(?:=.*)?)$/;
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

/** What's found, and the heredocs met on the way. */
interface Found {
  says: Set<string>;
  hosts: Set<string>;
  held: string[];
}

/** The command `ssh` runs over there; empty when it runs what it reads. */
function remote(args: string[]): string {
  let i = 0;
  while (args[i]?.startsWith("-")) i += /^-[BbcDEeFIiJLlmOopQRSWw]$/.test(args[i]) ? 2 : 1;
  return args.slice(i + 1).join(" ");
}

/** The words of the program run inside `docker exec` and the like. */
function innerWords(name: string, words: string[]): string[] | null {
  // `docker exec -it db rm a`: past its flags and the container's name.
  if (/^(?:docker|podman|kubectl)$/.test(name) && whole(words[0] ?? "") === "exec") {
    const dashes = words.indexOf("--");
    if (dashes > 0) return words.slice(dashes + 1);
    if (name !== "kubectl") {
      let i = 1;
      while (words[i]?.startsWith("-")) i += /^(?:-[a-z]*[euw]|--(?:env|env-file|user|workdir|detach-keys))$/.test(words[i]) ? 2 : 1;
      return words.length > i + 1 ? words.slice(i + 1) : null;
    }
  }
  if (name === "npx" && whole(words.find((w) => !w.startsWith("-")) ?? "") === "rimraf") return words.filter((w) => !w.startsWith("-"));
  const at = words.findIndex((w) => SHELL.test(whole(w)) || LANGUAGE.test(whole(w)) || SQL.test(whole(w)));
  return at < 0 ? null : words.slice(at);
}

function read(text: string, found: Found) {
  const { shell, above } = heredocs(text, found.held);
  // JavaScript there is as often a file being edited as a script being run.
  for (const row of above) if (/^\s*(?:os|shutil)\./.test(row)) codeStarts(row.trim()).forEach((s) => found.says.add(s));
  walk(shellCalls(shell), found);
}

/** What a heredoc does, by the one call that reads it, or the one that call
 *  pipes it on to. Written to a file, or read as words, it does nothing. */
function feed(calls: Call[], at: number, body: string, found: Found) {
  const call = calls[at];
  if (!call) return;
  const { name, args: raw } = programOf(call.words);
  const args = raw.map(whole);
  if (PASSES.test(name)) {
    if (!call.saves && calls[at + 1]?.piped) feed(calls, at + 1, body, found);
    return;
  }
  const within = (command: string) => {
    const inner = shellCalls(command);
    feed(inner, inner.findIndex((c) => !SETS_UP.test(programOf(c.words).name)), body, found);
  };
  const program = programIn(name, args);
  if (SHELL.test(name)) {
    if (program?.at === FED) read(body, found);
    else if (program?.text) within(args[program.at]);
  } else if (LANGUAGE.test(name)) {
    if (program?.at === FED) codeSays(body).forEach((s) => found.says.add(s));
  } else if (SQL.test(name)) {
    if (!args.some((a) => SQL_GIVEN.test(a)) && drops(body)) found.says.add("Deletes data");
  } else if (name === "ssh") {
    const command = remote(args);
    if (command) within(command);
    else read(body, found);
  } else if (RUNS_IN.test(name)) {
    const words = innerWords(name, raw);
    if (words) feed([{ words, piped: false, inner: [] }], 0, body, found);
  }
}

function walk(calls: Call[], found: Found) {
  const { says } = found;
  let web = false;
  for (const [at, call] of calls.entries()) {
    // Its words may not be what they seem, so no site is named from them.
    const into: Found = call.unsure ? { ...found, hosts: new Set() } : found;
    look(at, call, into);
    if (into !== found && into.hosts.size) found.hosts.add("");
  }

  function look(at: number, call: Call, found: Found) {
    for (const { calls } of call.inner) walk(calls, found);
    if (call.held !== undefined) feed(calls, at, found.held[call.held], found);
    const { name, args: raw, first, admin } = programOf(call.words);
    const args = raw.map(whole);
    const add = (...s: string[]) => s.forEach((x) => says.add(x));
    if (admin) add("Runs as administrator");
    const program = programIn(name, args);
    // `bash -c "$(cat <<EOF`: what's held is the script itself.
    for (const inner of program?.text ? call.inner : []) {
      const last = inner.calls.at(-1);
      if (inner.at !== first + program!.at || last?.held === undefined || !PASSES.test(programOf(last.words).name)) continue;
      if (LANGUAGE.test(name)) add(...codeSays(found.held[last.held]));
      else read(found.held[last.held], found);
    }
    // From the web only when the script is: a page it reads is just a page.
    const fetched = (at: number) => call.inner.some((i) => i.at === at && i.calls.some(isFetch));
    if (program && (program.at === FED ? (call.piped && web) || fetched(FED) : fetched(first + program.at))) add("Runs code from the web");
    web = name in FETCHERS || (call.piped && web);
    // Only asks how it's used. What an interpreter runs can have its own --help.
    if (!program && (args.includes("--help") || (/^(?:git|gh|npm|pnpm|yarn|cargo)$/.test(name) && args.includes("-h")))) return;
    if (LANGUAGE.test(name) && program?.text && program.at !== FED) add(...codeSays(args[program.at]));
    else if (SQL.test(name)) {
      if (args.some((a) => drops(a.replace(/^(?:-[ce]|--(?:command|execute)=)/, "")))) add("Deletes data");
    } else add(...codeStarts(call.words.map(whole).join(" ")));

    if (/^(?:rm|unlink|rmdir|rimraf)$/.test(name)) add("Deletes files");
    else if (name === "find") {
      const run = args.findIndex((a) => /^-(?:exec|execdir|ok|okdir)$/.test(a));
      if (args.includes("-delete")) add("Deletes files");
      if (run >= 0) walk([{ words: args.slice(run + 1), piped: false, inner: [] }], found);
    } else if (name === "git") add(...gitSays(args));
    else if (name === "shred") add(args.some((a) => a.startsWith("/dev/")) ? "Wipes a disk" : "Deletes data");
    else if ((/^mkfs/.test(name) && args.some((a) => a.startsWith("/dev/"))) || (name === "dd" && args.some((a) => /^of=\/dev\/(?!null|zero|full|std|fd|tty|shm)/.test(a)))) add("Wipes a disk");
    else if (/^ch(?:mod|own)$/.test(name) && (short(args, "R") || args.includes("--recursive"))) add("Changes who can open files");
    else if (/^(?:kill|pkill|killall)$/.test(name)) {
      // Signal 0 only asks whether it's there, and CONT wakes it; -l lists them.
      if (!args.some((a, i) => /^-(?:0|l|L|(?:SIG)?CONT)$|^--(?:list|table|version)$/.test(a) || (a === "-s" && /^(?:0|(?:SIG)?CONT)$/.test(args[i + 1] ?? "")))) add("Stops programs");
    }
    else if (name === "gh") {
      const [what, verb] = args;
      if (what === "pr" && verb === "merge" && !args.includes("--disable-auto")) add("Merges a pull request");
      if (what === "release" && verb === "create" && !args.some((a) => /^(?:-d|--draft(?:=true)?)$/.test(a))) add("Publishes a release");
      // With --web it only opens the page to write it on.
      if (/^(?:pr|issue)$/.test(what) && /^(?:create|comment|review)$/.test(verb) && !dry(args) && !args.some((a) => /^(?:-w|--web)$/.test(a))) add("Posts on GitHub");
    } else if (/^(?:npm|pnpm|yarn|cargo)$/.test(name) && args[0] === "publish" && !dry(args) && !(name === "cargo" && short(args, "n"))) add("Publishes a release");
    else if (/^(?:sendmail|mail|msmtp)$/.test(name)) add("Sends email");
    else if (name in FETCHERS) sentTo(FETCHERS[name], raw)?.forEach((h) => found.hosts.add(h ?? ""));

    // A command inside a word: `bash -c "…"`, `eval "…"`, `ssh host "…"`.
    if (SHELL.test(name)) {
      if (program?.text && program.at !== FED) read(args[program.at], found);
    } else if (name === "eval") read(args.join(" "), found);
    else if (name === "ssh") read(remote(args), found);
    else if (name === "trap") read(args[0] ?? "", found);
    else if (RUNS_IN.test(name)) {
      const words = innerWords(name, raw);
      if (words) walk([{ words, piped: false, inner: [] }], found);
    }
  }
}

export function flagsOf(command: string): Flag[] {
  const says = new Set<string>();
  const hosts = new Set<string>();
  // A command split over rows with a backslash is one line.
  read(command.replace(/\\\n/g, ""), { says, hosts, held: [] });
  return [
    ...DANGER.filter((s) => says.has(s)).map((s) => ({ says: s, danger: true })),
    ...NOTED.filter((s) => says.has(s)).map((s) => ({ says: s, danger: false })),
    ...[...hosts].map((h) => ({ says: h ? `Sends to ${h}` : "Sends data to a website", danger: false })),
  ];
}
