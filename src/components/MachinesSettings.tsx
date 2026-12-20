// Settings › Machines: what this machine is called, and the other
// machines the switch offers (machines.tsx), each with its state, Edit and
// Remove, and a form that adds one and can Test it first. Each says when it
// was last looked at, with Check again (MachineChecked.tsx, S135). Learned from
// Orca's SSH target form and its "Add a target" steps (fill it in, Test,
// Save; no second entry for the same machine) and its machine name field
// (src/renderer/src/components/ssh-host-form/, docs/site/content/docs/ssh.mdx,
// src/renderer/src/components/machine-identity/MachineNameField.tsx).
// Above it in the Mac app, "This Mac" lets a phone connect (S74); in it,
// pairing with a machine (S76, PairMachine.tsx).
import { useState } from "react";
import { flash, useAppState } from "../nebula/store";
import { savePrefs } from "../nebula/theme";
import { checkMachine, editingAfterRemove, machineList, NAME_MAX, normalizeAddress, peersText, type MachineError, type Peer } from "../nebula/machines";
import { explain, isTrouble, stateLabel, type Probe } from "../nebula/machineHealth";
import { look, useHealth, useMachines, useWatch } from "../web/machineWatch";
import { CheckedLine } from "./MachineChecked";
import { MachineLoadLine } from "./MachineLoad";
import { IS_WEB } from "../web/platform";
import { HERE } from "../nebula/remote";
import { Group, More, Setting, TextSetting } from "./SettingsKit";
import { forgetPairing, PairMachine } from "./PairMachine";
import { ThisMacGroup } from "./SettingsThisMac";

/** Settings › Machines. The web build is served by the machine it shows,
 *  so it has no This Mac group. */
export function MachinesPane() {
  return (
    <>
      {!IS_WEB && <ThisMacGroup />}
      <MachinesSetting />
    </>
  );
}

export function MachinesSetting() {
  const { prefs } = useAppState();
  const machines = useMachines();
  const health = useHealth();
  // The Mac app's own list; a web page shows its server's --peer flags.
  const list = IS_WEB ? (machines?.peers ?? []) : machineList(prefs);
  useWatch(list);
  // The index being edited, "new" for Add machine, or null.
  const [editing, setEditing] = useState<number | "new" | null>(null);

  const save = (next: Peer[]) => void savePrefs({ ...prefs, machineList: next, machines: peersText(next) });
  const remove = (i: number) => {
    if (list[i].device) forgetPairing(list[i]);
    save(list.filter((_, j) => j !== i));
    // Keep an open form on the machine it was opened for.
    setEditing((e) => editingAfterRemove(e, i));
    flash(`Removed ${list[i].name}`);
  };

  return (
    <div id="settings-machines">
      <Group title="All machines">
        <Setting id="machine-name">
          <div className="setting-text">
            <label className="setting-label" htmlFor="set-machine-name">
              {"This machine's name"}
            </label>
            <span className="setting-hint">
              What the machine chips and the status bar call it.{" "}
              <More>
                When this machine runs{" "}
                <code>observatory serve</code> without <code>--name</code>, it&apos;s also the name it gives other machines.
              </More>
            </span>
            <MachineLoadLine machine={null} />
          </div>
          <TextSetting
            id="set-machine-name"
            value={prefs.machineName ?? ""}
            placeholder={IS_WEB ? (machines?.here ?? "") : "This Mac"}
            onCommit={(v) => void savePrefs({ ...prefs, machineName: v.slice(0, NAME_MAX).trim() || undefined })}
          />
        </Setting>
        <Setting id="machines" stack>
          <div className="setting-text">
            <span className="setting-label">Other machines</span>
            <span className="setting-hint">
              {IS_WEB ? (
                <>
                  On the web these come from this server&apos;s <code>--peer</code> flags (docs/SERVE.md).
                </>
              ) : (
                <>
                  Each one running <code>observatory serve</code> on your tailnet. Their projects and threads join yours.
                </>
              )}
            </span>
          </div>
          {list.length === 0 ? (
            <p className="setting-hint">No other machines yet.</p>
          ) : (
            <ul className="machine-list">
              {list.map((p, i) =>
                editing === i ? (
                  <li key={p.url}>
                    <MachineForm list={list} index={i} here={machines?.here} onSave={save} onClose={() => setEditing(null)} />
                  </li>
                ) : (
                  <MachineRow
                    key={p.url}
                    peer={p}
                    readOnly={IS_WEB}
                    onEdit={() => setEditing(i)}
                    onRemove={() => remove(i)}
                    health={health[p.url]}
                  />
                ),
              )}
            </ul>
          )}
          {!IS_WEB &&
            (editing === "new" ? (
              <MachineForm list={list} index={null} here={machines?.here} onSave={save} onClose={() => setEditing(null)} />
            ) : (
              <div className="setting-inline">
                <button className="btn btn-sm" onClick={() => setEditing("new")}>
                  Add machine
                </button>
              </div>
            ))}
        </Setting>
        {!IS_WEB && <PairMachine here={machines?.here} />}
        {!IS_WEB && (
          <Setting id="new-tasks-run-on">
            <div className="setting-text">
              <label className="setting-label" htmlFor="set-new-tasks-run-on">
                New tasks run on
              </label>
              <span className="setting-hint">
                Where a project&apos;s first task starts.{" "}
                <More>
                  After that, New task starts where the project&apos;s last task ran.
                  A machine that can&apos;t be reached, or doesn&apos;t have the project, is passed over.
                </More>
              </span>
            </div>
            <select
              id="set-new-tasks-run-on"
              className="setting-input"
              value={prefs.newTasksRunOn ?? ""}
              onChange={(e) => void savePrefs({ ...prefs, newTasksRunOn: e.target.value || undefined })}
            >
              <option value="">{list[0] ? `${list[0].name}, when it's connected` : "The first other machine"}</option>
              <option value={HERE}>This Mac</option>
              {list.slice(1).map((p) => (
                <option key={p.url} value={p.name}>
                  {p.name}
                </option>
              ))}
              {/* A machine since taken out of the list stays readable until changed. */}
              {prefs.newTasksRunOn && prefs.newTasksRunOn !== HERE && !list.some((p) => p.name === prefs.newTasksRunOn) && (
                <option value={prefs.newTasksRunOn}>{prefs.newTasksRunOn} (not in the list)</option>
              )}
            </select>
          </Setting>
        )}
      </Group>
    </div>
  );
}

function MachineRow({
  peer: p,
  health: h,
  readOnly,
  onEdit,
  onRemove,
}: {
  peer: Peer;
  health: ReturnType<typeof useHealth>[string] | undefined;
  readOnly: boolean;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const state = h?.state ?? "checking";
  const version = h?.probe?.state === "connected" ? h.probe.version : undefined;
  return (
    <li className="machine-row" title={explain(p.name, h)}>
      <i className={`machine-dot is-${state}`} aria-hidden />
      <span className="machine-row-text">
        <span className="machine-row-name">{p.name}</span>
        <span className="machine-row-url">
          {p.url}
          {p.device ? " · paired" : ""}
        </span>
        <CheckedLine health={h} urls={[p.url]} label={`Check ${p.name} again`} className="machine-row-checked" />
        {!IS_WEB && state === "connected" && <MachineLoadLine machine={p.name} />}
      </span>
      <span className={`machine-row-state${isTrouble(state) ? " is-trouble" : ""}`}>
        {stateLabel(state) || (version ? `connected · v${version}` : "connected")}
      </span>
      {!readOnly && (
        <>
          <button className="btn btn-sm" onClick={onEdit} aria-label={`Edit ${p.name}`}>
            Edit
          </button>
          <button className="btn btn-sm" onClick={onRemove} aria-label={`Remove ${p.name}`}>
            Remove
          </button>
        </>
      )}
    </li>
  );
}

/** What a Test found, in a line. */
function testLine(label: string, p: Probe): string {
  if (p.state !== "connected") return explain(label, { state: p.state, probe: p, busy: false });
  const what = p.version ? `Observatory ${p.version}` : "Observatory";
  return p.name ? `${label} answered: ${what}, calling itself ${p.name}.` : `${label} answered: ${what}.`;
}

/** Add a machine (index null) or change one: name, address, Test, Save. */
function MachineForm({
  list,
  index,
  here,
  onSave,
  onClose,
}: {
  list: Peer[];
  index: number | null;
  here?: string;
  onSave: (next: Peer[]) => void;
  onClose: () => void;
}) {
  const was = index === null ? undefined : list[index];
  const [name, setName] = useState(was?.name ?? "");
  const [url, setUrl] = useState(was?.url ?? "");
  const [error, setError] = useState<MachineError | null>(null);
  const [test, setTest] = useState<{ busy: boolean; probe?: Probe; url?: string } | null>(null);

  const runTest = async () => {
    const at = normalizeAddress(url);
    const checked = checkMachine({ name: name || "x", url }, [], null);
    if ("error" in checked && checked.error.field === "url") return setError(checked.error);
    setError(null);
    setTest({ busy: true, url: at });
    const probe = await look(at);
    setTest({ busy: false, probe, url: at });
    // A new machine with no name yet takes the one it gives itself.
    if (probe.state === "connected" && probe.name && !name.trim()) setName(probe.name);
  };

  const submit = () => {
    const r = checkMachine({ name, url }, list, index, here);
    if ("error" in r) return setError(r.error);
    // A paired machine keeps its pairing while its address stays; at a new
    // address the token filed under the old one is no use, so it goes.
    const kept = was?.device && was.url === r.peer.url ? { ...r.peer, device: was.device } : r.peer;
    if (was?.device && was.url !== r.peer.url) forgetPairing(was);
    const next = index === null ? [...list, kept] : list.map((p, i) => (i === index ? kept : p));
    onSave(next);
    flash(index === null ? `Added ${r.peer.name}` : `Saved ${r.peer.name}`);
    onClose();
  };

  const keys = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      submit();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    }
  };
  const shown = test?.probe && test.url === normalizeAddress(url) ? test.probe : undefined;

  return (
    <div className="machine-form" role="group" aria-label={was ? `Edit ${was.name}` : "Add machine"}>
      <label htmlFor="machine-form-name">Name</label>
      <input
        id="machine-form-name"
        className="setting-input"
        value={name}
        placeholder="pc"
        maxLength={NAME_MAX}
        spellCheck={false}
        autoFocus
        aria-invalid={error?.field === "name"}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={keys}
      />
      {error?.field === "name" && <p className="machine-form-error">{error.text}</p>}
      <label htmlFor="machine-form-url">Address</label>
      <input
        id="machine-form-url"
        className="setting-input"
        value={url}
        placeholder="https://pc.example.ts.net:7443"
        spellCheck={false}
        autoCapitalize="off"
        aria-invalid={error?.field === "url"}
        onChange={(e) => setUrl(e.target.value)}
        onKeyDown={keys}
      />
      {error?.field === "url" && <p className="machine-form-error">{error.text}</p>}
      <div className="machine-form-actions">
        <button className="btn btn-sm" disabled={test?.busy || !url.trim()} onClick={() => void runTest()}>
          {test?.busy ? "Testing…" : "Test"}
        </button>
        <span
          className={`machine-form-result${shown ? (shown.state === "connected" ? " is-ok" : " is-trouble") : ""}`}
          role="status"
        >
          {test?.busy ? `Asking ${normalizeAddress(url)}/alive…` : shown ? testLine(name.trim() || "It", shown) : ""}
        </span>
        <button className="btn btn-sm" onClick={onClose}>
          Cancel
        </button>
        <button className="btn btn-sm btn-primary" onClick={submit}>
          {was ? "Save" : "Add"}
        </button>
      </div>
    </div>
  );
}
