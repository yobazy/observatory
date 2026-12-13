// What `observatory serve --updates` needs to serve one update (S72): an
// update.json beside an `expo export` folder, with the update's id and date,
// its runtime version, and every file metadata.json lists, each with the
// SHA-256 the app checks it by and the content type the server sends (expo
// export names assets by hash, without an extension). publish-update.sh runs
// this; src-tauri/src/serve/updates.rs reads it.
//
//   node scripts/update-manifest.mjs <export dir> <runtime version> [public expo config json]
//
// writes <export dir>/update.json and prints the update's id.
import { createHash, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const TYPES = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  ttf: "font/ttf",
  otf: "font/otf",
  woff: "font/woff",
  woff2: "font/woff2",
  json: "application/json",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  wav: "audio/wav",
  mp4: "video/mp4",
  html: "text/html",
  txt: "text/plain",
};

/** @param {string} ext without the dot */
export const contentType = (ext) => TYPES[/** @type {keyof typeof TYPES} */ (ext.toLowerCase())] ?? "application/octet-stream";

/** One file of the export, as the manifest's asset needs it. The bundle has
 *  no `ext`: it's the launch asset, JavaScript (Hermes bytecode). */
function describe(dir, path, ext) {
  const bytes = readFileSync(join(dir, path));
  return {
    path,
    hash: createHash("sha256").update(bytes).digest("base64url"),
    key: createHash("md5").update(bytes).digest("hex"),
    contentType: ext ? contentType(ext) : "application/javascript",
    ...(ext ? { fileExtension: `.${ext}` } : {}),
  };
}

/**
 * The update.json for the export in `dir`.
 * @param {string} dir
 * @param {{ runtimeVersion: string, platform?: string, id?: string, createdAt?: string, expoClient?: object }} opts
 */
export function buildUpdate(dir, { runtimeVersion, platform = "ios", id = randomUUID(), createdAt = new Date().toISOString(), expoClient }) {
  if (!runtimeVersion) throw new Error("No runtime version.");
  const meta = JSON.parse(readFileSync(join(dir, "metadata.json"), "utf8"));
  const files = meta?.fileMetadata?.[platform];
  if (!files?.bundle) throw new Error(`No ${platform} bundle in ${join(dir, "metadata.json")}: export with -p ${platform}.`);
  return {
    id,
    createdAt,
    runtimeVersion,
    platform,
    launchAsset: describe(dir, files.bundle, null),
    assets: (files.assets ?? []).map((/** @type {{path: string, ext: string}} */ a) => describe(dir, a.path, a.ext)),
    // What Constants.expoConfig reads in an update, as EAS Update sends it.
    extra: expoClient ? { expoClient } : {},
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [dir, runtimeVersion, configFile] = process.argv.slice(2);
  if (!dir || !runtimeVersion) {
    console.error("Usage: node scripts/update-manifest.mjs <export dir> <runtime version> [expo config json]");
    process.exit(2);
  }
  const expoClient = configFile ? JSON.parse(readFileSync(configFile, "utf8")) : undefined;
  const update = buildUpdate(dir, { runtimeVersion, expoClient });
  writeFileSync(join(dir, "update.json"), JSON.stringify(update, null, 2) + "\n");
  console.log(update.id);
}
