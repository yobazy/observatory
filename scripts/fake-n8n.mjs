#!/usr/bin/env node
// A fake n8n for the sandbox (S145): its public API (`/api/v1`) answered
// from the recorded fixtures in src-tauri/src/n8n/fixtures, so Settings ›
// n8n and the Pipelines page can be tried with no n8n running. It checks
// the key like n8n does (`X-N8N-API-KEY`, `test-key` unless --key says
// otherwise) and answers in a mode, to show each health state:
//
//   node scripts/fake-n8n.mjs [--port 5679] [--key test-key] [--mode ok|bad-key|down|html] [--fixed]
//
//   ok       the fixtures (default)
//   bad-key  401 to everything, as for a revoked key
//   down     the connection dropped, as for a stopped n8n
//   html     a 200 web page, as a proxy's error page in n8n's place
//
// Switch modes while it runs: `curl -X POST localhost:5679/__fake/mode?to=down`.
// Make a workflow fail, then recover (S146), each run stamped now:
//   curl -X POST 'localhost:5679/__fake/fail?workflow=wf3&times=3&node=Store&error=relation%20missing'
//   curl -X POST 'localhost:5679/__fake/succeed?workflow=wf3'
// Run times are moved so the newest started 6 minutes ago, unless --fixed.
//
// Acting on it (S147), as n8n 3.6.4 answers:
//   POST /executions/{id}/retry   a new run with retryOf, running a few
//                                 seconds (--run-ms, 6000) then a success
//   POST /workflows/{id}/run      400 without runData and destinationNode,
//                                 409 for a workflow flagged webhookOnly,
//                                 else {executionId} of a new run
//   POST /workflows/{id}/publish  (and unpublish) 404 for one flagged v1, so
//                                 the client falls back to activate/deactivate;
//                                 400 turning on one flagged noTrigger
//   <method> /webhook/<path>      runs the on workflow whose Webhook trigger
//                                 it is, and records the call (GET /__fake/calls)
// Flags (wf1 webhookOnly and wf3 v1 to start with) change while it runs:
//   curl -X POST 'localhost:5679/__fake/flag?workflow=wf2&flag=noTrigger'   (&off=1 clears)
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const FIXTURES = fileURLToPath(new URL("../src-tauri/src/n8n/fixtures/", import.meta.url));
const MODES = ["ok", "bad-key", "down", "html"];

function arg(name, def) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}

const port = Number(arg("port", "5679"));
const runMs = Number(arg("run-ms", "6000"));
const key = arg("key", "test-key");
let mode = arg("mode", "ok");
if (!MODES.includes(mode)) {
  console.error(`--mode is one of ${MODES.join(", ")}`);
  process.exit(2);
}

const read = (name) => readFileSync(FIXTURES + name, "utf8");
const json = (name) => JSON.parse(read(name));

/** How far to move every time in the fixtures: the newest run to 6 min ago. */
const shift = (() => {
  if (process.argv.includes("--fixed")) return 0;
  const newest = Math.max(...json("executions.json").data.map((e) => Date.parse(e.startedAt)));
  return Date.now() - 6 * 60_000 - newest;
})();

/** A fixture with its run times moved by `shift`. */
function moved(value) {
  return JSON.parse(JSON.stringify(value), (k, v) =>
    (k === "startedAt" || k === "stoppedAt") && typeof v === "string" ? new Date(Date.parse(v) + shift).toISOString() : v,
  );
}

/** Runs added while it runs (/__fake/fail, /__fake/succeed, retry, run, a
 *  webhook), newest first. One started by an action is running until
 *  `finishAt`, then has the status it was added with.
 *  `GET /executions/{id}?includeData=true` gives its detail. */
const added = [];
let nextId = 2001;

function addRun(workflowId, status, node, error, extra = {}, forMs = 0) {
  const now = Date.now();
  const run = {
    id: nextId++,
    finished: status === "success",
    mode: "trigger",
    retryOf: null,
    retrySuccessId: null,
    status,
    startedAt: new Date(forMs ? now : now - 1500).toISOString(),
    stoppedAt: new Date(forMs ? now + forMs : now).toISOString(),
    workflowId,
    waitTill: null,
    ...extra,
  };
  const resultData = status === "success" ? { runData: {} } : { runData: {}, lastNodeExecuted: node, error: { message: error, name: "NodeOperationError", node: { name: node } } };
  added.unshift({ run, resultData, finishAt: now + forMs });
  return run;
}

/** An added run as it is now: running until it finishes. */
function view(a) {
  if (Date.now() >= a.finishAt) return a.run;
  return { ...a.run, status: "running", finished: false, stoppedAt: null };
}

/** Workflows flagged to answer as the cases S147 falls back on. */
const flags = { wf1: new Set(["webhookOnly"]), wf3: new Set(["v1"]) };
const flagged = (id, flag) => flags[id]?.has(flag) ?? false;
/** On or off as switched here, by workflow. */
const switched = {};
/** Webhook calls taken, newest last. */
const calls = [];

/** Every workflow in the fixtures, archived ones too, as switched. */
function workflows() {
  const all = [...json("workflows-page1.json").data, ...json("workflows-page2.json").data];
  return all.map((w) => (w.id in switched ? { ...w, active: switched[w.id], ...("activeVersionId" in w ? { activeVersionId: switched[w.id] ? "fake-version" : null } : {}) } : w));
}
const isOn = (w) => ("activeVersionId" in w ? w.activeVersionId != null : !!w.active);

/** A page of the fixture's workflows, as switched. */
function page(name) {
  const p = json(name);
  const byId = Object.fromEntries(workflows().map((w) => [w.id, w]));
  return { ...p, data: p.data.map((w) => byId[w.id]) };
}

function send(res, status, body, type = "application/json") {
  res.writeHead(status, { "content-type": type });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
}

function api(url, res, body) {
  const path = url.pathname.slice("/api/v1".length);
  if (body !== null) return act(path, res, body);
  if (path === "/workflows") {
    const page1 = page("workflows-page1.json");
    const cursor = url.searchParams.get("cursor");
    if (!cursor) {
      const limit = Number(url.searchParams.get("limit") || 100);
      return send(res, 200, limit < page1.data.length ? { data: page1.data.slice(0, limit), nextCursor: page1.nextCursor } : page1);
    }
    if (cursor === page1.nextCursor) return send(res, 200, page("workflows-page2.json"));
    return send(res, 400, { message: "Parameter cursor is invalid" });
  }
  if (path === "/executions") {
    const wf = url.searchParams.get("workflowId");
    const limit = Number(url.searchParams.get("limit") || 20);
    const data = moved(json("executions.json").data);
    const all = [...added.map(view), ...data].filter((e) => !wf || e.workflowId === wf).slice(0, limit);
    return send(res, 200, { data: all, nextCursor: null });
  }
  const one = path.match(/^\/executions\/(\w+)$/);
  if (one) {
    const extra = added.find((a) => String(a.run.id) === one[1]);
    if (extra) {
      const run = view(extra);
      return send(res, 200, { ...run, data: { startData: {}, resultData: run.status === "running" ? { runData: {} } : extra.resultData } });
    }
    const file = `execution-${one[1]}.json`;
    if (existsSync(FIXTURES + file)) return send(res, 200, moved(json(file)));
    const listed = json("executions.json").data.find((e) => String(e.id) === one[1]);
    return listed ? send(res, 200, moved({ ...listed, data: null })) : send(res, 404, { message: "Not Found" });
  }
  return send(res, 404, { message: "not found" });
}

/** A POST to the API: retry, run, publish and the rest. */
function act(path, res, body) {
  const retry = path.match(/^\/executions\/(\w+)\/retry$/);
  if (retry) {
    const listed = [...added.map(view), ...moved(json("executions.json").data)].find((e) => String(e.id) === retry[1]);
    if (!listed) return send(res, 404, { message: "The execution could not be found." });
    if (!["error", "crashed"].includes(listed.status)) return send(res, 409, { message: `The execution ${listed.status === "success" ? "succeeded" : "isn't finished"}, so it cannot be retried.` });
    const run = addRun(listed.workflowId, "success", "", "", { mode: "retry", retryOf: String(listed.id) }, runMs);
    console.log(`fake n8n: retry of ${listed.id} as ${run.id}${body.loadWorkflow ? ", workflow as it is now" : ""}`);
    return send(res, 200, { ...run, status: "running", finished: false, stoppedAt: null, customData: {}, storedAt: "db" });
  }
  const wf = path.match(/^\/workflows\/(\w+)\/(run|publish|unpublish|activate|deactivate)$/);
  const w = wf && workflows().find((x) => x.id === wf[1]);
  if (!w) return send(res, 404, { message: "Not Found" });
  const [, id, verb] = wf;
  if (verb === "run") {
    if (typeof body.runData !== "object" || body.runData === null) return send(res, 400, json("live-3.6.4/run-empty-body-400.json"));
    if (!body.destinationNode?.nodeName) return send(res, 400, { message: "request/body must have required property 'destinationNode'" });
    if (flagged(id, "webhookOnly")) return send(res, 409, { message: "The workflow's trigger needs an outside event. Call its webhook to run it." });
    const run = addRun(id, "success", "", "", { mode: "manual" }, runMs);
    console.log(`fake n8n: ${id} run to ${body.destinationNode.nodeName} as ${run.id}`);
    return send(res, 200, { executionId: String(run.id) });
  }
  if ((verb === "publish" || verb === "unpublish") && flagged(id, "v1")) return send(res, 404, { message: "Not Found" });
  const on = verb === "publish" || verb === "activate";
  if (on && flagged(id, "noTrigger")) return send(res, 400, json("live-3.6.4/publish-no-trigger-400.json"));
  switched[id] = on;
  console.log(`fake n8n: ${id} ${verb}`);
  return send(res, 200, workflows().find((x) => x.id === id));
}

/** A workflow's Webhook trigger, as n8n serves `<base>/webhook/<path>`. */
function webhook(req, url, res) {
  const path = url.pathname.slice("/webhook/".length);
  const w = workflows().find((x) => x.nodes?.some((n) => n.type === "n8n-nodes-base.webhook" && n.parameters?.path === path && (n.parameters?.httpMethod ?? "GET") === req.method));
  calls.push({ method: req.method, path: url.pathname, at: new Date().toISOString() });
  if (!w || !isOn(w)) {
    return send(res, 404, { code: 404, message: `The requested webhook "${req.method} ${path}" is not registered.`, hint: "The workflow must be active for a production URL to run successfully." });
  }
  const run = addRun(w.id, "success", "", "", { mode: "webhook" }, runMs);
  console.log(`fake n8n: webhook ${req.method} ${path} ran ${w.id} as ${run.id}`);
  return send(res, 200, { message: "Workflow was started" });
}

/** A request's body, as JSON ({} when empty), or null for a GET. */
function bodyOf(req) {
  if (req.method === "GET" || req.method === "HEAD") return Promise.resolve(null);
  return new Promise((done) => {
    let text = "";
    req.on("data", (c) => (text += c));
    req.on("end", () => {
      try {
        done(text ? JSON.parse(text) : {});
      } catch {
        done({ __bad: true });
      }
    });
  });
}

createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${port}`);
  if (req.method === "POST" && url.pathname === "/__fake/mode") {
    const to = url.searchParams.get("to");
    if (!MODES.includes(to)) return send(res, 400, { message: `to is one of ${MODES.join(", ")}` });
    mode = to;
    console.log(`fake n8n: mode ${mode}`);
    return send(res, 200, { mode });
  }
  if (req.method === "POST" && (url.pathname === "/__fake/fail" || url.pathname === "/__fake/succeed")) {
    const wf = url.searchParams.get("workflow");
    if (!wf) return send(res, 400, { message: "workflow is the workflow's id, as wf3" });
    const failing = url.pathname === "/__fake/fail";
    const times = failing ? Math.max(1, Math.min(10, Number(url.searchParams.get("times") || 1))) : 1;
    const node = url.searchParams.get("node") || "Store";
    const error = url.searchParams.get("error") || "The service refused the connection";
    for (let i = 0; i < times; i++) addRun(wf, failing ? "error" : "success", node, error);
    console.log(`fake n8n: ${wf} ${failing ? `failed ×${times} at ${node}` : "succeeded"}`);
    return send(res, 200, { added: times });
  }
  if (req.method === "POST" && url.pathname === "/__fake/flag") {
    const wf = url.searchParams.get("workflow");
    const flag = url.searchParams.get("flag");
    if (!wf || !["webhookOnly", "v1", "noTrigger"].includes(flag)) return send(res, 400, { message: "workflow=<id>&flag=webhookOnly|v1|noTrigger[&off=1]" });
    flags[wf] ??= new Set();
    if (url.searchParams.get("off")) flags[wf].delete(flag);
    else flags[wf].add(flag);
    console.log(`fake n8n: ${wf} flags ${[...flags[wf]].join(", ") || "none"}`);
    return send(res, 200, { workflow: wf, flags: [...flags[wf]] });
  }
  if (req.method === "GET" && url.pathname === "/__fake/calls") return send(res, 200, calls);
  // Where Observatory's links into n8n's editor land.
  if (url.pathname.startsWith("/workflow/")) {
    return send(res, 200, `<!DOCTYPE html><title>fake n8n</title><p>n8n's editor would open ${url.pathname} here.</p>`, "text/html");
  }
  if (mode === "down") return req.socket.destroy();
  if (mode === "html") return send(res, 200, read("error-page.html"), "text/html");
  if (url.pathname.startsWith("/webhook/")) return webhook(req, url, res);
  if (!url.pathname.startsWith("/api/v1/")) return send(res, 404, "Cannot GET " + url.pathname, "text/html");
  if (mode === "bad-key" || req.headers["x-n8n-api-key"] !== key) return send(res, 401, read("unauthorized.json"));
  const body = await bodyOf(req);
  if (body?.__bad) return send(res, 400, { message: "request body isn't JSON" });
  if (body !== null && req.method !== "POST") return send(res, 405, { message: "method not allowed" });
  return api(url, res, body);
}).listen(port, "127.0.0.1", () => {
  console.log(`fake n8n on http://127.0.0.1:${port} (mode ${mode}, key ${key === "test-key" ? "test-key" : "from --key"})`);
});
