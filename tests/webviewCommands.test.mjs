// The in-app browser and mockups lay a second webview over the main window,
// and Tauri then refuses a command that asks for a `WebviewWindow`.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const src = new URL('../src-tauri/src/', import.meta.url);
// A picture for a comment, asked for only by a window without the browser (HtmlView.tsx).
const WITHOUT_BROWSER = ['pick_shot'];

test('no command the main window calls asks for a WebviewWindow', () => {
  const bad = readdirSync(src, { recursive: true })
    .filter((f) => f.endsWith('.rs'))
    .flatMap((f) => [...readFileSync(new URL(f, src), 'utf8').matchAll(/#\[tauri::command[^\]]*\]\s*(?:#\[[^\]]*\]\s*)*pub(?:\([^)]*\))? (?:async )?fn (\w+)(?:<[^>]*>)?\s*\(([^{]*?)\)\s*(?:->|\{)/g)])
    .filter(([, name, args]) => /\bWebviewWindow\b/.test(args) && !WITHOUT_BROWSER.includes(name))
    .map(([, name]) => name);
  assert.deepEqual(bad, []);
});
