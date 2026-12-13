//! Paired phones (S55): a native app sends no `Origin`, so instead of the
//! same-origin check it carries a device token, which it gets once by trading
//! a short pairing code (`observatory pair`, or `POST /pair/offer` from the
//! page) at `POST /pair`. The tailnet owner check still applies to every
//! request; the token only stands in for "came from this server's page".
//!
//! Both files sit beside desktop.json, readable by this user only, and hold
//! hashes, never a code or a token. `observatory pair` (another process)
//! writes them too, so each call reads the file afresh rather than trusting a
//! copy in memory: a device revoked from the CLI is refused at once.

use super::push::write_private;
use base64::engine::general_purpose::URL_SAFE_NO_PAD as B64URL;
use base64::Engine;
use ring::rand::{SecureRandom, SystemRandom};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const DEVICES_FILE: &str = "paired-devices.json";
const OFFERS_FILE: &str = "pair-offers.json";
/// How long a pairing code is good for, in seconds.
pub const OFFER_TTL: u64 = 600;
/// Wrong codes tried before every open offer is called off.
const MAX_MISSES: u32 = 5;
/// How stale `last_seen` may get before a request writes it again.
const SEEN_EVERY: u64 = 60;
/// A code's letters: no 0/O or 1/I, so it reads aloud and types on a phone.
const CODE_ALPHABET: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_LEN: usize = 8;

/// One paired phone, as `paired-devices.json` keeps it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Device {
    pub id: String,
    pub name: String,
    /// SHA-256 of its token, base64url.
    pub hash: String,
    /// Unix seconds.
    pub created: u64,
    pub last_seen: u64,
    /// Its APNs device token (hex), once the app registers for notifications.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub apns: Option<String>,
    /// Whether that token is APNs' sandbox's (a development build), as the
    /// app said; unsaid, the server's `--apns-sandbox` decides.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub apns_sandbox: Option<bool>,
}

impl Device {
    /// What the list shows: no hash, no APNs token.
    pub fn public(&self) -> serde_json::Value {
        serde_json::json!({
            "id": self.id,
            "name": self.name,
            "created": self.created,
            "lastSeen": self.last_seen,
            "notifications": self.apns.is_some(),
        })
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
struct Offer {
    hash: String,
    expires: u64,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct Offers {
    offers: Vec<Offer>,
    misses: u32,
}

#[derive(Debug, PartialEq)]
pub enum PairError {
    /// Unknown, used or expired.
    BadCode,
    /// Too many wrong codes: every open offer was called off.
    TooManyTries,
    Failed(String),
}

impl PairError {
    pub fn message(&self) -> String {
        match self {
            PairError::BadCode => {
                "That pairing code isn't good: it's wrong, used or more than 10 minutes old. \
                 Make a new one with `observatory pair`."
                    .into()
            }
            PairError::TooManyTries => {
                "Too many wrong pairing codes: every open code was called off. \
                 Make a new one with `observatory pair`."
                    .into()
            }
            PairError::Failed(e) => e.clone(),
        }
    }
}

fn random(n: usize) -> Result<Vec<u8>, String> {
    let mut bytes = vec![0u8; n];
    SystemRandom::new()
        .fill(&mut bytes)
        .map_err(|_| "No randomness".to_string())?;
    Ok(bytes)
}

fn sha256(text: &str) -> String {
    B64URL.encode(ring::digest::digest(&ring::digest::SHA256, text.as_bytes()))
}

/// Equal without saying, by how long it took, where they first differ.
pub fn same_secret(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let diff = a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y));
    std::hint::black_box(diff) == 0
}

/// A code as typed: case, spaces and dashes don't matter.
fn normalize_code(code: &str) -> String {
    code.chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_uppercase())
        .collect()
}

/// `ABCD-EFGH`, for reading off a screen.
pub fn show_code(code: &str) -> String {
    let (a, b) = code.split_at(code.len() / 2);
    format!("{a}-{b}")
}

/// A device's name as given, trimmed to one short line.
fn clean_name(name: &str) -> String {
    let name: String = name
        .chars()
        .filter(|c| !c.is_control())
        .take(64)
        .collect::<String>()
        .trim()
        .to_string();
    if name.is_empty() {
        "Phone".into()
    } else {
        name
    }
}

/// The paired devices and open pairing offers, in `dir`.
pub struct Devices {
    dir: PathBuf,
    /// One change at a time from this process.
    lock: Mutex<()>,
}

impl Devices {
    /// The ones beside desktop.json.
    pub fn open_default() -> Result<Devices, String> {
        Ok(Devices::open(&crate::app_dirs::config_dir()?))
    }

    pub fn open(dir: &Path) -> Devices {
        Devices {
            dir: dir.to_path_buf(),
            lock: Mutex::new(()),
        }
    }

    fn read_json<T: for<'de> Deserialize<'de> + Default>(&self, file: &str) -> T {
        std::fs::read_to_string(self.dir.join(file))
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default()
    }

    fn write_json<T: Serialize>(&self, file: &str, value: &T) -> Result<(), String> {
        std::fs::create_dir_all(&self.dir).map_err(|e| e.to_string())?;
        let text = serde_json::to_string_pretty(value).map_err(|e| e.to_string())?;
        write_private(&self.dir.join(file), text.as_bytes())
    }

    pub fn list(&self) -> Vec<Device> {
        self.read_json(DEVICES_FILE)
    }

    /// Change the list under the lock; `f` says whether it changed.
    fn change<R>(&self, f: impl FnOnce(&mut Vec<Device>) -> (bool, R)) -> Result<R, String> {
        let _held = self.lock.lock().map_err(|e| e.to_string())?;
        let mut devices = self.list();
        let (changed, out) = f(&mut devices);
        if changed {
            self.write_json(DEVICES_FILE, &devices)?;
        }
        Ok(out)
    }

    /// A new single-use code, good for `OFFER_TTL` from `now`. Only its hash
    /// is kept; expired offers are swept out.
    pub fn offer(&self, now: u64) -> Result<String, String> {
        let bytes = random(CODE_LEN)?;
        let code: String = bytes
            .iter()
            .map(|b| CODE_ALPHABET[*b as usize % CODE_ALPHABET.len()] as char)
            .collect();
        let _held = self.lock.lock().map_err(|e| e.to_string())?;
        let mut offers: Offers = self.read_json(OFFERS_FILE);
        offers.offers.retain(|o| o.expires > now);
        offers.offers.push(Offer {
            hash: sha256(&code),
            expires: now + OFFER_TTL,
        });
        offers.misses = 0;
        self.write_json(OFFERS_FILE, &offers)?;
        Ok(code)
    }

    /// Trade a code for a new device and its token, which is shown this once.
    pub fn pair(&self, code: &str, name: &str, now: u64) -> Result<(Device, String), PairError> {
        let failed = |e: String| PairError::Failed(e);
        let held = self.lock.lock().map_err(|e| failed(e.to_string()))?;
        let mut offers: Offers = self.read_json(OFFERS_FILE);
        offers.offers.retain(|o| o.expires > now);
        let hash = sha256(&normalize_code(code));
        let found = offers
            .offers
            .iter()
            .position(|o| same_secret(o.hash.as_bytes(), hash.as_bytes()));
        let Some(at) = found else {
            offers.misses += 1;
            let too_many = offers.misses >= MAX_MISSES;
            if too_many {
                offers = Offers::default();
            }
            self.write_json(OFFERS_FILE, &offers).map_err(failed)?;
            return Err(if too_many {
                PairError::TooManyTries
            } else {
                PairError::BadCode
            });
        };
        offers.offers.remove(at);
        self.write_json(OFFERS_FILE, &offers).map_err(failed)?;
        drop(held);
        let token = B64URL.encode(random(32).map_err(failed)?);
        let device = Device {
            id: hex(&random(6).map_err(failed)?),
            name: clean_name(name),
            hash: sha256(&token),
            created: now,
            last_seen: now,
            apns: None,
            apns_sandbox: None,
        };
        let kept = device.clone();
        self.change(|devices| {
            devices.push(kept);
            (true, ())
        })
        .map_err(failed)?;
        Ok((device, token))
    }

    /// The device `token` belongs to, if it's still paired. Notes it was
    /// seen, at most once a minute.
    pub fn verify(&self, token: &str, now: u64) -> Option<Device> {
        let hash = sha256(token);
        let found = self.list().into_iter().fold(None, |found, d| {
            let same = same_secret(d.hash.as_bytes(), hash.as_bytes());
            if same {
                Some(d)
            } else {
                found
            }
        })?;
        if now >= found.last_seen + SEEN_EVERY {
            let id = found.id.clone();
            let _ = self.change(|devices| match devices.iter_mut().find(|d| d.id == id) {
                Some(d) => {
                    d.last_seen = now;
                    (true, ())
                }
                None => (false, ()),
            });
        }
        Some(found)
    }

    /// Forget a device: its token stops working. Whether it was there.
    pub fn revoke(&self, id: &str) -> Result<bool, String> {
        self.change(|devices| {
            let before = devices.len();
            devices.retain(|d| d.id != id);
            (devices.len() != before, devices.len() != before)
        })
    }

    /// Set (or clear) the APNs token a device's notifications go to. A token
    /// moves off any other device that had it (a reinstall re-pairs).
    pub fn set_apns(
        &self,
        id: &str,
        token: Option<String>,
        sandbox: Option<bool>,
    ) -> Result<bool, String> {
        self.change(|devices| {
            if let Some(t) = &token {
                for d in devices.iter_mut() {
                    if d.apns.as_ref() == Some(t) {
                        d.apns = None;
                        d.apns_sandbox = None;
                    }
                }
            }
            match devices.iter_mut().find(|d| d.id == id) {
                Some(d) => {
                    d.apns_sandbox = token.as_ref().and(sandbox);
                    d.apns = token;
                    (true, true)
                }
                None => (false, false),
            }
        })
    }

    /// Drop an APNs token Apple says is gone, from whichever device had it.
    pub fn drop_apns(&self, token: &str) -> Result<(), String> {
        self.change(|devices| {
            let mut changed = false;
            for d in devices
                .iter_mut()
                .filter(|d| d.apns.as_deref() == Some(token))
            {
                d.apns = None;
                d.apns_sandbox = None;
                changed = true;
            }
            (changed, ())
        })
    }
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

#[cfg(test)]
#[path = "devices_tests.rs"]
mod tests;
