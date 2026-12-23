// Settings › Assistant (S97): where it lives, or Off, and how it's doing
// there. Each machine's prefs say whether its serve keeps the assistant, so
// a pick turns it on in one and off in the others, as the phone's does.
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ASSISTANT_NAME, assistantWhere } from "../nebula/assistantHere";
import { sameHome, type Home } from "../nebula/assistantMove";
import { assistantLine, STARTS_HERE } from "../nebula/assistantStatus";
import { homeNow, keepOn, moveTo, restartAssistant, useAssistantKnown, useAssistantWatch } from "../nebula/assistantSync";
import { serveHere, servesHere } from "../nebula/serveHere";
import { modelWord } from "../nebula/inspectorThread";
import { retryHub } from "../nebula/hubs";
import { openLeadChat } from "../nebula/leadCalls";
import { ASSISTANT_PET } from "../nebula/leadChat";
import { machineList } from "../nebula/machines";
import { isConnecting, notHere } from "../nebula/reach";
import { flash, openSettings, useAppState } from "../nebula/store";
import { LeadAvatar } from "./LeadAvatar";
import { Group, More, Setting } from "./SettingsKit";
import "./settingsAssistant.css";

/** This machine among the choices. */
const HERE = "This Mac";
const OFF = "Off";

export function AssistantSettings() {
  const s = useAppState();
  const { prefs, hubs } = s;
  const at = assistantWhere(s);
  const machines = machineList(prefs).map((p) => p.name);
  const up = machines.filter((m) => hubs[m]?.state === "connected");
  const { statuses, left, lost } = useAssistantKnown();
  const [busy, setBusy] = useState<string | null>(null);
  useAssistantWatch(5);

  // What each machine says of itself, over what this one was last told.
  const on = prefs.assistantOn ? HERE : (machines.find((m) => statuses[m]?.on) ?? (at.machine && statuses[at.machine]?.on === false ? OFF : at.machine) ?? (at.state === "off" ? OFF : (machines.find((m) => m.toLowerCase() === prefs.assistantHome?.toLowerCase()) ?? OFF)));

  const offline = (m: string) => m !== HERE && m !== OFF && !up.includes(m);
  const homeOf = (x: string): Home => (x === OFF ? "off" : x === HERE ? "here" : { machine: x });
  // Asked before its old home is told to stop: here it needs this Mac's server.
  const group = useRef<HTMLDivElement>(null);
  const focusHome = () => void requestAnimationFrame(() => group.current?.querySelector<HTMLElement>("[aria-checked=true]")?.focus());
  const [unserved, setUnserved] = useState(false);
  const pick = async (to: string, serve = false) => {
    // The one it's on already, clicked, puts right prefs that say otherwise.
    if (busy || offline(to) || (to === on && sameHome(homeOf(to), homeNow()))) return;
    setBusy(to);
    setUnserved(false);
    if (to === HERE) {
      try {
        if (serve) await serveHere();
        else if ((await servesHere()) === false) return setUnserved(true), setBusy(null);
      } catch (e) {
        flash(`Couldn't serve from this Mac, so it stays where it is: ${e instanceof Error ? e.message : String(e)}`, 8000);
        return setBusy(null);
      }
    }
    await moveTo(homeOf(on), homeOf(to), (h) => (h === "off" ? "off" : h === "here" ? "on this Mac" : `on ${h.machine}`)).finally(() => setBusy(null));
    // Its button went with the question it answered.
    if (serve) focusHome();
  };

  // Whether this Mac's server is up, while it's to run here and hasn't come.
  const waits = on === HERE && !at.agent;
  const [served, setServed] = useState<boolean | null>(null);
  useEffect(() => {
    if (!waits) return;
    let live = true;
    const look = () => void servesHere().then((x) => live && setServed(x));
    look();
    const t = setInterval(look, 5000);
    return () => ((live = false), clearInterval(t));
  }, [waits, busy]);

  const away = at.state === "away" ? at.machine : offline(on) ? on : null;
  // Turned off while a machine was away: it may still run there.
  const unheard = on === OFF ? left : [];
  const line =
    unheard.length
      ? { text: `Off here. ${unheard.join(" and ")} can't be reached, so it may still run there until it hears`, tone: "bad" as const }
      : on === OFF
      ? { text: "Off. Questions go to the top lead, when it runs", tone: "wait" as const }
      : on === HERE && !at.agent
        ? { text: served === false ? STARTS_HERE : "Starting on this Mac. If it doesn't come up, look at its server in Machines", tone: "wait" as const }
        : away && isConnecting(hubs[away]) ? { text: notHere(away, hubs[away]), tone: "wait" as const } : assistantLine({ thread: at.state === "on" ? at.agent.status : null, away, status: statuses[on] });
  const agent = at.agent;
  // The arrows move between the choices; Space or Enter picks, as a pick moves it at once.
  const arrows = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const all = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
    all[(all.indexOf(document.activeElement as HTMLButtonElement) + step + all.length) % all.length]?.focus();
  };

  return (
    <Group>
      <Setting id="assistant-home" stack>
        <div className="setting-text">
          <span className="setting-label" id="assistant-home-label">
            Where the assistant lives
          </span>
          <span className="setting-hint">
            Answers quick questions about every project, from the pet, Quick entry and the phone. The top lead, All projects in the
            sidebar, is the one that keeps notes and plans with you.{" "}
            <More>
              The assistant keeps its answers short and starts longer work as a task of its own, so it's free for the next question. Pick a machine
              that stays on, and the phone can reach it while this Mac sleeps. Moved, it starts a new
              chat there; the old one stays on the machine it was on. A new chat starts on the Claude model set in Agents on that machine, or
              Sonnet when none is.
            </More>
          </span>
        </div>
        <div className="setting-inline">
          <div className="segmented segmented-sm" ref={group} role="radiogroup" aria-labelledby="assistant-home-label" aria-busy={!!busy} onKeyDown={arrows}>
            {[...machines, HERE, OFF].map((m) => (
              <button key={m} type="button" role="radio" aria-checked={on === m} tabIndex={on === m ? 0 : -1} className={on === m ? "is-on" : ""} disabled={offline(m) && on !== m} aria-disabled={!!busy || undefined} title={offline(m) ? `${m} can't be reached now` : undefined} onClick={() => void pick(m)}>
                {m}
              </button>
            ))}
          </div>
        </div>
        <div className="assistant-now">
          <LeadAvatar pet={ASSISTANT_PET} size={32} />
          <span className="assistant-now-text">
            <b>{ASSISTANT_NAME}</b>
            <span role="status" className={`is-${line.tone}`}>
              {busy ? "Moving it…" : line.text}
              {!busy && line.tone === "ok" && agent?.model ? ` · ${modelWord(agent.model)}` : ""}
            </span>
          </span>
          {away && (
            <button type="button" className="btn btn-sm" onClick={() => retryHub(away)}>
              Check again
            </button>
          )}
          {unheard.length === 1 && !busy && (
            <button type="button" className="btn btn-sm" onClick={() => void keepOn(unheard[0]).then(focusHome)} title={`Leave it on ${unheard[0]}`}>
              Undo
            </button>
          )}
          {(away || (on === HERE && at.state !== "on")) && (
            <button type="button" className="btn btn-sm" onClick={() => openSettings({ tab: "Machines" })}>
              Machines
            </button>
          )}
          {agent && on !== OFF && (
            <>
              {at.state === "on" && (
                <button type="button" className="btn btn-sm" onClick={() => void restartAssistant(agent.id)} title="Start its session again, with its conversation">
                  Restart
                </button>
              )}
              <button type="button" className="btn btn-sm" onClick={() => openLeadChat(agent.id)}>
                Open its chat
              </button>
            </>
          )}
        </div>
        {unserved && (
          <div className="assistant-ask" role="status" onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), setUnserved(false), group.current?.querySelector<HTMLElement>("[aria-checked=true]")?.focus())}>
            <span>This Mac's server is off. It runs the assistant, and lets your phone reach this Mac.</span>
            <div>
            <button type="button" autoFocus className="btn btn-sm btn-primary" onClick={() => void pick(HERE, true)}>
              {on === OFF ? "Turn it on" : "Turn it on and move"}
            </button>
            <button type="button" className="btn btn-sm" onClick={() => setUnserved(false)}>
              Not now
            </button>
            </div>
          </div>
        )}
        {lost && (
          <p className="assistant-left" role="status">
            {lost} couldn't be told that it keeps the assistant, so it may not be running. It's told once it's back.
          </p>
        )}
        {left.length > 0 && !unheard.length && !left.includes(on) && (
          <p className="assistant-left" role="status">
            {left.join(" and ")} couldn't be told, so it may still run there. It's told once it's back.
          </p>
        )}
      </Setting>
    </Group>
  );
}
