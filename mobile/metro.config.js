// Metro for the phone app. The desktop's pure modules (nebula's protocol
// types, the thread order, the question reader…) are shared rather than
// copied: `@shared/…` resolves into the repo's src/, which Metro is told to
// watch. Only modules free of Tauri and the DOM are imported that way.
const path = require("node:path");
const { getDefaultConfig } = require("expo/metro-config");

const projectRoot = __dirname;
const sharedRoot = path.resolve(projectRoot, "..", "src");

const config = getDefaultConfig(projectRoot);

config.watchFolders = [...new Set([...(config.watchFolders ?? []), sharedRoot])];
// Shared files sit outside mobile/, so anything they import resolves from
// here, never from the desktop's node_modules.
config.resolver.nodeModulesPaths = [path.join(projectRoot, "node_modules")];

const upstream = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  const resolve = upstream ?? context.resolveRequest;
  if (moduleName.startsWith("@shared/")) {
    return resolve(context, path.join(sharedRoot, moduleName.slice("@shared/".length)), platform);
  }
  // @xterm/headless 6's package.json points at a file it doesn't ship.
  if (moduleName === "@xterm/headless") {
    return { type: "sourceFile", filePath: path.join(projectRoot, "node_modules/@xterm/headless/lib-headless/xterm-headless.js") };
  }
  if (moduleName.startsWith("@/")) {
    return resolve(context, path.join(projectRoot, "src", moduleName.slice(2)), platform);
  }
  return resolve(context, moduleName, platform);
};

module.exports = config;
