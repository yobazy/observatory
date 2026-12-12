// Just enough colour to read code on a phone: comments, strings, numbers
// and keywords, one line at a time, for the languages agents mostly touch.
// No grammar: a string or comment that spans lines is only coloured on its
// first. Pure, so its tests run under Node.

export type TokKind = "plain" | "kw" | "str" | "com" | "num";
export interface Tok {
  text: string;
  kind: TokKind;
}

type Lang = { line: string[]; keywords: Set<string> };

const C_LIKE = "if else for while do return function const let var class new import export from as async await try catch finally throw switch case break continue default typeof instanceof interface type enum extends implements public private protected static readonly void null undefined true false this super in of yield";
const RUST = "fn let mut pub use mod impl struct enum trait match if else for while loop return self Self crate super as where async await move ref dyn const static type unsafe true false Some None Ok Err";
const PY = "def class return if elif else for while in not and or is import from as with try except finally raise lambda yield pass break continue None True False async await global nonlocal";
const SH = "if then else elif fi for in do done while case esac function return export local set echo cd exit";
const GO = "func package import var const type struct interface map chan go defer return if else for range switch case break continue default select nil true false";
const SWIFT = "func let var class struct enum protocol extension import return if else guard for in while switch case break continue default self Self init nil true false async await throws try";

const LANGS: Record<string, Lang> = {};
const add = (exts: string[], line: string[], words: string) => exts.forEach((e) => (LANGS[e] = { line, keywords: new Set(words.split(" ")) }));
add(["ts", "tsx", "js", "jsx", "mjs", "cjs", "java", "kt", "c", "h", "cc", "cpp", "cs", "css", "scss"], ["//"], C_LIKE);
add(["rs"], ["//"], RUST);
add(["py"], ["#"], PY);
add(["sh", "bash", "zsh", "toml", "yml", "yaml", "rb", "conf", "env"], ["#"], SH);
add(["go"], ["//"], GO);
add(["swift"], ["//"], SWIFT);
add(["sql"], ["--"], "select from where and or insert into values update set delete create table join left right inner on group by order limit as null not");

export function langOf(path: string): Lang | null {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  return LANGS[ext] ?? null;
}

const STRING = /^(["'`])(?:\\.|(?!\1).)*\1?/;
const NUMBER = /^\b(?:0x[\da-f]+|\d[\d_]*(?:\.\d+)?)\b/i;
const WORD = /^[A-Za-z_$][\w$]*/;
const BLOCK_COMMENT = /^\/\*.*?(?:\*\/|$)/;

/** One line of `path`'s code as coloured runs. Unknown kinds of file come
 *  back as one plain run. */
export function tokenize(line: string, path: string): Tok[] {
  const lang = langOf(path);
  if (!lang) return [{ text: line, kind: "plain" }];
  const out: Tok[] = [];
  const push = (text: string, kind: TokKind) => {
    const last = out[out.length - 1];
    if (last && last.kind === kind) last.text += text;
    else out.push({ text, kind });
  };
  let i = 0;
  while (i < line.length) {
    const rest = line.slice(i);
    if (lang.line.some((c) => rest.startsWith(c))) {
      push(rest, "com");
      break;
    }
    let m = lang.line.includes("//") ? BLOCK_COMMENT.exec(rest) : null;
    if (m) {
      push(m[0], "com");
      i += m[0].length;
      continue;
    }
    if ((m = STRING.exec(rest))) {
      push(m[0], "str");
      i += m[0].length;
      continue;
    }
    if ((m = NUMBER.exec(rest)) && !/[\w$]/.test(line[i - 1] ?? "")) {
      push(m[0], "num");
      i += m[0].length;
      continue;
    }
    if ((m = WORD.exec(rest))) {
      push(m[0], lang.keywords.has(m[0]) ? "kw" : "plain");
      i += m[0].length;
      continue;
    }
    push(line[i], "plain");
    i++;
  }
  return out;
}
