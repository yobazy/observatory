// app.json, plus what depends on the Mac building it (scripts/ios.sh sets these):
// - APPLE_TEAM_ID: the team Xcode signs with, so `--clean` doesn't lose it and
//   Xcode can make an App ID that has Push Notifications.
// - OBSERVATORY_NO_PUSH=1: leave Apple notifications out, for a team that can't
//   have them (a free Personal Team) or to install before setting push up.
// - OBSERVATORY_UPDATES_URL: the machine whose `observatory serve --updates`
//   the app takes updates from, such as https://pc.example.ts.net:7443. Without
//   it the build never looks for updates (src/lib/updater.ts, README.md).
// None of these is part of the runtime version (fingerprint.config.js).
const { updatesBase } = require("./scripts/updates-url.cjs");

module.exports = ({ config }) => {
  const ios = { ...config.ios };
  if (process.env.APPLE_TEAM_ID) ios.appleTeamId = process.env.APPLE_TEAM_ID;
  let plugins = config.plugins;
  if (process.env.OBSERVATORY_NO_PUSH === "1") {
    const { "aps-environment": _, ...entitlements } = ios.entitlements ?? {};
    ios.entitlements = entitlements;
    plugins = plugins.filter((p) => (Array.isArray(p) ? p[0] : p) !== "expo-notifications");
  }
  const base = updatesBase(process.env.OBSERVATORY_UPDATES_URL);
  const updates = base
    ? { ...config.updates, enabled: true, url: `${base}/updates/manifest` }
    : { ...config.updates, enabled: false };
  return { ...config, ios, plugins, updates };
};
