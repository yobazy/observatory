// The conversation index's two faces: the offer, where you'd use it (the
// sidebar's filter and ⌘K's Search conversations), and its rows in Settings ›
// Privacy, one per machine. Asking first is Orca's "Enable session search".
import { useState } from "react";
import { answerOffer, setIndex, useIndexes } from "../nebula/convoIndex";
import { indexLine } from "../nebula/convoSearch";
import { flash, useAppState } from "../nebula/store";
import { IS_WEB } from "../web/platform";
import { Group, More, Setting, Switch } from "./SettingsKit";
import "../convoIndex.css";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** What a machine is called here; "" is this one. */
const nameOf = (key: string) => key || (IS_WEB ? "This machine" : "This Mac");

/** "This Mac and linux". */
function listed(names: string[]): string {
  return names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** Asks once whether to index your conversations, then says how far it is. */
export function IndexOffer({ refocus }: { refocus?: () => void }) {
  const indexes = useIndexes();
  const { prefs } = useAppState();
  const [busy, setBusy] = useState(false);
  // This machine's is "", so it comes first.
  const keys = Object.keys(indexes).filter((k) => indexes[k]).sort();
  const building = keys.filter((k) => indexes[k]?.building);
  if (building.length)
    return (
      <div className="index-offer is-building" role="status">
        {building.map((k) => (
          <span key={k}>
            {nameOf(k)}: {indexLine(indexes[k])}
          </span>
        ))}
      </div>
    );
  if (prefs.searchIndexAsked || !keys.length || keys.some((k) => indexes[k]?.on)) return null;
  const answer = (yes: boolean) => {
    setBusy(true);
    answerOffer(yes)
      .catch((e) => flash(`Couldn't turn on conversation search: ${errText(e)}`))
      .finally(() => setBusy(false));
    refocus?.();
  };
  return (
    <div className="index-offer" role="group" aria-label="Index your conversations">
      <strong>Find threads by what was said in them?</strong>
      <span>
        Observatory would index your prompts and the agents' replies on {listed(keys.map(nameOf))}. Each index stays on its
        machine. Turn it off in Settings › Privacy.
      </span>
      <span className="index-offer-actions">
        <button className="btn btn-sm btn-primary" disabled={busy} onClick={() => answer(true)}>
          Index my conversations
        </button>
        <button className="btn btn-sm" disabled={busy} onClick={() => answer(false)}>
          Not now
        </button>
      </span>
    </div>
  );
}

/** Settings › Privacy › Conversation search. */
export function ConvoIndexSettings() {
  const indexes = useIndexes();
  const { hubs } = useAppState();
  const keys = ["", ...Object.keys(hubs)];
  const set = (key: string, on: boolean) =>
    void setIndex(key || null, on).catch((e) => flash(`Couldn't turn the index ${on ? "on" : "off"} on ${nameOf(key)}: ${errText(e)}`));
  return (
    <Group title="Conversation search">
      <Setting id="convo-index" stack>
        <div className="setting-text">
          <span className="setting-label">Index my conversations</span>
          <span className="setting-hint">
            So the sidebar's filter and <kbd>⌘K</kbd> find what your threads said. Kept on each machine, never sent.{" "}
            <More>
              It holds your prompts and the agents' replies from Claude Code and Codex, as written, so anything secret you
              typed is in it too; never tool output. Only your user account can read the file. Off deletes it; the
              conversations stay.
            </More>
          </span>
        </div>
        <ul className="index-machines">
          {keys.map((k) => {
            const s = indexes[k] ?? null;
            return (
              <li key={k}>
                <label htmlFor={`set-index-${k}`}>{nameOf(k)}</label>
                <span className="setting-hint" id={`set-index-hint-${k}`}>
                  {k in indexes ? indexLine(s) : "Checking…"}
                </span>
                {s && <Switch id={`set-index-${k}`} on={s.on} describedBy={`set-index-hint-${k}`} onChange={(on) => set(k, on)} />}
              </li>
            );
          })}
        </ul>
      </Setting>
    </Group>
  );
}
