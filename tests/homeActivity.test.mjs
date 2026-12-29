import test from "node:test";
import assert from "node:assert/strict";
import { homeActivity } from "../src/nebula/homeActivity.ts";

const day = 86400000, now = 15 * day;
const thread = (id, status = "finished", age = 0) => ({ id, status, status_changed_at: now - age });
const item = (...threads) => ({ threads });
const read = (items, waiting = [], grouped = []) =>
  homeActivity(items, new Set(waiting), new Set(grouped), (a) => a.error, now);

test("Home shows each running item once, leaving workspace activity to its plan and decisions to their list", () => {
  const active = thread("active", "running");
  const { running, finished, shown } = read([
    item(thread("builder"), active),
    item(thread("project", "running"), thread("review")),
    item(thread("checking", "running"), thread("asking", "needs_feedback")),
    item(thread("question")),
  ], ["asking", "question"], ["review"]);
  assert.deepEqual(running, [active]);
  assert.deepEqual(finished, []);
  assert.ok(shown.has("builder") && shown.has("active") && shown.has("review"));
});

test("Only recent results appear, newest first, including finished work in an active workspace", () => {
  const week = thread("week", "finished", 7 * day);
  const current = thread("latest");
  const { finished } = read([
    item(week), item(thread("old", "finished", 7 * day + 1)),
    item(thread("first", "finished", day), current),
    item({ ...thread("hidden"), archived: true }),
    item(thread("stopped", "terminated")), item({ ...thread("failed"), error: true }),
    item(thread("done", "finished", day), thread("offline", "disconnected")),
  ], [], ["latest"]);
  assert.deepEqual(finished, [current, week]);
});
