import { usePins } from "./FluidPins";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { addToDraft } from "../nebula/drafts";
import { collectWork, initialWork, matchesWork, workTitle, type Work } from "../nebula/fluidWork";
import { goToThread, heldAs, workspaceFor, askWorkspace } from "../nebula/workspaceStore";
import { itemKey, itemLabel, itemLocation, siteItem } from "../nebula/workspaceItems";
import { openItem } from "../nebula/workspaceDock";
import { openHere, openExternal, labelOf } from "../nebula/browser";
import { flash, useAppState, type State } from "../nebula/store";
import { markMoment } from "../nebula/moments";
import type { Agent } from "../nebula/types";
import { LayoutSwitch } from "./FluidLayout";
import { FluidMedia } from "./FluidMedia";
import { FluidRoom, useRoom } from "./FluidRoom";
import { scopeOf, type Thought } from "../nebula/fluidIdeas";
import type { Feed } from "./FluidStage";
import { HeldUpdates, idIn, leave, leftIn, shared, uidOf, type Held } from "./fluidHeld";
import { Trial, Tune, useLook } from "./FluidTrial";
import { FluidShelf, useLift } from "./FluidShelf";
import { useReaderProgress } from "./WorkspaceProgress";
import { WorkspacePlan } from "./WorkspacePlan";
import { PreviewCard } from "./PreviewHost";
import { TurnFiles } from "./reader/Diffs";
import { Md, Where } from "./reader/Md";
import { BlockHomeContext } from "./blocks/context";
import { BlockView } from "./blocks/ReplyMd";
import { FluidArt } from "./FluidArt";
import "./fluidDesk.css";

const notes: Work = { id: "notes", kind: "notes", title: "Working notes" };
const memory = new Map<string, string>();
function get(key: string) {
  try {
    return memory.get(key) ?? localStorage.getItem(key) ?? "";
  } catch {
    return memory.get(key) ?? "";
  }
}
function keep(key: string, value: string) {
  memory.set(key, value);
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    /* Session only. */
  }
}
function guests(s: State, key: string, agent: string) {
  return get(key)
    .split("\n")
    .filter((id) => id && id !== agent && s.agents[id] && !s.agents[id].archived);
}

/** Notes and guests belong to the workspace. The ones kept by thread, from
 *  before that or from before it had one, move over once. */
function adopt(room: string, threads: Agent[]) {
  for (const a of threads) {
    const own = "observatory.fluidDesk." + uidOf(a);
    if (own === room) continue;
    for (const [part, gap] of [[".note", "\n\n"], [".guests", "\n"]]) {
      const text = get(own + part);
      if (!text) continue;
      keep(room + part, [get(room + part), text].filter(Boolean).join(gap));
      keep(own + part, "");
    }
  }
  return room;
}

/** The work, and what goes around it. One for a workspace: its threads come
 *  and go as `agent`, and what's in front stays until you change it. */
export function FluidDesk(p: Feed) {
  const { agent, entries, plans, changes, root } = p;
  const s = useAppState();
  const ws = workspaceFor(s, agent);
  useReaderProgress(!!ws, agent, entries, plans);
  const uid = uidOf(agent);
  const scope = scopeOf(uid, ws?.id);
  // What's pinned is by thread; the rest is the workspace's.
  const own = "observatory.fluidDesk." + uid;
  const [key] = useState(() => adopt("observatory.fluidDesk." + (ws ? scope : uid), ws ? ws.threads.flatMap((id) => s.agents[id] ?? []) : []));
  const [choice, pick] = useState(() => get(own));
  const [held, hold] = useState(() => leftIn(scope, uid));
  const drawn = useRef<Held | null>(null);
  const [visitors, setVisitors] = useState(() => guests(s, key + ".guests", agent.id));
  const [fold, shrink] = useState(() => get(key + ".fold") === "yes");
  const [panel, setPanel] = useState<"list" | "tune" | null>(null);
  const [query, find] = useState("");
  const [note, edit] = useState(() => get(key + ".note"));
  const [phone, portrait] = useState(() => get(key + ".phone") === "yes");
  useEffect(() => keep(key + ".phone", phone ? "yes" : ""), [phone, key]);
  useEffect(() => keep(key + ".fold", fold ? "yes" : ""), [fold, key]);
  const pins = usePins();
  const look = useLook();
  const [anchored, anchor] = useState<string>();
  const [savedSource, setSource] = useState<Work>();
  // Another of its threads: only the conversation changes. Settled as it
  // draws, so the work isn't taken down and put back.
  const [from, arrive] = useState(uid);
  if (from !== uid) {
    arrive(uid);
    const was = drawn.current;
    // Pinned ones are the thread's own, unless it's the workspace's in front.
    hold(was && !shared(was.work) ? was : undefined);
    setSource(undefined);
    anchor(undefined);
    pick(was && shared(was.work) ? was.work.id : was?.uid === uid ? "" : get(own));
  }
  const away = !!held && held.uid !== uid;
  const pinnedAt = Number((choice || anchored || (held && !away ? idIn(held) : "")).split("-")[1]);
  const works = useMemo(() => collectWork(entries, plans, changes, pinnedAt), [entries, plans, changes, pinnedAt]);
  // Back in the thread it's from: live again, once that has been read.
  if (held && !away && works.some((w) => matchesWork(w, idIn(held)))) {
    hold(undefined);
    if (get(own) === idIn(held)) pick(idIn(held));
    else anchor(idIn(held));
  }
  const shelf: Work[] = [];
  if (ws) shelf.push({ id: "workspace", title: ws.name, kind: "workspace" });
  for (const server of s.agentUrls[agent.id] ?? []) {
    const site = siteItem(server.url);
    if (site?.kind === "site" && !works.some((w) => w.url === site.url))
      shelf.push({ id: "server-" + site.url, kind: "site", title: new URL(site.url).host, url: site.url });
  }
  for (const id of visitors) if (id !== agent.id && s.agents[id] && !s.agents[id].archived) shelf.push({ id: "guest-" + id, kind: "guest", title: s.agents[id].name });
  // Keep pinned objects in reach even as old turns fall off the recent shelf.
  const items = [...shelf, ...works, notes];
  const preferred = ws?.plan.length && !works.some((w) => w.kind !== "reply") ? shelf[0] : undefined;
  const item = held?.work ?? savedSource ?? items.find((w) => matchesWork(w, choice || anchored) && w.kind !== "guest") ?? preferred ?? initialWork(works) ?? initialWork(items) ?? notes;
  const pinned = held || savedSource || matchesWork(item, choice || anchored);
  const file = s.preview?.files[s.preview.active];
  const ours = !!file?.from && (file.from === agent.id || (!!ws && workspaceFor(s, s.agents[file.from])?.id === ws.id));
  const preview = ours && (!s.preview?.dock || (s.preview.dock.workspace === ws?.id && s.preview.dock.size !== "away"));
  const [parked, park] = useState<string>();
  const showing = preview && parked !== file.path;
  const context = showing ? file.page?.title || file.path.split("/").pop() || "Preview" : item.title;
  const room = useRoom(agent, context, showing ? "preview" : item.id);
  const shownKey = held?.key ?? (shared(item) ? item.id : uid + "/" + (pinned && !savedSource ? choice || anchored : item.id));
  const owner = held ? s.agents[held.owner] : agent;
  const by = away && owner ? " from “" + owner.name + "”" : "";
  useLayoutEffect(() => {
    // Nothing of its own yet: the next thread's work can take the space.
    drawn.current = item === notes && !choice ? null : held ?? { work: item, owner: agent.id, uid, where: p.where, key: shownKey };
    if (drawn.current) leave(scope, drawn.current);
  });
  // What was open over the last conversation doesn't cover this one.
  useLayoutEffect(() => {
    room.open(null);
    setPanel(null);
  }, [uid]);
  const panelWasOpen = useRef(false);
  useEffect(() => {
    if (room.panel && !panelWasOpen.current && !held && !choice && !savedSource && !anchored && !showing && item !== notes) anchor(item.id);
    panelWasOpen.current = !!room.panel;
  }, [room.panel, held, choice, savedSource, anchored, showing, item.id]);
  const excerpt = showing ? file.page?.url || file.path : item.kind === "notes" ? note :
    item.url || item.tasks?.map((t) => t.content).join("\n") || item.source?.text || "";
  function resume(idea: Thought) {
    if (idea.work === "preview") {
      if (!preview || idea.context !== (file.page?.title || file.path.split("/").pop() || "Preview"))
        return flash("That preview has changed. The original idea is still here.");
      park(undefined);
      setPanel(null);
      shrink(false);
    } else {
      const found = items.find((w) => w.id === idea.work);
      if (found && (idea.entry === undefined || found.source?.text.trim() === idea.text)) show(found);
      else {
        const text = idea.text;
        hold(undefined);
        setSource({ id: "held-" + idea.id, kind: "reply", title: idea.title,
          source: { kind: "claude", text, n: -1, at: idea.at / 1000, steps: [] } });
        setPanel(null);
        shrink(false);
        park(file?.path);
      }
    }
  }
  useEffect(() => {
    if (!preview) park(undefined);
  }, [preview]);
  const set = (id: string) => {
    hold(undefined);
    setSource(undefined);
    anchor(undefined);
    pick(id);
    keep(own, id);
  };
  function show(w: Work) {
    if (w.kind === "guest") return bring(w.id.slice(6));
    if (w.id === held?.key) return shrink(false);
    set(w.id);
    setPanel(null);
    shrink(false);
    park(file?.path);
  }
  useEffect(() => {
    if (!pins) return;
    pins.current = (e, idea) => {
      if (idea) {
        room.hold(e.text, e.n);
        return;
      }
      const from = collectWork([e], plans, changes);
      const target = from.find((w) => w.part?.block.kind === "checklist") ?? from.find((w) => w.kind === "reply") ?? initialWork(from);
      if (target) show(target);
    };
    return () => {
      pins.current = null;
    };
  });
  function update(ids: string[]) {
    keep(key + ".guests", ids.join("\n"));
    setVisitors(ids);
  }
  function bring(id: string) {
    update([id, ...visitors.filter((i) => i !== id)]);
    shrink(false);
    room.visit(id);
    room.open("guest");
    setPanel(null);
  }
  function toggle(mode: typeof panel) {
    shrink(false);
    setPanel(panel === mode ? null : mode);
    find("");
  }
  const put = (text: string) => {
    room.open(null);
    addToDraft(agent.id, text);
  };
  const lift = useLift(() => {
    shrink(!fold);
    setPanel(null);
  });
  const plan = items.find((w) => w.kind === "workspace" || w.kind === "plan" || w.part?.block.kind === "checklist");
  const style = { "--fs-size": look.text + "px" } as CSSProperties;
  const latest = works.find((i) => i.kind === "reply");
  const other = items.filter((w) => (away || w.id !== item.id) && (w.kind !== "reply" || w === latest));
  const section = (w: Work) => w.title.toLowerCase().includes(query.toLowerCase()) || workTitle(w).toLowerCase().includes(query.toLowerCase());
  function body() {
    if (panel === "list")
      return (
        <div className="fs-page fs-guests">
          <input
            type="search"
            aria-label="Find work"
            placeholder="Find a plan, reply, file or site"
            value={query}
            onChange={(e) => find(e.target.value)}
          />
          {items.filter(section).map((w) => (
            <button className="fs-room" key={w.id} onClick={() => show(w)}>
              <small>{workTitle(w)}</small>
              {w.title}
            </button>
          ))}
        </div>
      );
    if (showing) return null;
    if (item.kind === "picture" || item.kind === "movie") return <FluidMedia key={JSON.stringify(item.paths)} scope={held?.uid ?? uid} item={item} from={held?.owner ?? agent.id} root={held?.where.root ?? root} put={put} />;
    if (item.kind === "site")
      return (
        <div className="fs-site">
          <FluidArt name={item.title} item={siteItem(item.url!) ?? undefined} />
          <h2>{item.title}</h2>
          <p>{item.url}</p>
          <div className="fs-actions">
            <button
              className="fs-primary"
              onClick={() => {
                park(undefined);
                openHere(item.url!, held?.owner ?? agent.id);
              }}
            >
              Open here
            </button>
            <button onClick={() => void openExternal(item.url!)}>Browser ↗</button>
            <button onClick={() => put("On " + item.url + by + ", ")}>Ask for an edit</button>
          </div>
        </div>
      );
    if (item.kind === "notes")
      return (
        <div className="fs-notes">
          <textarea
            value={note}
            placeholder="Keep an idea or plan here while you talk…"
            aria-label="Working notes"
            onChange={(e) => {
              edit(e.target.value);
              keep(key + ".note", e.target.value);
            }}
          />
          <div className="fs-actions">
            <small>On this device</small>
            <button disabled={!note.trim()} onClick={() => room.hold(note)}>Hold as idea</button>
            <button disabled={!note.trim()} onClick={() => put(note)}>
              Add to reply
            </button>
          </div>
        </div>
      );
    return (
      <div className="fs-page">
        {item.kind === "workspace" && ws && (
          <>
            <small>Workspace plan</small>
            <h2>{ws.name}</h2>
            <WorkspacePlan ws={ws} current={heldAs(s, agent).id} />
            {ws.items?.map((i) => (
              <button
                key={itemKey(i)}
                title={itemLocation(i)}
                className="fs-room"
                onClick={() => {
                  park(undefined);
                  void openItem(ws.id, agent.id, i);
                }}
              >
                {itemLabel(i)} ↗
              </button>
            ))}
            {ws.threads.map(
              (id) =>
                s.agents[id] &&
                id !== agent.id && (
                  <button className="fs-room" key={id} onClick={() => bring(id)}>
                    {s.agents[id].name} · Read alongside
                  </button>
                ),
            )}
          </>
        )}
        {item.tasks && (
          <>
            <small>
              {item.tasks.filter((t) => t.status === "completed").length} of {item.tasks.length} done
            </small>
            <h2>Agent plan</h2>
            {item.tasks.map((t, i) => (
              <button
                className="fs-task"
                key={i}
                data-status={t.status}
                title="Ask about this step"
                onClick={() => put("About “" + t.content + "”" + by + ", ")}
              >
                <span>{t.status === "completed" ? "✓" : t.status === "in_progress" ? "◉" : "○"}</span>
                {t.content}
              </button>
            ))}
          </>
        )}
        {item.files && <TurnFiles files={item.files} root={held?.where.root ?? root} />}
        {item.part && (
          <BlockHomeContext.Provider
            value={{
              id: (held?.uid ?? uid) + " " + item.id,
              from: held?.owner ?? agent.id,
              // Its answers go to its own thread, which isn't the one open.
              live: !away && (item.part.block.kind !== "do" || item.source === entries[entries.length - 1]),
              asks: [],
              picks: {},
              said: null,
              box: p.draft,
            }}
          >
            <BlockView {...item.part} />
          </BlockHomeContext.Provider>
        )}
        {item.kind === "reply" && <Md text={item.source!.text} />}
      </div>
    );
  }
  const covering = panel === "list";
  const step = item.tasks?.find((t) => t.status === "in_progress") ?? item.tasks?.find((t) => t.status !== "completed");
  return (
    <Where.Provider value={p.where}>
    {away && <HeldUpdates held={held} update={(work) => hold({ ...held, work })} />}
    <FluidRoom agent={agent} ownerDraft={p.draft} room={room} visitors={visitors} bring={bring} put={put}
      tab={showing && file.page?.url && !file.page.loading && !fold && !covering ? labelOf(file) : undefined}
      reference={"From “" + (owner ?? agent).name + "” · " + context + "\n> " + excerpt.slice(0, 4000).replaceAll("\n", "\n> ")}
      forget={(id) => update(visitors.filter((v) => v !== id))} resume={resume} />
    <section className="fs-desk" data-small={look.shelf === "compact"} data-fold={fold} style={style} aria-label="Thread workspace">
      <div className="fs-top">
        <button {...lift} className="fs-handle" title="Click or drag to put work aside" aria-label={fold ? "Expand work" : "Put work aside"}>
          {fold ? "↗" : "⠿"}
        </button>
        {!fold && (
          <>
            <button onClick={() => toggle("list")} aria-pressed={panel === "list"}>
              Work · {items.length}
            </button>
            <button onClick={() => (plan ? show(plan) : askWorkspace({ kind: "new", thread: agent.id }))}>{plan ? "Plan" : "+ Plan"}</button>
            <button onClick={() => toggle("tune")} aria-pressed={panel === "tune"}>
              Layout
            </button>
            <button title="Capture the screen and recent actions (⇧⌘M)" onClick={() => void markMoment()}>
              Mark moment
            </button>
          </>
        )}
      </div>
      <Trial agent={agent} entries={entries} />
      {panel === "tune" && <Tune />}
      <div className="fs-label">
        <span>{covering ? "Find" : showing ? "Preview" : workTitle(item)}</span>
        {away && !covering && !showing && <button className="fs-owner" disabled={!owner || owner.archived} title="Its conversation" onClick={() => goToThread(held.owner)}>{owner?.name ?? "A thread that's gone"}</button>}
        <strong>{covering ? "All work" : showing ? file.page?.title || file.path : item.title}</strong>
        {!covering &&
          (showing ? (
            <>
              {file.kind === "web" && <button onClick={() => portrait(!phone)}>{phone ? "Desktop" : "Phone"}</button>}
              <button onClick={() => put("On " + excerpt + (phone && file.kind === "web" ? " at phone width" : "") + ", ")}>Discuss</button>
              <button onClick={() => park(file.path)}>Set aside</button>
            </>
          ) : (
            <>
              {preview && <button onClick={() => park(undefined)}>Preview</button>}
              <button onClick={() => set(pinned ? "" : item.id)} title={away ? "Show the open conversation’s work instead" : "Keep this work in front as replies arrive"}>
                {away ? "Follow this chat" : pinned ? "Follow latest" : "Pin"}
              </button>
            </>
          ))}
      </div>
      {!fold && !covering && !showing && step && item.tasks!.length > 6 && (
        <button className="flow-next" title={step.content} onClick={(e) => {
          const row = e.currentTarget.parentElement?.querySelector<HTMLElement>(".fs-task[data-status=in_progress]") ??
            e.currentTarget.parentElement?.querySelector<HTMLElement>(".fs-task[data-status=pending]");
          row?.scrollIntoView({ block: "center" });
          row?.focus({ preventScroll: true });
        }}>Current step · {step.content}</button>
      )}
      <div className="fs-surface" onPointerDownCapture={() => {
        if (!covering && !showing && !held && !choice && !savedSource) set(item.id);
      }}>
        {preview && (
          <div hidden={fold || !showing || covering} className={"fs-native" + (phone && file.kind === "web" ? " is-phone-width" : "")}>
            <PreviewCard agent={agent} browser={file.kind === "web"} />
          </div>
        )}
        {!fold && (
          <div key={covering ? panel : shownKey} className="fs-material">
            <Where.Provider value={held?.where ?? p.where}>{body()}</Where.Provider>
          </div>
        )}
      </div>
      {!fold && !covering && !showing && item.source && (
        <div className="fs-actions">
          {excerpt.trim() && <button onClick={() => room.hold(excerpt, item.kind === "reply" && !away ? item.source!.n : undefined)}>Hold as idea</button>}
          {item.part?.block.kind === "checklist" && <small title="A newer list with the same title and tasks updates this one. Your own ticks go into your draft.">
            {item.replaces?.length ? "Updated from a later reply" : "Tracks checklist updates"}{away ? "" : " · Tick to draft a reply"}
          </small>}
          <button onClick={() => put("About “" + item.title + "”" + by + ", ")}>Discuss</button>
          {item.kind === "reply" && (
            <button
              onClick={() => {
                const next = [note, item.source!.text].filter(Boolean).join("\n\n");
                edit(next);
                keep(key + ".note", next);
                show(notes);
              }}
            >
              Edit in notes
            </button>
          )}
          {item.part?.block.kind === "compare" &&
            item.part.block.options.map((o) => (
              <button key={o.name} onClick={() => put("Use " + o.name + by + ".")}>
                {o.letter || "Use"} · {o.name}
              </button>
            ))}
        </div>
      )}
      <FluidShelf from={agent.id} root={root} items={(fold ? [away ? { ...item, id: held.key } : item, ...other] : other).slice(0, 16)} open={show} />
      <div className="fs-foot">
        <span>{fold ? "Pick work to reopen" : "Pull work forward or choose a piece"}</span>
        <LayoutSwitch />
      </div>
    </section>
    </Where.Provider>
  );
}
