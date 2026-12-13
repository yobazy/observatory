//! Updates for the iPhone app (S72): `observatory serve --updates DIR`
//! answers expo-updates in the app with the Expo Updates protocol v1
//! (https://docs.expo.dev/technical-specs/expo-updates-1/), from what
//! mobile/scripts/publish-update.sh wrote: `DIR/<runtime version>/<update>/`,
//! each `expo export -p ios`'s files plus an update.json that lists them with
//! their hashes.
//!
//! `GET /updates/manifest` picks the newest update for the asking build's
//! platform and runtime version (a fingerprint of its native code, so an
//! update only reaches a build it fits) and answers it as multipart/mixed;
//! with none, 204, which tells a protocol 1 client there's nothing new.
//! `GET /updates/assets/<runtime>/<update>/<path>` serves the files an
//! update.json lists, and nothing else. Only the owner gets here, over the
//! tailnet's HTTPS, as for the web app's files; no code signing (docs/SERVE.md).

use axum::body::Body;
use axum::http::{header, HeaderMap, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use serde::Deserialize;
use serde_json::{json, Value};
use std::path::{Component, Path};

pub const PREFIX: &str = "/updates/";
const MANIFEST: &str = "/updates/manifest";
const ASSETS: &str = "/updates/assets/";
/// What publish-update.sh writes beside each export.
const UPDATE_FILE: &str = "update.json";

#[derive(Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
struct Asset {
    /// Where the file is, under the update's folder.
    path: String,
    /// Base64url SHA-256 of the file, which the app checks.
    hash: String,
    key: String,
    content_type: String,
    #[serde(default)]
    file_extension: Option<String>,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
struct Update {
    id: String,
    created_at: String,
    runtime_version: String,
    platform: String,
    launch_asset: Asset,
    #[serde(default)]
    assets: Vec<Asset>,
    #[serde(default)]
    extra: Value,
    /// Its folder's name, under the runtime version's.
    #[serde(skip)]
    dir: String,
}

/// A runtime version or a folder name that's safe as one part of a path.
fn plain(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 200
        && name != "."
        && name != ".."
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
}

fn read_update(root: &Path, runtime: &str, dir: &str) -> Option<Update> {
    if !plain(runtime) || !plain(dir) {
        return None;
    }
    let text = std::fs::read_to_string(root.join(runtime).join(dir).join(UPDATE_FILE)).ok()?;
    let mut update: Update = serde_json::from_str(&text).ok()?;
    update.dir = dir.to_string();
    Some(update)
}

/// The newest update published for `platform` at `runtime`, if any.
fn newest(root: &Path, platform: &str, runtime: &str) -> Option<Update> {
    if !plain(runtime) {
        return None;
    }
    std::fs::read_dir(root.join(runtime))
        .ok()?
        .flatten()
        .filter_map(|e| read_update(root, runtime, e.file_name().to_str()?))
        .filter(|u| u.platform == platform && u.runtime_version == runtime)
        .max_by(|a, b| (&a.created_at, &a.dir).cmp(&(&b.created_at, &b.dir)))
}

/// The manifest the protocol describes. Asset URLs are paths on this server:
/// the app resolves them against the manifest's URL.
fn manifest(u: &Update) -> Value {
    let url = |a: &Asset| format!("{ASSETS}{}/{}/{}", u.runtime_version, u.dir, a.path);
    let mut assets = Vec::with_capacity(u.assets.len());
    for a in &u.assets {
        let mut asset = json!({
            "hash": a.hash,
            "key": a.key,
            "contentType": a.content_type,
            "url": url(a),
        });
        if let Some(ext) = &a.file_extension {
            asset["fileExtension"] = json!(ext);
        }
        assets.push(asset);
    }
    json!({
        "id": u.id,
        "createdAt": u.created_at,
        "runtimeVersion": u.runtime_version,
        "launchAsset": {
            "hash": u.launch_asset.hash,
            "key": u.launch_asset.key,
            "contentType": u.launch_asset.content_type,
            "url": url(&u.launch_asset),
        },
        "assets": assets,
        "metadata": {},
        "extra": if u.extra.is_object() { u.extra.clone() } else { json!({}) },
    })
}

fn text(status: StatusCode, message: String) -> Response {
    (status, message).into_response()
}

fn header<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers
        .get(name)
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|v| !v.is_empty())
}

/// The protocol's own headers, on every manifest answer.
fn protocol(res: Response) -> Response {
    let mut res = res;
    let h = res.headers_mut();
    h.insert("expo-protocol-version", "1".parse().unwrap());
    h.insert("expo-sfv-version", "0".parse().unwrap());
    h.insert(header::CACHE_CONTROL, "private, max-age=0".parse().unwrap());
    res
}

fn answer_manifest(root: &Path, headers: &HeaderMap) -> Response {
    let platform = match header(headers, "expo-platform") {
        Some(p @ ("ios" | "android")) => p,
        _ => {
            return text(
                StatusCode::BAD_REQUEST,
                "expo-platform must be ios or android.".into(),
            )
        }
    };
    let Some(runtime) = header(headers, "expo-runtime-version").filter(|r| plain(r)) else {
        return text(
            StatusCode::BAD_REQUEST,
            "expo-runtime-version is missing or isn't one.".into(),
        );
    };
    let version = match header(headers, "expo-protocol-version").unwrap_or("0") {
        "0" => 0,
        "1" => 1,
        v => {
            return text(
                StatusCode::NOT_ACCEPTABLE,
                format!("Expo Updates protocol {v} isn't spoken here (0 and 1 are)."),
            )
        }
    };
    let accept = header(headers, "accept")
        .unwrap_or("*/*")
        .to_ascii_lowercase();
    let Some(update) = newest(root, platform, runtime) else {
        // Protocol 1 reads an empty 204 as "nothing new"; 0 has no way to say it.
        return if version >= 1 {
            protocol(StatusCode::NO_CONTENT.into_response())
        } else {
            text(
                StatusCode::NOT_FOUND,
                format!("No update for {platform} at runtime version {runtime}."),
            )
        };
    };
    let manifest = manifest(&update).to_string();
    if accept.contains("multipart/mixed") || accept.contains("*/*") {
        let boundary = format!("observatory-update-{}", update.id);
        let body = format!(
            "--{boundary}\r\ncontent-disposition: form-data; name=\"manifest\"\r\n\
             content-type: application/json; charset=utf-8\r\n\r\n{manifest}\r\n\
             --{boundary}\r\ncontent-disposition: form-data; name=\"extensions\"\r\n\
             content-type: application/json\r\n\r\n{}\r\n--{boundary}--\r\n",
            json!({ "assetRequestHeaders": {} })
        );
        let res = Response::builder()
            .header(
                header::CONTENT_TYPE,
                format!("multipart/mixed; boundary={boundary}"),
            )
            .body(Body::from(body))
            .unwrap();
        return protocol(res);
    }
    let single = ["application/expo+json", "application/json"]
        .into_iter()
        .find(|t| accept.contains(t));
    match single {
        Some(t) => protocol(
            Response::builder()
                .header(header::CONTENT_TYPE, t)
                .body(Body::from(manifest))
                .unwrap(),
        ),
        None => text(
            StatusCode::NOT_ACCEPTABLE,
            "A manifest comes as multipart/mixed or JSON.".into(),
        ),
    }
}

/// A file an update lists: `<runtime>/<update>/<path>` under `root`.
async fn answer_asset(root: &Path, rest: &str) -> Response {
    let not_found = || text(StatusCode::NOT_FOUND, "Not found".into());
    let mut parts = rest.splitn(3, '/');
    let (Some(runtime), Some(dir), Some(path)) = (parts.next(), parts.next(), parts.next()) else {
        return not_found();
    };
    let Some(update) = read_update(root, runtime, dir) else {
        return not_found();
    };
    let Some(asset) = std::iter::once(&update.launch_asset)
        .chain(&update.assets)
        .find(|a| a.path == path)
    else {
        return not_found();
    };
    let rel = Path::new(path);
    if path.contains('\\') || !rel.components().all(|c| matches!(c, Component::Normal(_))) {
        return not_found();
    }
    match tokio::fs::read(root.join(runtime).join(dir).join(rel)).await {
        Ok(bytes) => Response::builder()
            .header(header::CONTENT_TYPE, asset.content_type.as_str())
            .header(header::CACHE_CONTROL, "public, max-age=31536000, immutable")
            .body(Body::from(bytes))
            .unwrap_or_else(|e| text(StatusCode::INTERNAL_SERVER_ERROR, e.to_string())),
        Err(_) => not_found(),
    }
}

/// Everything under `/updates/`, once the owner is let in. `root` is
/// `--updates`, if it was given.
pub async fn route(
    method: &Method,
    path: &str,
    headers: &HeaderMap,
    root: Option<&Path>,
) -> Response {
    let Some(root) = root else {
        return text(
            StatusCode::NOT_FOUND,
            "This machine doesn't serve app updates (start it with --updates DIR).".into(),
        );
    };
    if method != Method::GET && method != Method::HEAD {
        return text(StatusCode::METHOD_NOT_ALLOWED, "Only GET".into());
    }
    if path == MANIFEST {
        return answer_manifest(root, headers);
    }
    match path.strip_prefix(ASSETS) {
        Some(rest) => answer_asset(root, rest).await,
        None => text(StatusCode::NOT_FOUND, "Not found".into()),
    }
}

#[cfg(test)]
#[path = "updates_tests.rs"]
mod tests;
