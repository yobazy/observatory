import { useLayoutEffect, useRef, useState } from "react";
import { discardPicture, FluidSnapshot, savePicture } from "./FluidSnapshot";
import { useKept } from "./useKept";
import { Kept } from "../nebula/kept";
import { readThoughts, scopeOf, thoughtTitle, together, type Thought } from "../nebula/fluidIdeas";
import { flash, useAppState } from "../nebula/store";
import type { Agent } from "../nebula/types";
import { workspacesIn } from "../nebula/workspaces";
import { FluidArt } from "./FluidArt";

const kept = new Kept("observatory.fluid.ideas", readThoughts);
const writing = new Map<string, string>();

export function useThoughts(scope: string) {
  return kept.use().filter((i) => i.scope === scope);
}

export function holdThought(scope: string, agent: Agent, text: string, context: string, work: string, entry?: number, picture?: string) {
  if (!text.trim()) return;
  const thought: Thought = {
    id: crypto.randomUUID(), scope, from: agent.id, session: agent.session_id ?? "", at: Date.now(),
    title: thoughtTitle(text), text: text.trim(), context, work, entry, picture,
  };
  kept.set((all) => [thought, ...all]);
  return thought.id;
}

interface Props {
  scope: string;
  ideas: Thought[];
  chosen: string[];
  select: (ids: string[]) => void;
  hold: (text: string, entry?: number, picture?: string) => void;
  ownerDraft: string;
  tab?: string;
  resume: (idea: Thought) => void;
  put: (text: string) => void;
  context: string;
  agent: Agent;
}

export function FluidIdeas({ scope, ideas, chosen, select, hold, resume, put, context, agent, tab, ownerDraft }: Props) {
  const s = useAppState();
  const [query, search] = useState("");
  const [text, set] = useState(() => writing.get(scope) ?? "");
  const [direction, direct] = useKept("fluid-combine:" + scope, "");
  const [destination, move] = useState("");
  const pair = chosen.flatMap((id) => ideas.filter((i) => i.id === id));
  const other = workspacesIn(s.prefs).filter((w) => scopeOf("", w.id) !== scope);
  function write(value: string) {
    if (value) writing.set(scope, value);
    else writing.delete(scope);
    set(value);
  }
  const [saving, wait] = useState(false);
  const current = useRef<{tab?: string; context: string; text: string} | null>(null);
  useLayoutEffect(() => {
    current.current = { tab, context, text };
    return () => { current.current = null; };
  }, [tab, context, text]);
  async function snapshot() {
    if (!tab || saving) return;
    wait(true);
    try {
      const picture = await savePicture(tab);
      if (!current.current || tab !== current.current.tab || context !== current.current.context) {
        discardPicture(picture);
        flash("The page changed. Capture it again.");
        return;
      }
      hold(text.trim() || context, undefined, picture);
      direct("");
      if (current.current.text === text && writing.get(scope) === text) write("");
      search("");
    } catch {
      flash("Couldn’t capture this tab. You can still keep the text.");
    } finally {
      wait(false);
    }
  }
  function capture() {
    if (saving || !text.trim()) return;
    hold(text);
    direct("");
    write("");
    search("");
  }
  function forget(i: Thought) {
    kept.set((all) => all.filter((v) => v.id !== i.id));
    select(chosen.filter((id) => id !== i.id));
    if (i.picture) window.setTimeout(() => {
      if (!kept.get().some((v) => v.picture === i.picture)) discardPicture(i.picture!);
    }, 8000);
    flash("Idea removed", 6500, { label: "Undo", run: () => kept.set((all) => [i, ...all.filter((v) => v.id !== i.id)]) });
  }
  function copy() {
    const to = other.find((w) => w.id === destination);
    if (!to) return;
    kept.set((all) => [...pair.map((v) => ({ ...v, id: crypto.randomUUID(), scope: scopeOf("", to.id) })), ...all]);
    flash("Copied to " + to.name + " on this device");
    move("");
  }
  const matches = ideas.filter((i) => (i.title + " " + i.text + " " + i.context).toLowerCase().includes(query.trim().toLowerCase()));
  return <div className="flow-ideas">
    <div className="flow-capture">
      <textarea rows={2} placeholder="What if…  Type or dictate a thought" aria-label="New idea" value={text}
        onChange={(e) => write(e.target.value)} onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !e.nativeEvent.isComposing) {
            e.preventDefault();
            e.stopPropagation();
            capture();
          }
        }} />
      <div><small title={context}>With {context} · On this device</small>
        {!text && ownerDraft.trim() && <button title="Copy your unsent message here and keep it in chat" onClick={() => write(ownerDraft)}>Use chat draft</button>}
        {tab && <button disabled={saving} title="Save a picture of the visible page with this idea, on this device only" onClick={() => void snapshot()}>
          {saving ? "Saving…" : "Hold with snapshot"}
        </button>}
        <button className="flow-action" disabled={saving || !text.trim()} onClick={capture}>Hold idea</button></div>
    </div>
    {pair.length > 0 && <div className="flow-group">
      {(pair[0].picture || pair[1]?.picture) && <FluidSnapshot left={pair[0].picture ?? pair[1].picture!} right={pair[0].picture ? pair[1]?.picture : undefined} />}
      <div className="flow-pair">
        {pair.map((i, n) => <article key={i.id}>
          <small>{i.picture && "Saved page · "}{pair.length > 1 && (n ? "B · " : "A · ")}{i.context}</small>
          <p>{i.text}</p>
          <div className="flow-tools">
            {i.from === agent.id && i.session === (agent.session_id ?? "") && !!i.work &&
              <button onClick={() => resume(i)}>{i.work === "preview" ? "View live page" : "Show source"}</button>}
            <button onClick={() => select(chosen.filter((id) => id !== i.id))}>Set aside</button>
            <button onClick={() => forget(i)}>Remove</button>
          </div>
        </article>)}
      </div>
      {pair.length > 1 && <input aria-label="How to combine the ideas" value={direction} onChange={(e) => direct(e.target.value)} placeholder="e.g. B’s layout with A’s headline" />}
      <div className="flow-tools">
        <button className="flow-action" onClick={() => {
          direct("");
          put((pair.length > 1 ? direction.trim() || "Combine these two directions." : "Explore this idea.") + "\n\n" + together(pair));
        }}>{pair.length > 1 ? "Combine in draft" : "Explore in draft"}</button>
        {other.length > 0 && <>
          <select aria-label="Copy ideas to another workspace" value={destination} onChange={(e) => move(e.target.value)}>
            <option value="">Copy to workspace…</option>
            {other.map((w) => <option key={w.id} value={w.id}>{w.name} · {w.repo.split("/").pop()} {w.machine}</option>)}
          </select>
          {destination && <button onClick={copy}>Copy</button>}
        </>}
      </div>
    </div>}
    {!ideas.length ? <p>Keep a tangent here without starting a task. You can also choose “Hold as idea” on a message.</p> :
      <input type="search" aria-label="Find an idea" placeholder="Find a thought or a phrase…" value={query} onChange={(e) => search(e.target.value)} />}
    {matches.map((v) => <div key={v.id} className="flow-thought" data-picked={chosen.includes(v.id)}>
      <button onClick={() => { select([v.id]); direct(""); }}>
        <FluidArt name={v.title} />
        <span>{v.title}<small>{s.agents[v.from]?.name ?? "Saved idea"} · {v.context}</small></span>
      </button>
      {pair.length === 1 && !chosen.includes(v.id) && <button onClick={() => { select([pair[0].id, v.id]); direct(""); }}>Compare</button>}
    </div>)}
    {!!query && !matches.length && <p>No matching ideas.</p>}
  </div>;
}
