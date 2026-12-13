// Where the app looks for updates (S72): OBSERVATORY_UPDATES_URL as typed,
// `pc.example.ts.net:7443` or `https://pc.example.ts.net:7443/`, made the
// machine's base, `https://pc.example.ts.net:7443`. Empty for none. Used by
// app.config.js; tested in tests/appUpdate.test.ts.
function updatesBase(raw) {
  const s = (raw ?? "").trim();
  if (!s) return "";
  const withScheme = /^[a-z]+:\/\//i.test(s) ? s : `https://${s}`;
  let url;
  try {
    url = new URL(withScheme);
  } catch {
    throw new Error(`OBSERVATORY_UPDATES_URL isn't an address: ${s}`);
  }
  if (url.protocol !== "https:") throw new Error(`OBSERVATORY_UPDATES_URL must be https (the machine's tailscale serve address): ${s}`);
  return `https://${url.host}`;
}

module.exports = { updatesBase };
