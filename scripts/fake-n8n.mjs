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
    const data = json("executions.json").data.filter((e) => !wf || e.workflowId === wf).slice(0, limit);
    return send(res, 200, moved({ data, nextCursor: null }));
  }
  const one = path.match(/^\/executions\/(\w+)$/);
  if (one) {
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
