//! Whether an agent's dev server is still up (serving.ts): a quick connect to
//! each port on this machine. Only loopback is ever tried, so this can't be
//! used to reach anywhere else.
//!
//! `observatory serve` answers the same for another machine's app (the Mac
//! asking pc, through serve/commands.rs), and says too when a server listens
//! on loopback alone, which the asking machine can't reach over the tailnet.

use serde::Serialize;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, TcpStream};
use std::time::Duration;

const TIMEOUT: Duration = Duration::from_millis(200);

/// Something accepts connections on `port`, over IPv4 or IPv6 (Vite on
/// `localhost` listens on `::1` only).
fn open(port: u16) -> bool {
    [
        SocketAddr::from((Ipv4Addr::LOCALHOST, port)),
        SocketAddr::from((Ipv6Addr::LOCALHOST, port)),
    ]
    .iter()
    .any(|addr| TcpStream::connect_timeout(addr, TIMEOUT).is_ok())
}

/// Which of `ports` are open, in the order given.
#[tauri::command]
pub async fn local_ports_open(ports: Vec<u16>) -> Vec<u16> {
    tauri::async_runtime::spawn_blocking(move || ports.into_iter().filter(|&p| open(p)).collect())
        .await
        .unwrap_or_default()
}

/// A port on this machine, as another machine sees it.
#[derive(Serialize, Debug, PartialEq, Eq)]
pub struct PortReach {
    pub port: u16,
    /// Something is listening there.
    pub open: bool,
    /// It listens on 127.0.0.1 or ::1 alone, so only this machine reaches
    /// it. None when that can't be told (no /proc/net, as on macOS).
    pub loopback_only: Option<bool>,
}

/// The addresses a `/proc/net/tcp` or `tcp6` table has a listening socket
/// on for `port`. Each line reads `sl local rem st …`, the local address as
/// hex words in the kernel's byte order and the port as hex; state 0A is
/// LISTEN.
fn listeners(table: &str, port: u16) -> Vec<IpAddr> {
    table
        .lines()
        .skip(1)
        .filter_map(|line| {
            let mut cols = line.split_whitespace().skip(1);
            let (local, state) = (cols.next()?, cols.nth(1)?);
            if state != "0A" {
                return None;
            }
            let (addr, p) = local.split_once(':')?;
            if u16::from_str_radix(p, 16).ok()? != port {
                return None;
            }
            hex_addr(addr)
        })
        .collect()
}

/// An address as /proc/net writes it: 8 hex digits for IPv4, 32 for IPv6,
/// each 32-bit word in host order.
fn hex_addr(hex: &str) -> Option<IpAddr> {
    let word = |i: usize| -> Option<[u8; 4]> {
        Some(
            u32::from_str_radix(hex.get(i * 8..i * 8 + 8)?, 16)
                .ok()?
                .to_ne_bytes(),
        )
    };
    match hex.len() {
        8 => Some(IpAddr::from(word(0)?)),
        32 => {
            let mut bytes = [0u8; 16];
            for i in 0..4 {
                bytes[i * 4..i * 4 + 4].copy_from_slice(&word(i)?);
            }
            Some(IpAddr::from(bytes))
        }
        _ => None,
    }
}

/// Only this machine can connect: every listener is on a loopback address
/// (an IPv4-mapped one too). None with no listener to judge by.
fn loopback_only(addrs: &[IpAddr]) -> Option<bool> {
    if addrs.is_empty() {
        return None;
    }
    Some(addrs.iter().all(|a| match a {
        IpAddr::V4(v4) => v4.is_loopback(),
        IpAddr::V6(v6) => {
            v6.is_loopback() || v6.to_ipv4_mapped().is_some_and(|v4| v4.is_loopback())
        }
    }))
}

/// Where something listens on `port`, from the kernel's tables.
fn listening_on(port: u16) -> Vec<IpAddr> {
    ["/proc/net/tcp", "/proc/net/tcp6"]
        .iter()
        .filter_map(|path| std::fs::read_to_string(path).ok())
        .flat_map(|table| listeners(&table, port))
        .collect()
}

fn reach(port: u16) -> PortReach {
    let addrs = listening_on(port);
    PortReach {
        port,
        // A server on the tailnet address alone doesn't answer on loopback.
        open: !addrs.is_empty() || open(port),
        loopback_only: loopback_only(&addrs),
    }
}

/// Each of `ports` on this machine: whether it's open, and whether only
/// this machine can reach it.
pub async fn ports_reach(ports: Vec<u16>) -> Vec<PortReach> {
    tauri::async_runtime::spawn_blocking(move || ports.into_iter().map(reach).collect())
        .await
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    #[test]
    fn a_listening_port_is_open_and_port_zero_isnt() {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        assert!(open(port));
        // Not dropping the listener to test a closed port: a child another
        // test spawns meanwhile can inherit it and keep it open (stale.rs).
        assert!(!open(0));
    }

    // Real lines from /proc/net/tcp and tcp6 on x86_64 (little-endian).
    const TCP: &str = "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode
   0: 0100007F:1435 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 101 1 0000000000000000 100 0 0 10 0
   1: 00000000:0BB8 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 102 1 0000000000000000 100 0 0 10 0
   2: 0100007F:0BB8 0100007F:C350 01 00000000:00000000 00:00000000 00000000  1000        0 103 1 0000000000000000 20 4 30 10 -1
   3: 0100007F:1F90 0100007F:D000 01 00000000:00000000 00:00000000 00000000  1000        0 104 1 0000000000000000 20 4 30 10 -1
";
    const TCP6: &str = "  sl  local_address                         remote_address                        st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode
   0: 00000000000000000000000001000000:1435 00000000000000000000000000000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 201 1 0000000000000000 100 0 0 10 0
   1: 00000000000000000000000000000000:22B8 00000000000000000000000000000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 202 1 0000000000000000 100 0 0 10 0
   2: 0000000000000000FFFF00000100007F:2328 00000000000000000000000000000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 203 1 0000000000000000 100 0 0 10 0
";

    fn on(port: u16) -> Vec<IpAddr> {
        [TCP, TCP6]
            .iter()
            .flat_map(|t| listeners(t, port))
            .collect()
    }

    #[cfg(target_endian = "little")]
    #[test]
    fn a_vite_server_on_localhost_alone_is_loopback_only() {
        // 5173 = 0x1435: 127.0.0.1 and ::1, as Vite's default `localhost`.
        assert_eq!(
            on(5173),
            vec![
                IpAddr::V4(Ipv4Addr::LOCALHOST),
                IpAddr::V6(Ipv6Addr::LOCALHOST)
            ]
        );
        assert_eq!(loopback_only(&on(5173)), Some(true));
        // 9000 = 0x2328, on ::ffff:127.0.0.1.
        assert_eq!(loopback_only(&on(9000)), Some(true));
    }

    #[cfg(target_endian = "little")]
    #[test]
    fn a_server_on_every_address_can_be_reached() {
        // 3000 = 0x0BB8 on 0.0.0.0; the connected line on the same port isn't
        // a listener.
        assert_eq!(on(3000), vec![IpAddr::V4(Ipv4Addr::UNSPECIFIED)]);
        assert_eq!(loopback_only(&on(3000)), Some(false));
        // 8888 = 0x22B8 on ::.
        assert_eq!(loopback_only(&on(8888)), Some(false));
    }

    #[test]
    fn a_port_with_only_connections_has_no_listener_to_judge() {
        // 8080 = 0x1F90 has an established connection, nothing listening.
        assert!(on(8080).is_empty());
        assert_eq!(loopback_only(&on(8080)), None);
    }

    #[test]
    fn broken_lines_are_skipped() {
        let table = "header\n   0: nothex:1435 x 0A\n   1: 0100007F 0A\n\n   2: 0100007F:zz x 0A\n";
        assert!(listeners(table, 5173).is_empty());
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_real_listener_on_loopback_is_open_and_loopback_only() {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let r = reach(port);
        assert_eq!(
            r,
            PortReach {
                port,
                open: true,
                loopback_only: Some(true)
            }
        );
        let any = TcpListener::bind((Ipv4Addr::UNSPECIFIED, 0)).unwrap();
        let port = any.local_addr().unwrap().port();
        assert_eq!(reach(port).loopback_only, Some(false));
    }
}
