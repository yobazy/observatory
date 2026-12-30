import { test } from "node:test";
import assert from "node:assert/strict";
import { dockSize, itemOfPreview, readItems, redocked, setItem, siteItem } from "../src/nebula/workspaceItems.ts";
import { workspacesIn, ungrouped, putBack } from "../src/nebula/workspaces.ts";

const ws = { id: "room", machine: "pc", repo: "/dev/app", threads: ["a"], name: "Landing page", plan: [], at: 1 };
const page = siteItem("https://example.org");
const photo = { kind: "file", path: "/dev/app/lake.png", machine: "pc" };

test("only explicit http(s) locations can be kept, not credentials, browser handles or empty tabs", () => {
  for (const url of ["data:text/html,x", "file:///etc/hosts", "https://user:secret@example.com", "javascript:x", "https://", ""]) assert.equal(siteItem(url), null);
  assert.equal(itemOfPreview({ kind: "web", path: "internal", page: {} }), null);
  assert.deepEqual(itemOfPreview({ kind: "web", page: { url: "https://example.org/", target: "https://old/", title: "old" } }), page);
  assert.equal(itemOfPreview({ kind: "image", path: "relative.png" }), null);
});

test("a workspace file stays on the exact machine including local vs remote", () => {
  const local = itemOfPreview({ path: photo.path, kind: "image" });
  assert.deepEqual(readItems([photo, local, { ...photo, machine: "backup" }], "pc"), [photo]);
  assert.deepEqual(readItems([local, photo], null), [local]);
  assert.deepEqual(setItem([ws], ws.id, local, true, 8), [ws]);
});

test("read only valid fields and deduplicate after normalizing links", () => {
  const dirty = [false, null, 2, {}, { kind: "site", url: "blob:abc" }, { ...photo, extra: "junk" }, page, siteItem("https://EXAMPLE.org/")];
  assert.deepEqual(workspacesIn({ workspaces: [{ ...ws, items: dirty }] })[0].items, [photo, page]);
  assert.deepEqual(workspacesIn({ workspaces: [ws] }), [ws]);
});

test("keep, reload, undo ungrouping and remove preserve the conversation and plan", () => {
  const saved = setItem(setItem([ws], ws.id, photo, true, 3), ws.id, page, true, 4);
  assert.equal(setItem(saved, ws.id, page, true, 6), saved);
  const [reloaded] = workspacesIn(JSON.parse(JSON.stringify({ workspaces: saved })));
  assert.deepEqual(reloaded.items, [photo, page]);
  assert.deepEqual(putBack(ungrouped(saved, ws.id), reloaded), saved);
  assert.deepEqual(setItem(saved, ws.id, photo, false, 7), [{ ...ws, at: 7, items: [page] }]);
});

test("a preview yields to the plan or another workspace and recovers its size on return", () => {
  const dock = { workspace: ws.id, size: "wide" };
  assert.equal(dockSize(undefined, undefined, false), null);
  assert.equal(dockSize(undefined, ws.id, false), "side");
  assert.equal(dockSize(dock, ws.id, true), "away");
  assert.equal(dockSize(dock, "elsewhere", false), "away");
  assert.equal(dockSize(dock, undefined, false), "away");
  assert.equal(dockSize(dock, ws.id, false), "wide");
  assert.equal(dockSize({ ...dock, size: "away" }, ws.id, false), "away");
});

test("a docked preview follows the open thread to another workspace, and shows by itself when it's in none", () => {
  const dock = { workspace: ws.id, size: "wide" };
  assert.deepEqual(redocked(dock, ws.id, "other"), { workspace: "other", size: "wide" });
  assert.equal(redocked(dock, ws.id, undefined), undefined);
  assert.equal(redocked(dock, ws.id, ws.id), dock);
  // Docked in a workspace the thread wasn't in: left for when you go back there.
  assert.equal(redocked(dock, "elsewhere", undefined), dock);
});

test("a projectless sample chat keeps the user's messages and never inherits a project transcript", async () => {
  const { demoChat, mockTyped } = await import("../src/nebula/mockArrival.ts");
  const state = {
    projects: { p: { repo_path: "/home/demo/.local/share/observatory/chats" } },
    worktrees: { w: { project_id: "p" } },
    agents: { chat: { worktree_id: "w", recent_prompts: [{ text: "First idea", submitted_at: 1000 }] } },
  };
  assert.equal(demoChat(state, "chat").entries[0].text, "First idea");
  mockTyped("chat", "Second idea");
  mockTyped("chat", "\r");
  const turns = () => demoChat(state, "chat").entries.filter((e) => e.kind === "you").map((e) => e.text);
  assert.deepEqual(turns(), ["First idea", "Second idea"]);
  assert.deepEqual(turns(), ["First idea", "Second idea"]);
  state.projects.p.repo_path = "/home/demo/storefront";
  assert.equal(demoChat(state, "chat"), null);
});
