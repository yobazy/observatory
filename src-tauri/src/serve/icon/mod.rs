//! The number on the iPhone app's icon while the app is closed: the open
//! decisions its Decisions tab would count (count.rs), sent with each Apple
//! notification and, when it changes without one, on its own, which iOS
//! shows without a sound or a banner.
//!
//! Each serve knows only its own machine's threads, and the number it sends
//! replaces the whole of the icon's. So the app says, as it goes along, what
//! the other machines have (`POST /push/apns/badge`), and that is added here
//! until the app next opens. With the app in front the icon is the app's.

pub mod count;

use super::apns::{Apns, Push};
use super::devices::Devices;
use super::push::{write_private, Sent};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tokio::sync::Notify;

const FILE: &str = "icon-phones.json";
/// Between tries for a phone Apple couldn't be reached for.
const RETRY_MS: i64 = 5 * 60_000;
/// Far more than anyone has waiting.
const MOST: usize = 500;

/// Something the number goes by may have moved: a phone went away, or said
/// what it shows.
pub static MOVED: Notify = Notify::const_new();

/// What a phone last said, and was last sent.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Phone {
    /// The number on its icon, as far as this machine knows.
    pub shown: Option<usize>,
    /// The other machines' decisions: when each leaves Waiting now by itself
    /// (ms), 0 for a prompt, which doesn't.
    pub elsewhere: Vec<i64>,
    #[serde(skip)]
    retry: i64,
}

pub struct Icon {
    file: PathBuf,
    /// This machine's own count; none while it can't be worked out.
    here: Mutex<Option<usize>>,
    phones: Mutex<BTreeMap<String, Phone>>,
    /// One round of silent ones at a time.
    sending: tokio::sync::Mutex<()>,
}

impl Icon {
    pub fn open(dir: &std::path::Path) -> Icon {
        let file = dir.join(FILE);
        let phones = std::fs::read(&file)
            .ok()
            .and_then(|t| serde_json::from_slice(&t).ok())
            .unwrap_or_default();
        Icon {
            file,
            here: Mutex::new(None),
            phones: Mutex::new(phones),
            sending: tokio::sync::Mutex::new(()),
        }
    }

    pub fn set(&self, n: Option<usize>) {
        if let Ok(mut here) = self.here.lock() {
            *here = n;
        }
    }

    fn here(&self) -> Option<usize> {
        self.here.lock().ok().and_then(|n| *n)
    }

    fn phone(&self, device: &str) -> Phone {
        let phones = self.phones.lock();
        phones
            .ok()
            .and_then(|p| p.get(device).cloned())
            .unwrap_or_default()
    }

    fn change(&self, device: &str, f: impl FnOnce(&mut Phone)) {
        let Ok(mut phones) = self.phones.lock() else {
            return;
        };
        let was = phones.get(device).cloned().unwrap_or_default();
        let mut now = was.clone();
        f(&mut now);
        phones.insert(device.to_string(), now.clone());
        if (&was.shown, &was.elsewhere) == (&now.shown, &now.elsewhere) {
            return;
        }
        let text = serde_json::to_vec(&*phones).unwrap_or_default();
        if let Err(e) = write_private(&self.file, &text) {
            eprintln!("observatory serve: can't keep what a phone's icon shows: {e}");
        }
    }

    /// What `device`'s icon should say, with `prompts` for this machine's part
    /// while its count can't be worked out.
    pub fn number(&self, device: &str, prompts: usize, now: i64) -> usize {
        self.here().unwrap_or(prompts) + others(&self.phone(device), now)
    }

    /// The app says what its icon shows and what the other machines have.
    pub fn heard(&self, device: &str, shown: usize, mut elsewhere: Vec<i64>) {
        elsewhere.truncate(MOST);
        self.change(device, |p| {
            p.shown = Some(shown);
            p.elsewhere = elsewhere;
        });
        MOVED.notify_one();
    }

    /// `n` reached `device`. In front, the app leaves its icon alone.
    pub fn sent(&self, device: &str, n: usize) {
        if !super::pairing::in_front(device) {
            self.change(device, |p| p.shown = Some(n));
        }
    }

    /// Send each phone its number where it shows another, on its own.
    pub async fn settle(self: Arc<Icon>, apns: Arc<Apns>, devices: Arc<Devices>, here: String) {
        let _one = self.sending.lock().await;
        let paired = devices.list();
        if let Ok(mut phones) = self.phones.lock() {
            phones.retain(|id, _| paired.iter().any(|d| d.id == *id));
        }
        for device in paired {
            let (Some(token), Some(_)) = (device.apns.clone(), self.here()) else {
                continue;
            };
            let now = chrono::Utc::now().timestamp_millis();
            let (n, phone) = (self.number(&device.id, 0, now), self.phone(&device.id));
            if phone.shown == Some(n) || now < phone.retry || super::pairing::in_front(&device.id) {
                continue;
            }
            let push = Push::number(n, &here);
            let (a, t, sandbox) = (apns.clone(), token.clone(), device.apns_sandbox);
            let sent = tokio::task::spawn_blocking(move || {
                a.send_one(&t, sandbox, &push, super::pairing::now())
            })
            .await
            .unwrap_or_else(|e| Sent::Failed(e.to_string()));
            match sent {
                Sent::Delivered => self.sent(&device.id, n),
                Sent::Gone => {
                    let _ = devices.drop_apns(&token);
                }
                Sent::Failed(e) => {
                    self.change(&device.id, |p| p.retry = now + RETRY_MS);
                    eprintln!("observatory serve: the icon on {}: {e}", device.name);
                }
            }
        }
    }
}

fn others(phone: &Phone, now: i64) -> usize {
    phone
        .elsewhere
        .iter()
        .filter(|until| **until == 0 || **until > now)
        .count()
}

#[cfg(test)]
#[path = "tests.rs"]
mod tests;
