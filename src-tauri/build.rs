fn main() {
    // The nebula release this app is built against: the nebula-core tag in
    // Cargo.toml. The app offers to install exactly that version.
    let manifest = std::fs::read_to_string("Cargo.toml").expect("read Cargo.toml");
    let pin = manifest
        .lines()
        .find(|l| l.trim_start().starts_with("nebula-core"))
        .and_then(|l| l.split("tag = \"v").nth(1))
        .and_then(|rest| rest.split('"').next())
        .expect("nebula-core in Cargo.toml is pinned by a vX.Y.Z tag");
    println!("cargo:rustc-env=NEBULA_PIN={pin}");
    println!("cargo:rerun-if-changed=Cargo.toml");
    // The lead rules `observatory serve` runs (scripts/build-leads.mjs, part
    // of `npm run build`). Without them the serve says it can't act for leads.
    let rules = "../dist-leads/leads.mjs";
    // There from now on: cargo builds again each time for one that's missing.
    if !std::path::Path::new(rules).exists() {
        let _ = std::fs::create_dir_all("../dist-leads").and_then(|()| std::fs::write(rules, ""));
    }
    println!("cargo:rerun-if-changed={rules}");
    let out = std::path::Path::new(&std::env::var("OUT_DIR").expect("OUT_DIR")).join("leads.mjs");
    std::fs::write(out, std::fs::read(rules).unwrap_or_default()).expect("write leads.mjs");
    tauri_build::build()
}
