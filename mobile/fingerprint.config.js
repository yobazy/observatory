// The runtime version (app.json's fingerprint policy, S72) is a hash of what
// goes into the native app. The Mac computes it when Xcode builds, and pc
// computes it again when it publishes an update (scripts/publish-update.sh), so
// it may only hash what's the same on both: not the signing team, nor where
// updates come from (both set on the Mac by scripts/ios.sh, app.config.js),
// nor package.json scripts, .gitignore, or the version and build numbers.
// OBSERVATORY_NO_PUSH=1 does change it: publish with it too for such a build.
const MACHINE_ONLY = { ios: ["appleTeamId"], updates: ["url", "enabled"] };

module.exports = {
  sourceSkips: [
    // the "balanced" preset's
    "PackageJsonAndroidAndIosScriptsIfNotContainRun",
    "ExpoConfigVersions",
    "ExpoConfigRuntimeVersionIfString",
    "EasJson",
    "Easignore",
    "AutolinkingConfigPaths",
    // and ours
    "PackageJsonScriptsAll",
    "GitIgnore",
  ],
  fileHookTransform(source, chunk) {
    if (source.type !== "contents" || source.id !== "expoConfig" || typeof chunk !== "string") return chunk;
    const config = JSON.parse(chunk);
    for (const [section, keys] of Object.entries(MACHINE_ONLY)) {
      for (const key of keys) delete config[section]?.[key];
    }
    return JSON.stringify(config);
  },
};
