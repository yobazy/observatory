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

/** Runs added while it runs (/__fake/fail, /__fake/succeed), newest first,
 *  each with its detail as `GET /executions/{id}?includeData=true` gives it. */
const added = [];
let nextId = 2001;

function addRun(workflowId, status, node, error) {
  const now = Date.now();
  const run = {
    id: nextId++,
    finished: status === "success",
    mode: "trigger",
    retryOf: null,
    retrySuccessId: null,
    status,
    startedAt: new Date(now - 1500).toISOString(),
    stoppedAt: new Date(now).toISOString(),
    workflowId,
    waitTill: null,
  };
  const resultData = status === "success" ? { runData: {} } : { runData: {}, lastNodeExecuted: node, error: { message: error, name: "NodeOperationError", node: { name: node } } };
  added.unshift({ run, detail: { ...run, data: { startData: {}, resultData } } });
}

function send(res, status, body, type = "application/json") {
  res.writeHead(status, { "content-type": type });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
}

function api(url, res) {
  const path = url.pathname.slice("/api/v1".length);
  if (path === "/workflows") {
    const page1 = json("workflows-page1.json");
    const cursor = url.searchParams.get("cursor");
    if (!cursor) {
      const limit = Number(url.searchParams.get("limit") || 100);
      return send(res, 200, limit < page1.data.length ? { data: page1.data.slice(0, limit), nextCursor: page1.nextCursor } : page1);
    }
    if (cursor === page1.nextCursor) return send(res, 200, json("workflows-page2.json"));
    return send(res, 400, { message: "Parameter cursor is invalid" });
  }
  if (path === "/executions") {
    const wf = url.searchParams.get("workflowId");
    const limit = Number(url.searchParams.get("limit") || 20);
    const data = moved(json("executions.json").data);
    const all = [...added.map((a) => a.run), ...data].filter((e) => !wf || e.workflowId === wf).slice(0, limit);
    return send(res, 200, { data: all, nextCursor: null });
  }
  const one = path.match(/^\/executions\/(\w+)$/);
  if (one) {
    const extra = added.find((a) => String(a.run.id) === one[1]);
    if (extra) return send(res, 200, extra.detail);
    const file = `execution-${one[1]}.json`;
    if (existsSync(FIXTURES + file)) return send(res, 200, moved(json(file)));
    const listed = json("executions.json").data.find((e) => String(e.id) === one[1]);
    return listed ? send(res, 200, moved({ ...listed, data: null })) : send(res, 404, { message: "Not Found" });
  }
  return send(res, 404, { message: "not found" });
}

createServer((req, res) => {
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
  // Where Observatory's links into n8n's editor land.
  if (url.pathname.startsWith("/workflow/")) {
    return send(res, 200, `<!DOCTYPE html><title>fake n8n</title><p>n8n's editor would open ${url.pathname} here.</p>`, "text/html");
  }
  if (mode === "down") return req.socket.destroy();
  if (mode === "html") return send(res, 200, read("error-page.html"), "text/html");
  if (!url.pathname.startsWith("/api/v1/")) return send(res, 404, "Cannot GET " + url.pathname, "text/html");
  if (mode === "bad-key" || req.headers["x-n8n-api-key"] !== key) return send(res, 401, read("unauthorized.json"));
  if (req.method !== "GET") return send(res, 405, { message: "method not allowed" });
  return api(url, res);
}).listen(port, "127.0.0.1", () => {
  console.log(`fake n8n on http://127.0.0.1:${port} (mode ${mode}, key ${key === "test-key" ? "test-key" : "from --key"})`);
});
