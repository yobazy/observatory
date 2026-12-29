import { usePins } from "./FluidPins";
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { addToDraft } from "../nebula/drafts";
import { collectWork, initialWork, workTitle, type Work } from "../nebula/fluidWork";
import type { Entry } from "../nebula/transcript";
import type { Plans } from "../nebula/readerTodos";
import type { ChangedFile } from "../nebula/readerFiles";
import { heldAs, workspaceFor, askWorkspace, goToThread } from "../nebula/workspaceStore";
import { itemKey, itemLabel, itemLocation, siteItem } from "../nebula/workspaceItems";
import { openItem } from "../nebula/workspaceDock";
import { openHere, openExternal } from "../nebula/browser";
import { useAppState, type State } from "../nebula/store";
import { markMoment } from "../nebula/moments";
import type { Agent } from "../nebula/types";
import { LayoutSwitch } from "./FluidLayout";
import { FluidMedia } from "./FluidMedia";
import { FluidGuest, FluidGuests } from "./FluidGuest";
import { Trial, Tune, useLook } from "./FluidTrial";
import { FluidShelf, useLift } from "./FluidShelf";
import { WorkspacePlan } from "./WorkspacePlan";
import { PreviewCard } from "./PreviewHost";
import { TurnFiles } from "./reader/Diffs";
import { Md } from "./reader/Md";
import { BlockHomeContext } from "./blocks/context";
import { BlockView } from "./blocks/ReplyMd";
import { FluidArt } from "./FluidArt";
import "./fluidDesk.css";

interface Props {
  agent: Agent;
  root: string;
  entries: Entry[];
  plans: Plans;
  changes: Map<number, ChangedFile[]>;
  draft: string;
  inert: boolean;
}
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

export function FluidDesk(p: Props) {
  const { agent, entries, plans, changes, root } = p;
  const s = useAppState();
  const ws = workspaceFor(s, agent);
  const uid = agent.id + ":" + agent.session_id;
  const key = "observatory.fluidDesk." + uid;
  const [choice, pick] = useState(() => get(key));
  const [visitors, setVisitors] = useState(() => guests(s, key + ".guests", agent.id));
  const [fold, shrink] = useState(false);
  const [panel, setPanel] = useState<"invite" | "list" | "tune" | null>(null);
  const [query, find] = useState("");
  const [note, edit] = useState(() => get(key + ".note"));
  const [phone, portrait] = useState(false);
  const pins = usePins();
  const look = useLook();
  const held = Number(choice.split("-")[1]);
  const works = useMemo(() => collectWork(entries, plans, changes, held), [entries, plans, changes, held]);
  const shelf: Work[] = [];
  if (ws) shelf.push({ id: "workspace", title: ws.name, kind: "workspace" });
  for (const server of s.agentUrls[agent.id] ?? []) {
    const site = siteItem(server.url);
    if (site?.kind === "site" && !works.some((w) => w.url === site.url))
      shelf.push({ id: "server-" + site.url, kind: "site", title: new URL(site.url).host, url: site.url });
  }
  for (const id of visitors) if (s.agents[id] && !s.agents[id].archived) shelf.push({ id: "guest-" + id, kind: "guest", title: s.agents[id].name });
  // Keep pinned objects in reach even as old turns fall off the recent shelf.
  const items = [...shelf, ...works, notes];
  const preferred = ws?.plan.length && !works.some((w) => w.kind !== "reply") ? shelf[0] : undefined;
  const item = items.find((w) => w.id === choice) ?? preferred ?? initialWork(works) ?? initialWork(items) ?? notes;
  const guest = item.kind === "guest" ? s.agents[item.id.slice(6)] : null;
  const file = s.preview?.files[s.preview.active];
  const preview = file?.from === agent.id && (!s.preview?.dock || (s.preview.dock.workspace === ws?.id && s.preview.dock.size !== "away"));
  const [parked, park] = useState<string>();
  const showing = preview && parked !== file.path;
  useEffect(() => {
    if (!preview) park(undefined);
  }, [preview]);
  const set = (id: string) => {
    pick(id);
    keep(key, id);
  };
  function show(w: Work) {
    set(w.id);
    setPanel(null);
    shrink(false);
    park(file?.path);
  }
  useEffect(() => {
    if (!pins) return;
    pins.current = (e) => {
      const from = collectWork([e], plans, changes);
      const target = from.find((w) => w.kind === "reply") ?? initialWork(from);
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
    show({ id: "guest-" + id, title: s.agents[id].name, kind: "guest" });
  }
  function toggle(mode: typeof panel) {
    shrink(false);
    setPanel(panel === mode ? null : mode);
    find("");
  }
  const put = (text: string) => addToDraft(agent.id, text);
  const lift = useLift(() => {
    shrink(!fold);
    setPanel(null);
  });
  const plan = items.find((w) => w.kind === "workspace" || w.kind === "plan" || w.part?.block.kind === "checklist");
  const style = { "--fs-size": look.text + "px" } as CSSProperties;
  const latest = works.find((i) => i.kind === "reply");
  const other = items.filter((w) => w.id !== item.id && (w.kind !== "reply" || w === latest));
  const section = (w: Work) => w.title.toLowerCase().includes(query.toLowerCase()) || workTitle(w).toLowerCase().includes(query.toLowerCase());
  function body() {
    if (panel === "invite") return <FluidGuests self={agent} bring={bring} />;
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
    if (guest)
      return (
        <FluidGuest
          key={guest.id}
          self={uid}
          guest={guest}
          put={put}
          remove={() => {
            update(visitors.filter((i) => i !== guest.id));
            show(notes);
          }}
        />
      );
    if (item.kind === "picture" || item.kind === "movie") return <FluidMedia item={item} from={agent.id} root={root} put={put} />;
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
                openHere(item.url!, agent.id);
              }}
            >
              Open here
            </button>
            <button onClick={() => void openExternal(item.url!)}>Browser ↗</button>
            <button onClick={() => put("On " + item.url + ", ")}>Ask for an edit</button>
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
                  <button className="fs-room" key={id} onClick={() => goToThread(id)}>
                    {s.agents[id].name} ↗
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
                onClick={() => put("About “" + t.content + "”, ")}
              >
                <span>{t.status === "completed" ? "✓" : t.status === "in_progress" ? "◉" : "○"}</span>
                {t.content}
              </button>
            ))}
          </>
        )}
        {item.files && <TurnFiles files={item.files} root={root} />}
        {item.part && (
          <BlockHomeContext.Provider
            value={{
              id: uid + " " + item.id,
              from: agent.id,
              live: item.part.block.kind !== "do" || item.source === entries[entries.length - 1],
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
  const covering = panel === "list" || panel === "invite";
  return (
    <section className="fs-desk" data-small={look.shelf === "compact"} data-fold={fold} style={style} inert={p.inert} aria-label="Thread workspace">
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
            <button onClick={() => toggle("invite")} aria-pressed={panel === "invite"}>
              + Bring in
            </button>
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
        <strong>{covering ? (panel === "list" ? "All work" : "Other agents") : showing ? file.page?.title || file.path : item.title}</strong>
        {!covering &&
          (showing ? (
            <>
              {file.kind === "web" && <button onClick={() => portrait(!phone)}>{phone ? "Desktop" : "Phone"}</button>}
              <button onClick={() => park(file.path)}>Set aside</button>
            </>
          ) : (
            <>
              {preview && <button onClick={() => park(undefined)}>Preview</button>}
              <button onClick={() => set(choice === item.id ? "" : item.id)} title="Keep this work in front as replies arrive">
                {choice === item.id ? "Follow latest" : "Pin"}
              </button>
            </>
          ))}
      </div>
      <div className="fs-surface">
        {preview && (
          <div hidden={fold || !showing || covering} className={"fs-native" + (phone && file.kind === "web" ? " is-phone-width" : "")}>
            <PreviewCard agent={agent} browser={file.kind === "web"} />
          </div>
        )}
        {!fold && (
          <div key={covering ? panel : item.id} className="fs-material">
            {body()}
          </div>
        )}
      </div>
      {!fold && !covering && !showing && item.source && (
        <div className="fs-actions">
          <button onClick={() => put("About “" + item.title + "”, ")}>Discuss</button>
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
              <button key={o.name} onClick={() => put("Use " + o.name + ".")}>
                {o.letter || "Use"} · {o.name}
              </button>
            ))}
        </div>
      )}
      <FluidShelf from={agent.id} root={root} items={(fold ? [item, ...other] : other).slice(0, 16)} open={show} />
      <div className="fs-foot">
        <span>{fold ? "Pick work to reopen" : "Pull work forward or choose a piece"}</span>
        <LayoutSwitch />
      </div>
    </section>
  );
}
