// Settings › Shortcuts › ⌘K commands (S143): whether ⌘K asks a local
// model what you meant when its parser finds no command (off until you say),
// where that model is, and a Test that asks it "open the matrix" and says what came
// back and how long it took. Kept in desktop prefs as `intentModel`.
import { useState } from "react";
import { askModel, MODEL_DEFAULT, modelSettings, ready, type ModelAnswer, type ModelSettings } from "../nebula/intentModel";
import { intentWorld } from "../nebula/intentWorld";
import { getState, useAppState } from "../nebula/store";
import { savePrefs } from "../nebula/theme";
import { modelDeps } from "./PaletteDo";
import { Group, More, Setting, Switch, TextSetting } from "./SettingsKit";

const TEST_TEXT = "open the matrix";

/** What a Test found, in a line. */
function testLine(a: ModelAnswer): string {
  const took = `${(a.ms / 1000).toFixed(1)} s`;
  if (a.kind === "guess") {
    const lines = a.intent.kind === "do" ? [a.intent.line] : a.intent.options.map((o) => o.line);
    return `${a.call} → ${lines.join(" · ")}, in ${took}`;
  }
  if (a.kind === "nothing") return `${a.call}: no command in that, in ${took}`;
  return `No answer (${a.why}), after ${took}`;
}

export function DoCommands() {
  const { prefs } = useAppState();
  const settings = modelSettings(prefs);
  const save = (change: Partial<ModelSettings>) => void savePrefs({ ...prefs, intentModel: { ...prefs.intentModel, ...change } });
  const [test, setTest] = useState<{ busy: boolean; answer?: ModelAnswer } | null>(null);
  const runTest = async () => {
    setTest({ busy: true });
    const answer = await askModel(TEST_TEXT, intentWorld(getState()), settings, modelDeps);
    setTest({ busy: false, answer });
  };
  return (
    <Group title="⌘K commands">
      <Setting id="do-model">
        <div className="setting-text">
          <label className="setting-label" htmlFor="set-do-model">
            Read commands with a local model
          </label>
          <span className="setting-hint" id="set-do-model-hint">
            When ⌘K finds no command in what you typed, a model reads it and offers a guess.{" "}
            <More>The guess shows as a Do row. What you typed goes only to the endpoint you enter, with your project and thread names. Nothing is sent when this is off.</More>
          </span>
        </div>
        <Switch id="set-do-model" on={settings.on} describedBy="set-do-model-hint" onChange={(on) => save({ on })} />
      </Setting>
      {settings.on && (
        <>
          <Setting id="do-endpoint" sub>
            <div className="setting-text">
              <label className="setting-label" htmlFor="set-do-endpoint">
                Endpoint
              </label>
              <span className="setting-hint" id="set-do-endpoint-hint">
                {ready(settings) ? "" : "Needed: nothing is sent until you enter it. "}
                The address and port Ollama listens on, or any OpenAI-compatible server.
              </span>
            </div>
            <TextSetting
              id="set-do-endpoint"
              value={prefs.intentModel?.endpoint ?? ""}
              placeholder="Enter an address"
              describedBy="set-do-endpoint-hint"
              onCommit={(endpoint) => save({ endpoint: endpoint || undefined })}
            />
          </Setting>
          <Setting id="do-model-name" sub>
            <div className="setting-text">
              <label className="setting-label" htmlFor="set-do-model-name">
                Model
              </label>
              <span className="setting-hint">One that calls tools. Its answers are marked “Guessed” with its name.</span>
            </div>
            <TextSetting
              id="set-do-model-name"
              value={prefs.intentModel?.model ?? ""}
              placeholder={MODEL_DEFAULT.model}
              onCommit={(model) => save({ model: model || undefined })}
            />
          </Setting>
          <Setting id="do-test" sub>
            <div className="setting-text">
              <span className="setting-label">Test the model</span>
              <span className="setting-hint">
                Asks it “{TEST_TEXT}” and says what came back and how long it took.{" "}
                <More>The first ask after a while loads the model.</More>
              </span>
            </div>
            <span className="do-test">
              <button type="button" className="btn btn-sm" disabled={test?.busy || !ready(settings)} onClick={() => void runTest()}>
                {test?.busy ? "Asking…" : "Test"}
              </button>
              {test?.answer && (
                <span className={`do-test-result${test.answer.kind === "guess" ? " is-ok" : " is-trouble"}`} role="status">
                  {testLine(test.answer)}
                </span>
              )}
            </span>
          </Setting>
        </>
      )}
    </Group>
  );
}
