#!/usr/bin/env node
// The app's version in each of the five files that hold it, and whether they
// agree: `node scripts/lib/versions.mjs`. release.sh runs it before a build.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Each file's version, read with `read(path)`. */
export function versions(read) {
  const lock = JSON.parse(read("package-lock.json"));
  return {
    "src-tauri/tauri.conf.json": JSON.parse(read("src-tauri/tauri.conf.json")).version,
    "src-tauri/Cargo.toml": /^\[package\][^[]*?^version = "([^"]+)"/ms.exec(read("src-tauri/Cargo.toml"))?.[1],
    "src-tauri/Cargo.lock": /^name = "observatory"\nversion = "([^"]+)"/m.exec(read("src-tauri/Cargo.lock"))?.[1],
    "package.json": JSON.parse(read("package.json")).version,
    "package-lock.json": lock.version === lock.packages[""].version ? lock.version : `${lock.version} and ${lock.packages[""].version}`,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = new URL("../../", import.meta.url);
  const found = versions((path) => readFileSync(new URL(path, root), "utf8"));
  const agree = new Set(Object.values(found)).size === 1;
  for (const [path, version] of Object.entries(found)) (agree ? console.log : console.error)(`  ${version ?? "none"}  ${path}`);
  process.exit(agree ? 0 : 1);
}
