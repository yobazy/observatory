// The reply box's pickers: commands and skills after `/`, files after `@`.
import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "../../nebula/client";
import { SLASH_COMMANDS, filterFiles, filterPicks, type Pick, type Token } from "../../nebula/pickers";

/** A checkout's files and skills, read once per checkout while the app
 *  runs; files again after a minute, as agents add them. */
const pickables = new Map<string, { at: number; files: Promise<string[]>; skills: Promise<Pick[]> }>();

function loadPickables(root: string) {
  const had = pickables.get(root);
  if (had && Date.now() - had.at < 60_000) return had;
  const got = isPreview()
    ? import("../../nebula/mockThread").then((m) => m.mockPickables())
    : null;
  const next = {
    at: Date.now(),
    files: got
      ? got.then((g) => g.files)
      : invoke<string[]>("reader_files", { root }).catch(() => had?.files ?? Promise.resolve([] as string[])),
    skills:
      had?.skills ??
      (got
        ? got.then((g) => g.skills)
        : invoke<{ name: string; description: string }[]>("reader_skills", { root }).then(
            (s) => s.map((x) => ({ name: x.name, description: x.description, skill: true })),
            () => [],
          )),
  };
  pickables.set(root, next);
  return next;
}

/** What the reply box's picker offers for the token at the caret. */
export function usePicks(root: string, token: Token | null): Pick[] {
  const [files, setFiles] = useState<string[]>([]);
  const [skills, setSkills] = useState<Pick[]>([]);
  const kind = token?.kind ?? null;
  useEffect(() => {
    if (!kind || !root) return;
    let live = true;
    const p = loadPickables(root);
    if (kind === "file") void p.files.then((f) => live && setFiles(f));
    else void p.skills.then((s) => live && setSkills(s));
    return () => {
      live = false;
    };
  }, [root, kind]);
  return useMemo(() => {
    if (!token) return [];
    if (token.kind === "slash") {
      // A skill named like a command (or like another skill) is listed once.
      const named = new Set<string>();
      const all = [...SLASH_COMMANDS, ...skills].filter((p) => !named.has(p.name) && !!named.add(p.name));
      return filterPicks(all, token.query).slice(0, 30);
    }
    return filterFiles(files, token.query).map((f) => ({ name: f }));
  }, [token?.kind, token?.query, files, skills]);
}

/** The picker over the reply box: commands and skills after `/`, files
 *  after `@`. ↑ and ↓ move, Enter or Tab choose, Esc closes. */
export function PickerMenu({ kind, picks, at, onChoose, onHover }: { kind: Token["kind"]; picks: Pick[]; at: number; onChoose: (p: Pick) => void; onHover: (i: number) => void }) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-i="${at}"]`)?.scrollIntoView({ block: "nearest" });
  }, [at]);
  return (
    <div ref={list} className="rd-picker" role="listbox" id="rd-picker" aria-label={kind === "slash" ? "Commands" : "Files"}>
      {picks.map((p, i) => {
        const cut = p.name.lastIndexOf("/") + 1;
        return (
          <button
            key={p.name}
            id={`rd-pick-${i}`}
            data-i={i}
            role="option"
            aria-selected={i === at}
            className={`rd-pick${i === at ? " is-at" : ""}`}
            // Before the box loses focus: it keeps the caret.
            onPointerDown={(e) => {
              e.preventDefault();
              if (e.button === 0) onChoose(p);
            }}
            onMouseMove={(e) => (e.movementX || e.movementY) && i !== at && onHover(i)}
          >
            {kind === "slash" ? (
              <>
                <span className="rd-pick-name">/{p.name}</span>
                {p.description && <span className="rd-pick-about">{p.description}</span>}
                {p.skill && <span className="rd-pick-tag">Project skill</span>}
              </>
            ) : (
              <>
                <span className="rd-pick-name">{p.name.slice(cut)}</span>
                <span className="rd-pick-about">{p.name.slice(0, cut)}</span>
              </>
            )}
          </button>
        );
      })}
    </div>
  );
}
