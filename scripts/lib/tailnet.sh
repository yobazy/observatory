# Sourced by scripts that need a tailnet machine's address without writing
# the tailnet's name into the repo: `tailnet_dns pc` prints pc.<tailnet>.ts.net.

ts() {
  if command -v tailscale >/dev/null; then tailscale "$@"
  else /Applications/Tailscale.app/Contents/MacOS/Tailscale "$@"; fi
}

# The DNS name of the tailnet machine called $1 (this one included), or nothing.
tailnet_dns() {
  ts status --json 2>/dev/null | NAME="$1" node -e '
    let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
      try {
        const j = JSON.parse(s);
        const all = [j.Self, ...Object.values(j.Peer ?? {})].filter(Boolean);
        const m = all.find((p) => (p.HostName ?? "").toLowerCase() === process.env.NAME.toLowerCase()
          || (p.DNSName ?? "").split(".")[0] === process.env.NAME.toLowerCase());
        if (m?.DNSName) process.stdout.write(m.DNSName.replace(/\.$/, ""));
      } catch {}
    });'
}
