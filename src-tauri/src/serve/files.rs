//! The web build (`npm run build:web`, dist-web/) as files. A path that isn't
//! a file, and has no extension, gets index.html, so a reload anywhere opens
//! the app.

use std::path::{Component, Path, PathBuf};

pub struct Found {
    pub path: PathBuf,
    pub mime: &'static str,
    /// Vite's hashed assets never change under the same name.
    pub immutable: bool,
}

/// The file under `root` that `uri_path` names, or None. Never anything
/// outside `root`: a `..`, a backslash or an absolute part is refused.
pub fn resolve(root: &Path, uri_path: &str) -> Option<Found> {
    let rel = uri_path.trim_start_matches('/');
    if rel.contains('\\') || rel.contains('\0') {
        return None;
    }
    let rel = Path::new(rel);
    if !rel.components().all(|c| matches!(c, Component::Normal(_))) {
        return None;
    }
    let path = root.join(rel);
    let path = if path.is_file() {
        path
    } else if rel.extension().is_none() {
        root.join("index.html")
    } else {
        return None;
    };
    Some(Found {
        mime: mime(&path),
        immutable: rel.starts_with("assets"),
        path,
    })
}

fn mime(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" | "map" => "application/json",
        "webmanifest" => "application/manifest+json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "ttf" => "font/ttf",
        "wasm" => "application/wasm",
        "txt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn site(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("obs-serve-{name}-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("assets")).unwrap();
        std::fs::write(dir.join("index.html"), "<!doctype html>").unwrap();
        std::fs::write(dir.join("assets/index-abc.js"), "1").unwrap();
        std::fs::write(dir.join("manifest.webmanifest"), "{}").unwrap();
        dir
    }

    #[test]
    fn files_resolve_with_their_type_and_pages_fall_back_to_the_app() {
        let root = site("resolve");
        let js = resolve(&root, "/assets/index-abc.js").unwrap();
        assert_eq!(js.path, root.join("assets/index-abc.js"));
        assert_eq!(js.mime, "text/javascript; charset=utf-8");
        assert!(js.immutable);
        let manifest = resolve(&root, "/manifest.webmanifest").unwrap();
        assert_eq!(manifest.mime, "application/manifest+json");
        assert!(!manifest.immutable);
        assert_eq!(resolve(&root, "/").unwrap().path, root.join("index.html"));
        assert_eq!(
            resolve(&root, "/threads/abc").unwrap().path,
            root.join("index.html")
        );
        assert!(resolve(&root, "/assets/missing.js").is_none());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn nothing_outside_the_folder_is_served() {
        let root = site("outside");
        for bad in [
            "/../secret",
            "/assets/../../etc/passwd",
            "//etc/passwd",
            "/assets/..\\..\\x",
            "/./index.html",
        ] {
            let found = resolve(&root, bad).map(|f| f.path);
            assert!(
                found.is_none() || found == Some(root.join("index.html")),
                "{bad} gave {found:?}"
            );
        }
        assert!(resolve(&root, "/../secret.txt").is_none());
        assert!(resolve(&root, "//etc/passwd.txt").is_none());
        std::fs::remove_dir_all(root).unwrap();
    }
}
