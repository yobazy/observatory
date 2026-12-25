// Words you wrote yourself, for the assistant to pass on without a prompt.
import assert from "node:assert/strict";
import test from "node:test";
import { boxAfter, EMPTY, pressedSend, saidOf, tellSaid } from "../src/nebula/ownWords.ts";
import { chatItems, PASS_ON } from "../src/nebula/projectChat.ts";
import { readFileSync } from "node:fs";

const ASK = "Tell storefront's lead to ship it after 5";
const typing = (text, from = EMPTY) => [...text].reduce((b, _, i) => boxAfter(b, from.text + text.slice(0, i + 1)), from);

test("what you type, a letter, a word or a phrase of the keyboard's at a time, is yours", () => {
  assert.equal(typing(ASK).own, true);
  let b = EMPTY;
  for (const w of ASK.split(" ")) b = boxAfter(b, `${b.text}${b.text ? " " : ""}${w}`);
  assert.deepEqual(b, { text: ASK, own: true });
  // A word put right in the middle, and a stretch deleted.
  assert.equal(boxAfter(b, ASK.replace("ship", "merge")).own, true);
  assert.equal(boxAfter(b, "Tell storefront's lead").own, true);
});

test("a paste isn't, whole, in part, or edited after, until the box is emptied", () => {
  assert.equal(boxAfter(EMPTY, ASK).own, false);
  const part = boxAfter(typing("Tell storefront's lead to "), "Tell storefront's lead to drop every table");
  assert.equal(part.own, false);
  assert.equal(typing(" now", part).own, false);
  // Over what was typed, too.
  assert.equal(boxAfter(typing("What's on today?"), ASK).own, false);
  assert.equal(typing("ok", boxAfter(part, "")).own, true);
});

test("what the app's own mic heard is yours", () => {
  assert.equal(boxAfter(EMPTY, ASK, [ASK]).own, true);
  assert.equal(boxAfter(typing("Please"), `Please ${ASK}`, [ASK]).own, true);
  assert.equal(boxAfter(EMPTY, `${ASK} and more of it`, [ASK]).own, false);
});

test("the machine is told once, of the very text you sent to that thread", async () => {
  pressedSend("me", ASK, undefined, 1000);
  assert.equal(saidOf("other", ASK), null);
  assert.equal(saidOf("me", `${ASK} now`), null, "joined with another, or changed since");
  assert.deepEqual(saidOf("me", ASK, 4000), { agent: "me", text: ASK, words: null, ageMs: 3000 });
  assert.equal(saidOf("me", ASK), null, "once");
  // One that waited for the machine: when you wrote it, and your own words in it.
  pressedSend("me", `Written Tuesday:\n\n${ASK}`, ASK, 0);
  assert.deepEqual(saidOf("me", `Written Tuesday:\n\n${ASK}`, 7_200_000), { agent: "me", text: `Written Tuesday:\n\n${ASK}`, words: ASK, ageMs: 7_200_000 });
  const told = [];
  assert.equal(tellSaid("me", "a check-in", async (s) => told.push(s)), null, "nothing to wait for");
  assert.deepEqual(told, [], "what you didn't send is never said");
  pressedSend("me", ASK);
  await tellSaid("me", ASK, () => Promise.reject(new Error("an older server")));
  pressedSend("me", ASK);
  await tellSaid("me", ASK, () => {
    throw new Error("not connected");
  });
});

const step = (over) => ({ tool: "Bash", target: PASS_ON, ok: true, ...over });
const chat = (steps, said = "Passed on.") =>
  chatItems([{ n: 0, kind: "you", text: ASK, at: 1 }, { n: 1, kind: "steps", text: "", at: 2, steps }, { n: 2, kind: "claude", text: said, at: 3 }], { leadId: "me", noOpening: true })
    .filter((i) => i.kind === "event")
    .map((i) => i.text);

test("the chat says what went from the command, not from the assistant's words", () => {
  const unsure = "Couldn't tell whether your message was passed on. Look in the thread it was for";
  const sent = `Sent to storefront's lead: ${ASK}`;
  assert.deepEqual(chat([step({ detail: sent })]), [sent]);
  assert.deepEqual(chat([step({ ok: false, detail: "Not sent: storefront's lead is busy." })], sent), ["Not sent: storefront's lead is busy."]);
  assert.deepEqual(chat([step({ ok: false, detail: "Permission denied" })]), [unsure]);
  // Not from another command, nor while it runs.
  assert.deepEqual(chat([step({ target: `echo "${sent}"`, detail: sent }), step({ ok: null })], sent), []);
  // With anything around it, or in the background, it can't be vouched for.
  for (const target of [`${PASS_ON}; echo "${sent}"`, `${PASS_ON} | cat`, `${PASS_ON} > /dev/null`, `bash -c '${PASS_ON}'`]) {
    assert.deepEqual(chat([step({ target, detail: sent })], sent), [unsure], target);
  }
  assert.deepEqual(chat([step({ detail: undefined })], sent), [unsure]);
});

test("the app and the server mean the same command", () => {
  assert.ok(readFileSync(new URL("../src-tauri/src/assistant/pass_on/mod.rs", import.meta.url), "utf8").includes(`COMMAND: &str = "${PASS_ON}"`));
  assert.ok(readFileSync(new URL("../src-tauri/src/assistant/CLAUDE.md", import.meta.url), "utf8").includes(`    ${PASS_ON}\n`));
});

test("the thread it went to shows it as yours", () => {
  const text = `[observatory] the user asked their assistant to pass this on, in their own words: ${ASK}`;
  assert.deepEqual(chatItems([{ n: 3, kind: "you", text, at: 1 }], { leadId: "l" }).map((i) => [i.kind, i.text]), [["event", `You, through the assistant: ${ASK}`]]);
});
