//! `observatory pair` (S55): a pairing code for the native phone app, and the
//! list of paired devices, from a terminal on the machine `observatory serve`
//! runs on. It writes the same files the server reads (devices.rs), so it
//! works whether or not the server is up, and a revoke takes effect on the
//! running server within a couple of seconds, open sockets included.

use super::devices::{show_code, Devices, OFFER_TTL};
use super::pairing::{link, now};
use serde_json::Value;
use std::io::IsTerminal;

/// `observatory pair …` runs this instead of the app.
pub const FLAG: &str = "pair";

const USAGE: &str = "Usage: observatory pair [--host HOST[:PORT]] [--port N]
       observatory pair --list
       observatory pair --revoke ID

  (no flag)  print a one-time pairing code, good for 10 minutes, and the
           observatory://pair link the phone app opens, drawn as a QR
           code too for the phone's camera
  --host   the address the phone reaches this server at, such as
           pc.example.ts.net:7443 (default: the tailscale serve address
           that proxies to --port)
  --port   observatory serve's port on 127.0.0.1 (OBSERVATORY_SERVE_PORT;
           default 7420)
  --list   the paired devices
  --revoke ID  unpair one: its token stops working and its sockets close

See docs/SERVE.md.";

/// The `host:port` that `tailscale serve status --json` proxies to
/// 127.0.0.1:`port` (or localhost) at `/`.
pub fn serve_host(status: &str, port: u16) -> Option<String> {
    let status: Value = serde_json::from_str(status).ok()?;
    let targets = [
        format!("http://127.0.0.1:{port}"),
        format!("http://localhost:{port}"),
    ];
    let mut hosts: Vec<&String> = status
        .get("Web")?
        .as_object()?
        .iter()
        .filter(|(_, web)| {
            web.pointer("/Handlers/~1/Proxy")
                .and_then(Value::as_str)
                .is_some_and(|p| targets.iter().any(|t| p.trim_end_matches('/') == t))
        })
        .map(|(host, _)| host)
        .collect();
    hosts.sort();
    hosts.first().map(|h| h.to_ascii_lowercase())
}

fn host_from_tailscale(port: u16) -> Option<String> {
    let out = std::process::Command::new("tailscale")
        .args(["serve", "status", "--json"])
        .output()
        .ok()?;
    serve_host(&String::from_utf8_lossy(&out.stdout), port)
}

/// `text` as a QR code of half blocks, dark on light whatever the terminal's
/// own colours are, with the quiet edge a camera needs.
fn qr(text: &str) -> Option<String> {
    use qrcode::render::unicode::Dense1x2;
    let code = qrcode::QrCode::new(text).ok()?;
    // Drawn as white blocks on black, said outright.
    let drawn = code
        .render::<Dense1x2>()
        .dark_color(Dense1x2::Light)
        .light_color(Dense1x2::Dark)
        .build();
    let rows: Vec<String> = drawn
        .lines()
        .map(|l| format!("\x1b[97;40m{l}\x1b[0m"))
        .collect();
    Some(rows.join("\n"))
}

fn when(secs: u64) -> String {
    chrono::DateTime::from_timestamp(secs as i64, 0)
        .map(|t| {
            t.with_timezone(&chrono::Local)
                .format("%Y-%m-%d %H:%M")
                .to_string()
        })
        .unwrap_or_else(|| "-".into())
}

fn list(devices: &Devices) -> i32 {
    let all = devices.list();
    if all.is_empty() {
        println!("No paired devices. `observatory pair` makes a code for one.");
        return 0;
    }
    println!(
        "{:<14} {:<24} {:<17} {:<17} NOTIFICATIONS",
        "ID", "NAME", "PAIRED", "LAST SEEN"
    );
    for d in all {
        println!(
            "{:<14} {:<24} {:<17} {:<17} {}",
            d.id,
            d.name,
            when(d.created),
            when(d.last_seen),
            if d.apns.is_some() { "yes" } else { "no" }
        );
    }
    0
}

pub fn run(args: &[String]) -> i32 {
    if args.iter().any(|a| a == "-h" || a == "--help") {
        eprintln!("{USAGE}");
        return 0;
    }
    let devices = match Devices::open_default() {
        Ok(d) => d,
        Err(e) => {
            eprintln!("observatory pair: {e}");
            return 1;
        }
    };
    if args.iter().any(|a| a == "--list") {
        return list(&devices);
    }
    if let Some(i) = args.iter().position(|a| a == "--revoke") {
        let Some(id) = args.get(i + 1) else {
            eprintln!("{USAGE}");
            return 2;
        };
        return match devices.revoke(id) {
            Ok(true) => {
                println!("Unpaired {id}.");
                0
            }
            Ok(false) => {
                eprintln!("No paired device {id}. `observatory pair --list` shows them.");
                1
            }
            Err(e) => {
                eprintln!("observatory pair: {e}");
                1
            }
        };
    }
    let port = match super::flag(args, "--port", "OBSERVATORY_SERVE_PORT") {
        Some(p) => match p.parse() {
            Ok(p) => p,
            Err(_) => {
                eprintln!("Not a port: {p}\n\n{USAGE}");
                return 2;
            }
        },
        None => super::DEFAULT_PORT,
    };
    let host = args
        .iter()
        .position(|a| a == "--host")
        .and_then(|i| args.get(i + 1).cloned())
        .map(|h| {
            h.trim()
                .trim_start_matches("https://")
                .trim_end_matches('/')
                .to_ascii_lowercase()
        })
        .or_else(|| host_from_tailscale(port));
    let code = match devices.offer(now()) {
        Ok(c) => c,
        Err(e) => {
            eprintln!("observatory pair: {e}");
            return 1;
        }
    };
    println!(
        "Pairing code: {}  (once, for the next {} minutes)",
        show_code(&code),
        OFFER_TTL / 60
    );
    match host {
        Some(h) => {
            println!("Server:       https://{h}");
            let link = link(&h, &code);
            println!("Link:         {link}");
            if let Some(code) = std::io::stdout().is_terminal().then(|| qr(&link)).flatten() {
                println!("\nOr point the phone's camera at this:\n\n{code}");
            }
        }
        None => println!(
            "No tailscale serve address proxies to 127.0.0.1:{port}; type the server's \
             address in the app, or pass --host."
        ),
    }
    0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_pairing_link_draws_as_even_rows_that_fit_a_terminal() {
        let drawn = qr("observatory://pair?host=pc.example.ts.net:7443&code=ABCDEFGH").unwrap();
        let rows: Vec<usize> = drawn
            .lines()
            .map(|l| {
                l.trim_start_matches("\x1b[97;40m")
                    .trim_end_matches("\x1b[0m")
                    .chars()
                    .count()
            })
            .collect();
        assert!(rows.iter().all(|n| *n == rows[0]));
        assert!(rows[0] <= 60 && rows.len() <= 30, "{rows:?}");
    }

    #[test]
    fn the_host_is_the_serve_address_that_proxies_to_this_port() {
        let status = r#"{
            "TCP": { "7443": { "HTTPS": true }, "10000": { "HTTPS": true } },
            "Web": {
                "pc.tail1234.ts.net:10000": { "Handlers": {
                    "/": { "Proxy": "http://127.0.0.1:3402" },
                    "/obs": { "Proxy": "http://127.0.0.1:7420" }
                } },
                "PC.tail1234.ts.net:7443": { "Handlers": {
                    "/": { "Proxy": "http://127.0.0.1:7420" }
                } }
            }
        }"#;
        assert_eq!(
            serve_host(status, 7420).as_deref(),
            Some("pc.tail1234.ts.net:7443")
        );
        assert_eq!(serve_host(status, 7421), None);
        assert_eq!(serve_host("{}", 7420), None);
        assert_eq!(serve_host("not json", 7420), None);
    }
}
