import test from 'node:test';
import assert from 'node:assert/strict';
import { enabledKinds, launchSetting, settingsThere } from '../src/nebula/harnesses.ts';

test("a task on another machine is offered the agents that are on only there, with that machine's model", () => {
  const here = { codex_enabled: true, codex_model: 'gpt-6', opencode_enabled: false, opencode_model: 'default' };
  const there = { codex_enabled: true, codex_model: 'other', opencode_enabled: true, opencode_model: 'ollama/qwen3:8b' };
  const s = settingsThere(here, there);
  assert.deepEqual(enabledKinds(s), ['claude', 'codex', 'open_code']);
  assert.equal(launchSetting(s, 'open_code', 'model'), 'ollama/qwen3:8b');
  // One that's on here keeps this machine's model.
  assert.equal(launchSetting(s, 'codex', 'model'), 'gpt-6');
  assert.equal(here.opencode_enabled, false);
});

test('Claude Code turned off here is still offered where it is on', () => {
  assert.deepEqual(enabledKinds(settingsThere({ claude_enabled: false }, {})), ['claude']);
});

test("until the other machine's settings are read, this one's stand", () => {
  const here = { codex_enabled: true };
  assert.equal(settingsThere(here, null), here);
});
