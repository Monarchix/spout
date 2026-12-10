//! Spout's own copies of the tools it needs, kept in `<exe folder>\deps\`:
//!
//! - `uv\uv.exe`: Astral's standalone Python manager. It fetches a managed
//!   Python into `python\` and builds the virtual environments.
//! - `venv-<time>\`: Python + spotDL + yt-dlp. A separate yt-dlp matters
//!   because YouTube breaks old yt-dlp versions often; spotDL's standalone exe
//!   bundles its own and could not be updated on its own.
//! - `ffmpeg-<version>-<time>\bin\`: ffmpeg + ffprobe from gyan.dev's release
//!   build, checked against its published SHA-256. The hash comes from the
//!   same server, so this catches a broken or cut-off download, not a
//!   tampered server.
//! - `state.json`: which venv and ffmpeg folder are live, their versions and
//!   the last update check.
//!
//! Every install or update goes into a new folder. `state.json` is switched
//! to it (an atomic file replace) only after the new copy passes a smoke
//! check, and only then is the old folder deleted. A failed or partial
//! download therefore never touches the working install. The venv an update
//! replaces is kept as the previous one, for "Roll back".

use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::runner::{quiet_command, run_streaming};
use crate::settings::{self, Settings};
use crate::tools::output_within;

#[cfg(not(target_os = "macos"))]
const UV_ARCHIVE: &str =
    "https://github.com/astral-sh/uv/releases/latest/download/uv-x86_64-pc-windows-msvc.zip";
// A universal app runs the slice built for the Mac's own chip.
#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
const UV_ARCHIVE: &str =
    "https://github.com/astral-sh/uv/releases/latest/download/uv-aarch64-apple-darwin.tar.gz";
#[cfg(all(target_os = "macos", not(target_arch = "aarch64")))]
const UV_ARCHIVE: &str =
    "https://github.com/astral-sh/uv/releases/latest/download/uv-x86_64-apple-darwin.tar.gz";
#[cfg(not(target_os = "macos"))]
const FFMPEG_ZIP: &str = "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip";
#[cfg(not(target_os = "macos"))]
const FFMPEG_VERSION_URL: &str = "https://www.gyan.dev/ffmpeg/builds/release-version";
/// gyan.dev builds for Windows only. On a Mac, ffmpeg and ffprobe come from
/// martin-riedl.de's release builds, each zip with a published SHA-256 (same
/// server caveat as gyan.dev).
#[cfg(target_os = "macos")]
const FFMPEG_MAC_SITE: &str = "https://ffmpeg.martin-riedl.de";
#[cfg(target_os = "macos")]
const FFMPEG_MAC_ARCH: &str = if cfg!(target_arch = "aarch64") {
    "arm64"
} else {
    "amd64"
};
/// Deno, which yt-dlp needs to read YouTube's player (without it YouTube
/// downloads fail). The zip for this system, checked against Deno's own
/// published `.sha256sum`.
const DENO_LATEST_URL: &str = "https://dl.deno.land/release-latest.txt";
const DENO_TARGET: &str = if cfg!(windows) {
    "x86_64-pc-windows-msvc"
} else if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
    "aarch64-apple-darwin"
} else if cfg!(target_os = "macos") {
    "x86_64-apple-darwin"
} else if cfg!(target_arch = "aarch64") {
    "aarch64-unknown-linux-gnu"
} else {
    "x86_64-unknown-linux-gnu"
};
/// `.exe` on Windows, nothing on macOS and Android.
pub const EXE: &str = std::env::consts::EXE_SUFFIX;
/// Where a venv keeps its programs.
const VENV_BIN: &str = if cfg!(windows) { "Scripts" } else { "bin" };

/// A program's file name on this system: `ffmpeg.exe` or `ffmpeg`.
pub fn exe(name: &str) -> String {
    format!("{name}{EXE}")
}
const PYTHON_VERSION: &str = "3.12";
/// How often the automatic check may run.
/// How `activate` starts its error when the new copy fails its check.
const CHECK_FAILED: &str = "The new copy failed its check, so the old one stays: ";
pub const CHECK_EVERY: Duration = Duration::from_secs(24 * 60 * 60);

// ── Where things live ───────────────────────────────────────────────────────

/// `deps\` next to the exe, or `SPOUT_DEPS_DIR` when set (tests). On a Mac
/// `deps/` sits with the settings in `~/Library/Application Support/Spout`:
/// writing into the app bundle would break its signature.
pub fn root() -> PathBuf {
    if let Some(dir) = std::env::var_os("SPOUT_DEPS_DIR") {
        return PathBuf::from(dir);
    }
    if cfg!(target_os = "macos") {
        return settings::data_dir().join("deps");
    }
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.join("deps")))
        .unwrap_or_else(|| PathBuf::from("deps"))
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct DepsState {
    /// Folder name of the live venv, e.g. `venv-20261201-101500`.
    pub venv: Option<String>,
    /// Folder name of the live ffmpeg, e.g. `ffmpeg-9.1-20261201-101500`.
    pub ffmpeg: Option<String>,
    pub uv_version: Option<String>,
    pub spotdl_version: Option<String>,
    pub ytdlp_version: Option<String>,
    pub ffmpeg_version: Option<String>,
    /// The venv an update replaced, kept one generation for "Roll back".
    pub previous_venv: Option<String>,
    pub previous_spotdl_version: Option<String>,
    pub previous_ytdlp_version: Option<String>,
    /// The newest PyPI versions already tried. spotDL pins its own
    /// dependencies (4.6 wants yt-dlp<2027), so a rebuild can end on an older
    /// version than PyPI shows; this stops the same rebuild every day.
    pub spotdl_seen: Option<String>,
    pub ytdlp_seen: Option<String>,
    /// The version of Spout's own spotDL build that was last built into a
    /// venv (even one that was rolled back), so it is not built twice.
    pub spotdl_wheel_tried: Option<String>,
    /// Folder name of the live Deno, e.g. `deno-2.9.9-20261209-101500`.
    pub deno: Option<String>,
    pub deno_version: Option<String>,
    /// The newest Deno already tried, so a release that fails its check is
    /// not downloaded again every day.
    pub deno_seen: Option<String>,
    /// Local time of the last completed update check.
    pub last_check: Option<String>,
    pub last_error: Option<String>,
}

pub fn load_state(root: &Path) -> DepsState {
    settings::read_json(&root.join("state.json")).0
}

fn change_state(root: &Path, f: impl FnOnce(&mut DepsState)) -> Result<DepsState, String> {
    let mut st = load_state(root);
    f(&mut st);
    settings::write_json(&root.join("state.json"), &st)?;
    Ok(st)
}

pub fn uv_exe(root: &Path) -> PathBuf {
    root.join("uv").join(exe("uv"))
}

/// A program in a venv, by its bare name (`spotdl`).
fn venv_tool(root: &Path, venv: &str, tool: &str) -> PathBuf {
    root.join(venv).join(VENV_BIN).join(exe(tool))
}

pub fn managed_spotdl(root: &Path, st: &DepsState) -> Option<PathBuf> {
    st.venv.as_deref().map(|v| venv_tool(root, v, "spotdl"))
}

pub fn managed_ffmpeg(root: &Path, st: &DepsState) -> Option<PathBuf> {
    st.ffmpeg
        .as_deref()
        .map(|f| root.join(f).join("bin").join(exe("ffmpeg")))
}

pub fn managed_deno(root: &Path, st: &DepsState) -> Option<PathBuf> {
    st.deno.as_deref().map(|d| root.join(d).join(exe("deno")))
}

/// Settings with empty tool paths filled in with Spout's own copies. An empty
/// path means "use the built-in one"; a typed path always wins.
pub fn resolve(s: &Settings) -> Settings {
    if cfg!(target_os = "android") {
        return crate::android::resolve(s);
    }
    let root = root();
    let st = load_state(&root);
    let mut r = s.clone();
    let show = |p: Option<PathBuf>| {
        p.map(|p| p.to_string_lossy().into_owned())
            .unwrap_or_default()
    };
    if r.spotdl_path.trim().is_empty() {
        r.spotdl_path = show(managed_spotdl(&root, &st));
    }
    if r.ffmpeg_path.trim().is_empty() {
        r.ffmpeg_path = show(managed_ffmpeg(&root, &st));
    }
    r
}

/// True when every built-in tool the settings rely on is installed.
pub fn ready(s: &Settings) -> bool {
    if cfg!(target_os = "android") {
        return crate::android::ready(&root());
    }
    let r = resolve(s);
    let ok = |p: &str| !p.trim().is_empty() && Path::new(p.trim()).is_file();
    ok(&r.spotdl_path) && ok(&r.ffmpeg_path)
}

/// Spout's own Deno is not there yet (desktop only). Downloads still run
/// without it; the tools watch installs it once per launch and with the
/// daily check.
pub fn deno_missing() -> bool {
    let root = root();
    !cfg!(target_os = "android")
        && !managed_deno(&root, &load_state(&root)).is_some_and(|p| p.is_file())
}

// ── Versions ────────────────────────────────────────────────────────────────

/// Numeric parts of a version (`v4.2.11` → [4, 2, 11]), trailing zeros
/// dropped so `9.1` and `9.1.0` compare equal. Text after a number ends it.
pub fn version_key(v: &str) -> Vec<u64> {
    let mut key: Vec<u64> = v
        .trim()
        .trim_start_matches(['v', 'V'])
        .split(['.', '-', '+'])
        .map_while(|part| {
            let digits: String = part.chars().take_while(char::is_ascii_digit).collect();
            digits.parse().ok()
        })
        .collect();
    while key.last() == Some(&0) {
        key.pop();
    }
    key
}

/// True when `latest` is a newer version than `installed`.
pub fn is_newer(latest: &str, installed: &str) -> bool {
    let latest = version_key(latest);
    !latest.is_empty() && latest > version_key(installed)
}

/// True when `latest` is worth a rebuild: newer than what is installed and
/// than what an earlier rebuild already tried.
pub fn needs_update(latest: &str, installed: &str, seen: Option<&str>) -> bool {
    is_newer(latest, installed) && seen.is_none_or(|seen| is_newer(latest, seen))
}

#[cfg_attr(target_os = "macos", allow(dead_code))]
/// `9.1` from gyan.dev's folder name `ffmpeg-9.1-essentials_build`.
fn ffmpeg_version_from_folder(name: &str) -> Option<String> {
    let v = name.strip_prefix("ffmpeg-")?.split("-essentials").next()?;
    plain_version(v).then(|| v.to_string())
}

/// Digits and dots only (`9.1`, `v2.9.9`): a version from the network that
/// goes into a URL or a folder name can then hold no `/`, `\` or `..`.
pub fn plain_version(v: &str) -> bool {
    let v = v.strip_prefix('v').unwrap_or(v);
    !version_key(v).is_empty()
        && !v.contains("..")
        && v.chars().all(|c| c.is_ascii_digit() || c == '.')
}

// ── Swap and roll back ──────────────────────────────────────────────────────

/// Make the freshly built folder `new_name` (inside `root`) live, but only if
/// `smoke` passes on it. `point` records it in the state and returns the
/// folder it replaces, which is deleted afterwards. On any failure the new
/// folder is deleted and the state, and the old install, stay as they were.
/// Whatever `smoke` learns (the versions it saw) is handed to `point`.
pub fn activate<T>(
    root: &Path,
    new_name: &str,
    smoke: impl FnOnce(&Path) -> Result<T, String>,
    point: impl FnOnce(&mut DepsState, T) -> Option<String>,
) -> Result<(), String> {
    let new_dir = root.join(new_name);
    let seen = match smoke(&new_dir) {
        Ok(seen) => seen,
        Err(e) => {
            let _ = std::fs::remove_dir_all(&new_dir);
            return Err(format!("{CHECK_FAILED}{e}"));
        }
    };
    let mut old: Option<String> = None;
    if let Err(e) = change_state(root, |st| old = point(st, seen)) {
        let _ = std::fs::remove_dir_all(&new_dir);
        return Err(e);
    }
    if let Some(old) = old.filter(|o| o != new_name) {
        // A locked file (a player holding ffmpeg) only delays this; the next
        // run's clean-up finishes it.
        let _ = std::fs::remove_dir_all(root.join(old));
    }
    Ok(())
}

/// Point the state at a new venv, keeping the one it replaces as the
/// previous one. Returns the venv that falls out (two generations back).
pub fn replace_venv(st: &mut DepsState, name: &str, spotdl: &str, ytdlp: &str) -> Option<String> {
    let dropped = st.previous_venv.take();
    st.previous_venv = st.venv.replace(name.to_string());
    st.previous_spotdl_version = st.spotdl_version.replace(spotdl.to_string());
    st.previous_ytdlp_version = st.ytdlp_version.replace(ytdlp.to_string());
    dropped
}

/// Keep `seen` at the newer of itself and `v`.
fn raise(seen: &mut Option<String>, v: Option<String>) {
    if let Some(v) = v {
        if seen.as_deref().is_none_or(|s| is_newer(&v, s)) {
            *seen = Some(v);
        }
    }
}

/// True for a spotDL that Spout built itself (`<version>+spout.<n>`). Only
/// these may become Spout's live spotDL: stock spotDL from PyPI lacks the
/// changes Spout relies on, so neither an update nor a roll back may land on it.
pub fn is_spout_build(version: &str) -> bool {
    version.split_once("+spout.").is_some_and(|(base, n)| {
        !base.is_empty() && !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit())
    })
}

/// The previous venv, when it exists and holds a Spout build of spotDL.
fn rollback_target(root: &Path, st: &DepsState) -> Option<String> {
    st.previous_venv.clone().filter(|p| {
        venv_tool(root, p, "spotdl").is_file()
            && st
                .previous_spotdl_version
                .as_deref()
                .is_some_and(is_spout_build)
    })
}

/// Switch back to the previous venv. The version left behind counts as
/// tried, so the daily check does not install it again; a newer one will be.
/// Only to another Spout build: never back to stock spotDL.
pub fn roll_back(root: &Path) -> Result<(), String> {
    if cfg!(target_os = "android") {
        return Err("On Android, spotDL updates come with app updates.".into());
    }
    let _lock = InstallLock::take(root)?;
    let st = load_state(root);
    let prev = rollback_target(root, &st)
        .ok_or("There is no earlier Spout build of spotDL to go back to.")?;
    change_state(root, |st| {
        let left_sp = st.spotdl_version.take();
        let left_yt = st.ytdlp_version.take();
        st.previous_venv = st.venv.replace(prev);
        st.spotdl_version = st.previous_spotdl_version.take();
        st.ytdlp_version = st.previous_ytdlp_version.take();
        st.previous_spotdl_version = left_sp.clone();
        st.previous_ytdlp_version = left_yt.clone();
        raise(&mut st.spotdl_seen, left_sp);
        raise(&mut st.ytdlp_seen, left_yt);
    })?;
    Ok(())
}

/// Folder names in `root` starting with `prefix`, newest first (the names
/// end in a sortable time stamp).
fn folders(root: &Path, prefix: &str) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(root)
        .map(|entries| {
            entries
                .flatten()
                .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
                .map(|e| e.file_name().to_string_lossy().into_owned())
                .filter(|n| n.starts_with(prefix))
                .collect()
        })
        .unwrap_or_default();
    names.sort_by(|a, b| b.cmp(a));
    names
}

/// `9.1` from Spout's own folder name `ffmpeg-9.1-20261201-101500`.
fn ffmpeg_version_from_live_folder(name: &str) -> Option<String> {
    let mut parts = name.strip_prefix("ffmpeg-")?.rsplitn(3, '-');
    parts.next()?;
    parts.next()?;
    parts.next().map(str::to_string)
}

/// The version a tool prints, or None when it does not run.
pub fn probe(exe: &Path) -> Option<String> {
    let name = exe
        .file_name()
        .map(|n| n.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();
    let arg = if name.starts_with("ff") {
        "-version"
    } else {
        "--version"
    };
    tool_version(exe, arg, 120).ok()
}

/// When the state no longer says which venv or ffmpeg is live (state.json
/// was damaged and set aside), rebuild it from the folders: the newest one
/// that runs is live, the next venv that runs is the previous one. Without
/// this the clean-up would see every folder as a leftover.
pub fn recover_state(root: &Path, check: &dyn Fn(&Path) -> Option<String>) {
    let st = load_state(root);
    let mut new = st.clone();
    if st.venv.is_none() {
        let mut working = folders(root, "venv-").into_iter().filter_map(|name| {
            // Only Spout's own spotDL build may be recovered as live or as
            // the roll-back target; a stock spotDL is never picked.
            let sp = check(&venv_tool(root, &name, "spotdl")).filter(|v| is_spout_build(v))?;
            let yt = check(&venv_tool(root, &name, "yt-dlp"));
            Some((name, sp, yt))
        });
        if let Some((name, sp, yt)) = working.next() {
            new.venv = Some(name);
            new.spotdl_version = Some(sp);
            new.ytdlp_version = yt;
        }
        if let Some((name, sp, yt)) = working.next() {
            new.previous_venv = Some(name);
            new.previous_spotdl_version = Some(sp);
            new.previous_ytdlp_version = yt;
        }
    }
    if st.ffmpeg.is_none() {
        if let Some(name) = folders(root, "ffmpeg-")
            .into_iter()
            .find(|n| check(&root.join(n).join("bin").join(exe("ffmpeg"))).is_some())
        {
            new.ffmpeg_version = ffmpeg_version_from_live_folder(&name);
            new.ffmpeg = Some(name);
        }
    }
    if st.deno.is_none() {
        if let Some((name, v)) = folders(root, "deno-")
            .into_iter()
            .find_map(|n| Some((n.clone(), check(&root.join(&n).join(exe("deno")))?)))
        {
            new.deno_version = Some(deno_version(&v));
            new.deno = Some(name);
        }
    }
    if new != st {
        let _ = change_state(root, |s| *s = new);
    }
}

/// Delete leftovers: staging folders, partial downloads and venv / ffmpeg
/// folders the state does not point at. Only ever inside `root`. A kind the
/// state has no pointer for is left alone: then the state is what is wrong.
pub fn clean_up(root: &Path) {
    let st = load_state(root);
    let keep = [
        st.venv.clone(),
        st.previous_venv.clone(),
        st.ffmpeg.clone(),
        st.deno.clone(),
    ];
    let Ok(entries) = std::fs::read_dir(root) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let ours = (name.starts_with("venv-") && st.venv.is_some())
            || (name.starts_with("ffmpeg-") && st.ffmpeg.is_some())
            || (name.starts_with("deno-") && st.deno.is_some())
            || name.starts_with(".staging-");
        if ours && !keep.iter().any(|k| k.as_deref() == Some(name.as_str())) {
            let _ = std::fs::remove_dir_all(entry.path());
        }
        if name == ".download" {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}

// ── Network ─────────────────────────────────────────────────────────────────

/// The proxy first when it is on, then a direct connection.
fn routes(s: &Settings) -> Vec<Option<String>> {
    if s.proxy_enabled {
        vec![Some(s.proxy_url.trim().to_string()), None]
    } else {
        vec![None]
    }
}

/// `overall` caps the whole request, body included: a proxy that stops
/// sending without closing must not hang an install for ever (it did once).
fn agent(proxy: Option<&str>, overall: Duration) -> ureq::Agent {
    let mut b = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(15))
        .timeout_read(Duration::from_secs(60))
        .timeout_write(Duration::from_secs(60))
        .timeout(overall)
        .user_agent("Spout (spotDL front-end)")
        // Every download is https; a redirect must not drop to http.
        .https_only(true);
    if let Some(p) = proxy.and_then(|p| ureq::Proxy::new(p).ok()) {
        b = b.proxy(p);
    }
    b.build()
}

fn fetch_text(s: &Settings, url: &str) -> Result<String, String> {
    let mut last = String::new();
    for route in routes(s) {
        match agent(route.as_deref(), Duration::from_secs(60))
            .get(url)
            .call()
        {
            Ok(resp) => return resp.into_string().map_err(|e| format!("{url}: {e}")),
            Err(ureq::Error::Status(code, _)) => return Err(format!("{url} answered HTTP {code}")),
            Err(e) => last = e.to_string(),
        }
    }
    Err(format!("Could not reach {url}: {last}"))
}

/// Download to `<dest>.part`, then rename into place. Tries the proxy, then
/// a direct connection; a broken transfer leaves no file behind.
fn download(
    s: &Settings,
    url: &str,
    dest: &Path,
    progress: &mut dyn FnMut(u64, Option<u64>),
) -> Result<(), String> {
    if let Some(dir) = dest.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let part = dest.with_extension("part");
    let mut last = String::new();
    for route in routes(s) {
        let attempt = (|| -> Result<(), String> {
            let resp = agent(route.as_deref(), Duration::from_secs(30 * 60))
                .get(url)
                .call()
                .map_err(|e| e.to_string())?;
            let total = resp.header("Content-Length").and_then(|v| v.parse().ok());
            let mut reader = resp.into_reader();
            let mut file = std::fs::File::create(&part).map_err(|e| e.to_string())?;
            let mut buf = vec![0u8; 256 * 1024];
            let mut done = 0u64;
            let mut last_tick = Instant::now();
            loop {
                let n = reader.read(&mut buf).map_err(|e| e.to_string())?;
                if n == 0 {
                    break;
                }
                file.write_all(&buf[..n]).map_err(|e| e.to_string())?;
                done += n as u64;
                if last_tick.elapsed() > Duration::from_millis(250) {
                    progress(done, total);
                    last_tick = Instant::now();
                }
            }
            file.sync_all().map_err(|e| e.to_string())?;
            if total.is_some_and(|t| t != done) {
                return Err(format!(
                    "the transfer stopped at {done} of {} bytes",
                    total.unwrap_or(0)
                ));
            }
            progress(done, total);
            Ok(())
        })();
        match attempt {
            Ok(()) => {
                return std::fs::rename(&part, dest)
                    .map_err(|e| format!("Could not save {}: {e}", dest.display()))
            }
            Err(e) => {
                let _ = std::fs::remove_file(&part);
                last = e;
            }
        }
    }
    Err(format!("Could not download {url}: {last}"))
}

pub fn sha256_file(path: &Path) -> Result<String, String> {
    let mut f = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 256 * 1024];
    loop {
        let n = f.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(h.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

/// The first SHA-256 in a checksum file: `<hash>  <name>` (sha256sum) or
/// PowerShell's `Hash      : <HASH>` (Deno's Windows zip).
pub fn sha_in(text: &str) -> Option<String> {
    text.split(|c: char| c.is_whitespace() || c == ':')
        .find(|w| w.len() == 64 && w.chars().all(|c| c.is_ascii_hexdigit()))
        .map(str::to_ascii_lowercase)
}

/// Download `url` and check it against the hash published at `sum_url`.
fn download_verified(
    s: &Settings,
    url: &str,
    sum_url: &str,
    dest: &Path,
    progress: &mut dyn FnMut(u64, Option<u64>),
) -> Result<(), String> {
    let want = sha_in(&fetch_text(s, sum_url)?)
        .ok_or_else(|| format!("{sum_url} did not hold a SHA-256"))?;
    download(s, url, dest, progress)?;
    let got = sha256_file(dest)?;
    if got != want {
        let _ = std::fs::remove_file(dest);
        return Err(format!(
            "{url} did not match its published SHA-256, so it was thrown away"
        ));
    }
    Ok(())
}

/// Unpack the entries `pick` accepts. `pick` maps an entry name to a path
/// relative to `into` that it builds itself, so a hostile name cannot escape.
fn unzip(
    zip_path: &Path,
    into: &Path,
    pick: impl Fn(&str) -> Option<PathBuf>,
) -> Result<Vec<String>, String> {
    let file = std::fs::File::open(zip_path).map_err(|e| e.to_string())?;
    let mut zip = zip::ZipArchive::new(file)
        .map_err(|e| format!("{} is not a readable zip: {e}", zip_path.display()))?;
    let mut names = Vec::new();
    for i in 0..zip.len() {
        let mut entry = zip.by_index(i).map_err(|e| e.to_string())?;
        let name = entry.name().map_err(|e| e.to_string())?.to_string();
        names.push(name.clone());
        let Some(rel) = pick(&name) else { continue };
        let out = into.join(rel);
        if let Some(dir) = out.parent() {
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        let mut f = std::fs::File::create(&out).map_err(|e| e.to_string())?;
        std::io::copy(&mut entry, &mut f).map_err(|e| format!("Could not unpack {name}: {e}"))?;
        // The Mac zips mark ffmpeg and ffprobe as programs; keep that.
        // Only programs are picked, so a zip that records no mode still
        // gives a program.
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = entry.unix_mode().map_or(0o755, |m| m & 0o755 | 0o700);
            let _ = std::fs::set_permissions(&out, std::fs::Permissions::from_mode(mode));
        }
    }
    Ok(names)
}

/// Unpack uv's `.tar.gz` (`uv-<target>/uv`, `uvx`) flat into `into` with the
/// system's own tar.
#[cfg(target_os = "macos")]
fn untar(archive: &Path, into: &Path) -> Result<(), String> {
    std::fs::create_dir_all(into).map_err(|e| e.to_string())?;
    let ok = Command::new("/usr/bin/tar")
        .arg("-xzf")
        .arg(archive)
        .arg("-C")
        .arg(into)
        .arg("--strip-components=1")
        .arg("--no-same-owner")
        .status()
        .is_ok_and(|st| st.success());
    ok.then_some(())
        .ok_or_else(|| format!("{} could not be unpacked", archive.display()))
}

fn stamp() -> String {
    chrono::Local::now().format("%Y%m%d-%H%M%S").to_string()
}

/// What a tool prints, killed after `secs` if it hangs.
fn tool_output(exe: &Path, args: &[&str], secs: u64) -> Result<String, String> {
    if !exe.is_file() {
        return Err(format!("{} is missing", exe.display()));
    }
    let mut cmd = quiet_command(exe);
    cmd.args(args);
    let out = output_within(cmd, Duration::from_secs(secs))
        .ok_or_else(|| format!("{} did not answer", exe.display()))?;
    let text = String::from_utf8_lossy(&out.stdout).into_owned();
    if out.status.success() && !text.trim().is_empty() {
        Ok(text)
    } else {
        Err(format!("{} {} failed", exe.display(), args.join(" ")))
    }
}

/// Version line of a tool, killed after `secs` if it hangs.
fn tool_version(exe: &Path, arg: &str, secs: u64) -> Result<String, String> {
    let text = tool_output(exe, &[arg], secs)?;
    Ok(text.lines().next().unwrap_or_default().trim().to_string())
}

/// spotDL's `download --help` lists the flags Spout's parser depends on. A
/// spotDL that dropped them would run but report nothing Spout understands.
pub fn help_has_needed_flags(help: &str) -> bool {
    help.contains("--simple-tui") && help.contains("--print-errors")
}

/// True unless Spout's own spotDL is installed but does not start (its
/// folder was moved, so the venv points at a Python that is gone).
pub fn healthy(s: &Settings) -> bool {
    if cfg!(target_os = "android") {
        return true;
    }
    if !s.spotdl_path.trim().is_empty() {
        return true;
    }
    let r = resolve(s);
    r.spotdl_path.is_empty() || probe(Path::new(&r.spotdl_path)).is_some()
}

// ── Installing ──────────────────────────────────────────────────────────────

/// One progress report for the Setup screen.
#[derive(Debug, Clone, Serialize)]
pub struct Progress {
    /// `uv`, `spotdl` or `ffmpeg`.
    pub item: &'static str,
    pub stage: String,
    pub done: u64,
    pub total: Option<u64>,
}

pub type Report<'a> = &'a mut dyn FnMut(Progress);

fn say(report: Report, item: &'static str, stage: impl Into<String>) {
    report(Progress {
        item,
        stage: stage.into(),
        done: 0,
        total: None,
    });
}

/// `uv.exe`, downloading it if it is missing or broken. Returns its version.
fn ensure_uv(root: &Path, s: &Settings, report: Report) -> Result<String, String> {
    if let Ok(v) = tool_version(&uv_exe(root), "--version", 20) {
        let v = v
            .trim_start_matches("uv ")
            .split_whitespace()
            .next()
            .unwrap_or_default()
            .to_string();
        // A rebuilt state (see recover_state) does not know it yet.
        if load_state(root).uv_version.as_deref() != Some(v.as_str()) {
            change_state(root, |st| st.uv_version = Some(v.clone()))?;
        }
        return Ok(v);
    }
    let zip = root.join(".download").join("uv.archive");
    say(report, "uv", "Downloading uv");
    download_verified(
        s,
        UV_ARCHIVE,
        &format!("{UV_ARCHIVE}.sha256"),
        &zip,
        &mut |done, total| {
            report(Progress {
                item: "uv",
                stage: "Downloading uv".into(),
                done,
                total,
            })
        },
    )?;
    let staging = root.join(format!(".staging-uv-{}", stamp()));
    #[cfg(not(target_os = "macos"))]
    let unpacked = unzip(&zip, &staging, |name| {
        (!name.contains('/') && name.to_ascii_lowercase().ends_with(".exe"))
            .then(|| PathBuf::from(name))
    })
    .map(|_| ());
    #[cfg(target_os = "macos")]
    let unpacked = untar(&zip, &staging);
    let _ = std::fs::remove_file(&zip);
    unpacked.inspect_err(|_| {
        let _ = std::fs::remove_dir_all(&staging);
    })?;
    let v = tool_version(&staging.join(exe("uv")), "--version", 20).inspect_err(|_| {
        let _ = std::fs::remove_dir_all(&staging);
    })?;
    // uv has no version folders: swap the folder itself, putting the old one
    // back if the swap fails half way.
    let live = root.join("uv");
    let old = root.join(format!(".staging-uv-old-{}", stamp()));
    let had_old = live.exists() && std::fs::rename(&live, &old).is_ok();
    if let Err(e) = std::fs::rename(&staging, &live) {
        if had_old {
            let _ = std::fs::rename(&old, &live);
        }
        let _ = std::fs::remove_dir_all(&staging);
        return Err(format!("Could not put uv in place: {e}"));
    }
    let _ = std::fs::remove_dir_all(&old);
    let v = v
        .trim_start_matches("uv ")
        .split_whitespace()
        .next()
        .unwrap_or_default()
        .to_string();
    change_state(root, |st| st.uv_version = Some(v.clone()))?;
    Ok(v)
}

/// Run uv with its downloads, cache and Pythons kept inside `root`. Through
/// the proxy first, then direct.
fn run_uv(
    root: &Path,
    s: &Settings,
    args: &[&std::ffi::OsStr],
    report: Report,
) -> Result<(), String> {
    let mut last = String::new();
    for route in routes(s) {
        let mut cmd: Command = quiet_command(uv_exe(root));
        cmd.args(args)
            .current_dir(root)
            .env("UV_CACHE_DIR", root.join("cache"))
            .env("UV_PYTHON_INSTALL_DIR", root.join("python"))
            .env("UV_PYTHON_PREFERENCE", "only-managed")
            .env("UV_NO_CONFIG", "1")
            .env("UV_NO_PROGRESS", "1");
        for key in [
            "HTTP_PROXY",
            "HTTPS_PROXY",
            "ALL_PROXY",
            "http_proxy",
            "https_proxy",
            "all_proxy",
        ] {
            match &route {
                Some(p) => cmd.env(key, p),
                None => cmd.env_remove(key),
            };
        }
        let mut tail: Vec<String> = Vec::new();
        let code = run_streaming(cmd, &mut |_: &std::process::Child| {}, &mut |line: &str| {
            let line = crate::parser::clean_line(line);
            if !line.is_empty() {
                say(report, "spotdl", line.clone());
                tail.push(line);
                if tail.len() > 6 {
                    tail.remove(0);
                }
            }
        })
        .map_err(|e| format!("Could not start uv: {e}"))?;
        if code == Some(0) {
            return Ok(());
        }
        last = tail.join(" / ");
    }
    Err(format!("uv failed: {last}"))
}

/// Spout's own build of spotDL 4.6 (source: the `spotdl-spout` fork,
/// see its NOTES.md): one cached Spotify session, lyrics next to the
/// download, quick errors. It ships inside Spout and is installed from here.
pub const SPOTDL_WHEEL_VERSION: &str = "4.6.0+spout.1";
const SPOTDL_WHEEL_NAME: &str = "spotdl-4.6.0+spout.1-py3-none-any.whl";
const SPOTDL_WHEEL: &[u8] = include_bytes!("../resources/spotdl-4.6.0+spout.1-py3-none-any.whl");

/// Write the bundled spotDL wheel where uv can install it from.
fn write_wheel(root: &Path) -> Result<PathBuf, String> {
    let dir = root.join(".download");
    let path = dir.join(SPOTDL_WHEEL_NAME);
    std::fs::create_dir_all(&dir)
        .and_then(|()| std::fs::write(&path, SPOTDL_WHEEL))
        .map_err(|e| format!("Could not write {}: {e}", path.display()))?;
    Ok(path)
}

/// True when the live venv holds another spotDL than the one Spout ships
/// and this one was not tried yet (a roll back away from it is respected).
pub fn wants_own_spotdl(st: &DepsState) -> bool {
    st.spotdl_version.as_deref() != Some(SPOTDL_WHEEL_VERSION)
        && st.spotdl_wheel_tried.as_deref() != Some(SPOTDL_WHEEL_VERSION)
}

/// True when Spout manages spotDL, one is installed, and it should be
/// replaced by the build Spout ships (after a Spout update).
pub fn switch_due(s: &Settings) -> bool {
    if cfg!(target_os = "android") {
        return false;
    }
    if !s.spotdl_path.trim().is_empty() {
        return false;
    }
    let root = root();
    let st = load_state(&root);
    managed_spotdl(&root, &st).is_some_and(|p| p.is_file()) && wants_own_spotdl(&st)
}

/// Build a fresh venv with Spout's spotDL and the newest yt-dlp, check it, and
/// make it live. The old venv keeps working until the new one has passed;
/// with `keep_current` it then stays as the previous one for "Roll back".
fn install_venv(
    root: &Path,
    s: &Settings,
    keep_current: bool,
    report: Report,
) -> Result<(), String> {
    let name = format!("venv-{}", stamp());
    let dir = root.join(&name);
    say(
        report,
        "spotdl",
        format!("Setting up Python {PYTHON_VERSION}"),
    );
    let built = (|| {
        run_uv(
            root,
            s,
            &[
                "venv".as_ref(),
                dir.as_os_str(),
                "--python".as_ref(),
                PYTHON_VERSION.as_ref(),
            ],
            report,
        )?;
        say(report, "spotdl", "Installing spotDL and yt-dlp");
        let python = dir.join(VENV_BIN).join(exe("python"));
        let wheel = write_wheel(root)?;
        run_uv(
            root,
            s,
            &[
                "pip".as_ref(),
                "install".as_ref(),
                "--python".as_ref(),
                python.as_os_str(),
                "--upgrade".as_ref(),
                // Spout's own spotDL build; its dependencies come from PyPI.
                wheel.as_os_str(),
                "yt-dlp".as_ref(),
            ],
            report,
        )
    })();
    if let Err(e) = built {
        let _ = std::fs::remove_dir_all(&dir);
        return Err(e);
    }
    say(report, "spotdl", "Checking the new spotDL");
    activate(
        root,
        &name,
        |d| {
            // The first start of spotDL compiles its modules; give it time.
            let spotdl = d.join(VENV_BIN).join(exe("spotdl"));
            let sp = tool_version(&spotdl, "--version", 120)?;
            // Never let a stock spotDL go live in place of Spout's own build.
            if sp != SPOTDL_WHEEL_VERSION {
                return Err(format!(
                    "the new venv has spotDL {sp}, not Spout's own build {SPOTDL_WHEEL_VERSION}"
                ));
            }
            let yt = tool_version(&d.join(VENV_BIN).join(exe("yt-dlp")), "--version", 60)?;
            let help = tool_output(&spotdl, &["download", "--help"], 60)?;
            if !help_has_needed_flags(&help) {
                return Err(format!(
                    "spotDL {sp} no longer has --simple-tui or --print-errors, which Spout reads"
                ));
            }
            Ok((sp, yt))
        },
        |st, (sp, yt)| {
            if keep_current {
                replace_venv(st, &name, &sp, &yt)
            } else {
                // The current one is broken: let it go, keep the previous.
                st.spotdl_version = Some(sp);
                st.ytdlp_version = Some(yt);
                st.venv.replace(name.clone())
            }
        },
    )
}

/// Download, verify and unpack the newest ffmpeg + ffprobe into a staging
/// folder (gyan.dev's one zip). Returns the version.
#[cfg(not(target_os = "macos"))]
fn fetch_ffmpeg(
    s: &Settings,
    staging: &Path,
    zip: &Path,
    report: Report,
) -> Result<String, String> {
    say(report, "ffmpeg", "Downloading ffmpeg");
    download_verified(
        s,
        FFMPEG_ZIP,
        &format!("{FFMPEG_ZIP}.sha256"),
        zip,
        &mut |done, total| {
            report(Progress {
                item: "ffmpeg",
                stage: "Downloading ffmpeg".into(),
                done,
                total,
            })
        },
    )?;
    say(report, "ffmpeg", "Unpacking ffmpeg");
    let names = unzip(zip, staging, |name| {
        let (_, file) = name.rsplit_once("/bin/")?;
        ["ffmpeg.exe", "ffprobe.exe"]
            .contains(&file)
            .then(|| PathBuf::from("bin").join(file))
    })?;
    Ok(names
        .first()
        .and_then(|n| n.split('/').next())
        .and_then(ffmpeg_version_from_folder)
        .unwrap_or_else(|| "unknown".into()))
}

/// The Mac builds: one zip each for ffmpeg and ffprobe.
#[cfg(target_os = "macos")]
fn fetch_ffmpeg(
    s: &Settings,
    staging: &Path,
    zip: &Path,
    report: Report,
) -> Result<String, String> {
    let (folder, version) =
        mac_ffmpeg_release(&fetch_text(s, FFMPEG_MAC_SITE)?, FFMPEG_MAC_ARCH)
            .ok_or("The ffmpeg download page lists no release build for this Mac")?;
    for tool in ["ffmpeg", "ffprobe"] {
        let stage = format!("Downloading {tool}");
        say(report, "ffmpeg", stage.clone());
        let url = format!("{FFMPEG_MAC_SITE}{folder}/{tool}.zip");
        download_verified(
            s,
            &url,
            &format!("{url}.sha256"),
            zip,
            &mut |done, total| {
                report(Progress {
                    item: "ffmpeg",
                    stage: stage.clone(),
                    done,
                    total,
                })
            },
        )?;
        unzip(zip, staging, |name| {
            (name == tool).then(|| PathBuf::from("bin").join(tool))
        })?;
    }
    Ok(version)
}

/// The newest release build on martin-riedl.de's page for `arch`: its folder
/// (`/download/macos/arm64/1795207104_9.1`) and version. Snapshot builds
/// (`…_N-129481-g…`) are skipped.
pub fn mac_ffmpeg_release(page: &str, arch: &str) -> Option<(String, String)> {
    let prefix = format!("/download/macos/{arch}/");
    page.match_indices(&prefix)
        .filter_map(|(i, _)| {
            let rest = &page[i + prefix.len()..];
            let folder = &rest[..rest.find('/')?];
            let (time, version) = folder.split_once('_')?;
            let time: u64 = time.parse().ok()?;
            let release = version.chars().all(|c| c.is_ascii_digit() || c == '.')
                && !version_key(version).is_empty();
            release.then(|| (time, format!("{prefix}{folder}"), version.to_string()))
        })
        .max_by_key(|(time, ..)| *time)
        .map(|(_, folder, version)| (folder, version))
}

/// The newest ffmpeg release's version.
fn latest_ffmpeg(s: &Settings) -> Result<String, String> {
    #[cfg(not(target_os = "macos"))]
    return fetch_text(s, FFMPEG_VERSION_URL).map(|v| v.trim().to_string());
    #[cfg(target_os = "macos")]
    mac_ffmpeg_release(&fetch_text(s, FFMPEG_MAC_SITE)?, FFMPEG_MAC_ARCH)
        .map(|(_, v)| v)
        .ok_or_else(|| "The ffmpeg download page lists no release build for this Mac".into())
}

/// Download, verify and unpack the newest ffmpeg + ffprobe, check them, and
/// make them live.
fn install_ffmpeg(root: &Path, s: &Settings, report: Report) -> Result<(), String> {
    let zip = root.join(".download").join("ffmpeg.zip");
    let staging = root.join(format!(".staging-ffmpeg-{}", stamp()));
    let fetched = fetch_ffmpeg(s, &staging, &zip, report);
    let _ = std::fs::remove_file(&zip);
    let version = fetched.inspect_err(|_| {
        let _ = std::fs::remove_dir_all(&staging);
    })?;
    let name = format!("ffmpeg-{version}-{}", stamp());
    std::fs::rename(&staging, root.join(&name)).map_err(|e| {
        let _ = std::fs::remove_dir_all(&staging);
        format!("Could not put ffmpeg in place: {e}")
    })?;
    say(report, "ffmpeg", "Checking the new ffmpeg");
    activate(
        root,
        &name,
        |d| {
            tool_version(&d.join("bin").join(exe("ffmpeg")), "-version", 30)?;
            tool_version(&d.join("bin").join(exe("ffprobe")), "-version", 30).map(|_| ())
        },
        |st, ()| {
            st.ffmpeg_version = Some(version.clone());
            st.ffmpeg.replace(name.clone())
        },
    )
}

/// `2.9.9` from `deno 2.9.9 (stable, release, …)` or `v2.9.9`.
fn deno_version(text: &str) -> String {
    text.trim()
        .trim_start_matches("deno ")
        .trim_start_matches('v')
        .split_whitespace()
        .next()
        .unwrap_or_default()
        .to_string()
}

/// Download, verify and unpack Deno `version` (`v2.9.9`), check it, and make
/// it live.
fn install_deno(root: &Path, s: &Settings, version: &str, report: Report) -> Result<(), String> {
    let url = format!("https://dl.deno.land/release/{version}/deno-{DENO_TARGET}.zip");
    let zip = root.join(".download").join("deno.zip");
    say(report, "deno", "Downloading Deno");
    let fetched = download_verified(
        s,
        &url,
        &format!("{url}.sha256sum"),
        &zip,
        &mut |done, total| {
            report(Progress {
                item: "deno",
                stage: "Downloading Deno".into(),
                done,
                total,
            })
        },
    );
    let staging = root.join(format!(".staging-deno-{}", stamp()));
    let name = format!("deno-{}-{}", deno_version(version), stamp());
    let unpacked = fetched
        .and_then(|()| {
            unzip(&zip, &staging, |n| {
                (n == exe("deno")).then(|| PathBuf::from(n))
            })
        })
        .and_then(|_| std::fs::rename(&staging, root.join(&name)).map_err(|e| e.to_string()));
    let _ = std::fs::remove_file(&zip);
    unpacked.inspect_err(|_| {
        let _ = std::fs::remove_dir_all(&staging);
    })?;
    say(report, "deno", "Checking the new Deno");
    activate(
        root,
        &name,
        |d| tool_version(&d.join(exe("deno")), "--version", 60).map(|v| deno_version(&v)),
        |st, v| {
            st.deno_version = Some(v);
            st.deno.replace(name.clone())
        },
    )
}

fn pypi_version(s: &Settings, package: &str) -> Result<String, String> {
    let text = fetch_text(s, &format!("https://pypi.org/pypi/{package}/json"))?;
    let json: serde_json::Value = serde_json::from_str(&text).map_err(|e| e.to_string())?;
    json["info"]["version"]
        .as_str()
        .map(str::to_string)
        .ok_or_else(|| format!("PyPI gave no version for {package}"))
}

/// Install whatever is missing, and with `check` also look for newer
/// versions and install them. Tools the user pointed at in Settings are left
/// alone. Errors are collected so one failing source does not stop the rest.
pub fn ensure(s: &Settings, root: &Path, check: bool, outer: Report) -> Result<(), String> {
    if cfg!(target_os = "android") {
        return crate::android::ensure(root, outer);
    }
    std::fs::create_dir_all(root)
        .map_err(|e| format!("Could not create {}: {e}", root.display()))?;
    // One installer at a time: a second Spout (or --bootstrap) would delete
    // the first one's half-finished download in clean_up.
    let lock = InstallLock::take(root)?;
    // Progress keeps the lock fresh, so a long install is never taken for a
    // crashed one.
    let mut touched = Instant::now();
    let mut keep_fresh = |p: Progress| {
        if touched.elapsed() > Duration::from_secs(60) {
            touched = Instant::now();
            lock.touch();
        }
        outer(p)
    };
    let report: Report = &mut keep_fresh;
    recover_state(root, &probe);
    clean_up(root);
    let mut errors: Vec<String> = Vec::new();

    if s.spotdl_path.trim().is_empty() {
        let step = (|| -> Result<(), String> {
            ensure_uv(root, s, report)?;
            let st = load_state(root);
            // Started, not just present: a moved folder leaves a venv whose
            // Python is gone.
            let installed = managed_spotdl(root, &st)
                .is_some_and(|p| tool_version(&p, "--version", 120).is_ok());
            // A Spout update brought its own spotDL: replace the one in use.
            let switch = installed && wants_own_spotdl(&st);
            let mut latest: Option<String> = None;
            if installed && check {
                // spotDL itself comes with Spout; only yt-dlp is on PyPI.
                say(report, "spotdl", "Looking for a newer yt-dlp");
                match pypi_version(s, "yt-dlp") {
                    Ok(yt) => {
                        if needs_update(
                            &yt,
                            st.ytdlp_version.as_deref().unwrap_or("0"),
                            st.ytdlp_seen.as_deref(),
                        ) {
                            latest = Some(yt);
                        }
                    }
                    Err(_) if switch => {}
                    Err(e) => return Err(e),
                }
            }
            if installed && !switch && latest.is_none() {
                return Ok(());
            }
            let result = install_venv(root, s, installed, report);
            // What was tried counts as seen when it was built, even if it
            // failed the check: the same versions are not rebuilt every day.
            let built = match &result {
                Ok(()) => true,
                Err(e) => e.starts_with(CHECK_FAILED),
            };
            if built {
                change_state(root, |st| {
                    st.spotdl_wheel_tried = Some(SPOTDL_WHEEL_VERSION.into());
                    raise(&mut st.ytdlp_seen, latest);
                })?;
            }
            result?;
            // Old wheels in uv's cache are no use once the venv is built.
            let _ = run_uv(root, s, &["cache".as_ref(), "prune".as_ref()], &mut |_| {});
            Ok(())
        })();
        if let Err(e) = step {
            // Said at once, so a run that is cut short still shows why.
            say(report, "spotdl", format!("Failed: {e}"));
            errors.push(format!("spotDL: {e}"));
        }
        say(report, "spotdl", "");
    }

    if s.ffmpeg_path.trim().is_empty() {
        let step = (|| -> Result<(), String> {
            let st = load_state(root);
            let installed = managed_ffmpeg(root, &st).is_some_and(|p| p.is_file());
            let mut update = false;
            if installed && check {
                say(report, "ffmpeg", "Looking for a newer ffmpeg");
                let latest = latest_ffmpeg(s)?;
                update = is_newer(&latest, st.ffmpeg_version.as_deref().unwrap_or("0"));
            }
            if !installed || update {
                install_ffmpeg(root, s, report)?;
            }
            Ok(())
        })();
        if let Err(e) = step {
            // Said at once, so a run that is cut short still shows why.
            say(report, "ffmpeg", format!("Failed: {e}"));
            errors.push(format!("ffmpeg: {e}"));
        }
        say(report, "ffmpeg", "");
    }

    // Deno for yt-dlp, whatever spotDL is in use.
    let step = (|| -> Result<(), String> {
        let st = load_state(root);
        let installed = managed_deno(root, &st).is_some_and(|p| p.is_file());
        if installed && !check {
            return Ok(());
        }
        say(report, "deno", "Looking for the newest Deno");
        let latest = fetch_text(s, DENO_LATEST_URL)?.trim().to_string();
        if !latest.starts_with('v') || !plain_version(&latest) {
            return Err(format!("{DENO_LATEST_URL} gave no version"));
        }
        let installed_v = st.deno_version.as_deref().unwrap_or("0");
        if !installed || needs_update(&latest, installed_v, st.deno_seen.as_deref()) {
            let result = install_deno(root, s, &latest, report);
            change_state(root, |st| raise(&mut st.deno_seen, Some(latest.clone())))?;
            result?;
        }
        Ok(())
    })();
    if let Err(e) = step {
        say(report, "deno", format!("Failed: {e}"));
        errors.push(format!("Deno: {e}"));
    }
    say(report, "deno", "");

    let error = (!errors.is_empty()).then(|| errors.join("\n"));
    change_state(root, |st| {
        if check {
            st.last_check = Some(chrono::Local::now().format("%Y-%m-%dT%H:%M:%S").to_string());
        }
        st.last_error = error.clone();
    })?;
    error.map_or(Ok(()), Err)
}

/// `deps\.lock` while an install runs; removed when dropped. A lock older
/// than two hours is left over from a crash and is taken over.
struct InstallLock(PathBuf);

impl InstallLock {
    fn take(root: &Path) -> Result<Self, String> {
        let path = root.join(".lock");
        for _ in 0..2 {
            match std::fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&path)
            {
                Ok(_) => return Ok(Self(path)),
                Err(_) => {
                    let stale = std::fs::metadata(&path)
                        .and_then(|m| m.modified())
                        .ok()
                        .and_then(|t| t.elapsed().ok())
                        .is_none_or(|age| age > Duration::from_secs(2 * 60 * 60));
                    if !stale {
                        break;
                    }
                    let _ = std::fs::remove_file(&path);
                }
            }
        }
        Err("Another Spout is installing the tools right now.".into())
    }
}

impl InstallLock {
    /// Mark the lock as still in use.
    fn touch(&self) {
        if let Ok(f) = std::fs::OpenOptions::new().write(true).open(&self.0) {
            let _ = f.set_modified(std::time::SystemTime::now());
        }
    }
}

impl Drop for InstallLock {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

/// True when the last check is older than a day (or never happened).
pub fn check_due(st: &DepsState) -> bool {
    if cfg!(target_os = "android") {
        return false;
    }
    let Some(last) = st.last_check.as_deref() else {
        return true;
    };
    match chrono::NaiveDateTime::parse_from_str(last, "%Y-%m-%dT%H:%M:%S") {
        Ok(t) => {
            let age = chrono::Local::now().naive_local() - t;
            age.num_seconds() < 0 || age.num_seconds() as u64 >= CHECK_EVERY.as_secs()
        }
        Err(_) => true,
    }
}

// ── What the Setup screen shows ─────────────────────────────────────────────

#[derive(Debug, Serialize)]
pub struct Item {
    pub id: &'static str,
    pub name: &'static str,
    pub version: Option<String>,
    pub installed: bool,
    /// The user pointed Settings at their own copy.
    pub custom: bool,
    pub path: String,
}

#[derive(Debug, Serialize)]
pub struct Status {
    pub folder: String,
    pub ready: bool,
    pub items: Vec<Item>,
    pub last_check: Option<String>,
    pub last_error: Option<String>,
    /// The spotDL version "Roll back" would switch to, when there is one.
    pub rollback_to: Option<String>,
}

pub fn status(s: &Settings) -> Status {
    if cfg!(target_os = "android") {
        return crate::android::status(s);
    }
    let root = root();
    let st = load_state(&root);
    let r = resolve(s);
    let spotdl_custom = !s.spotdl_path.trim().is_empty();
    let ffmpeg_custom = !s.ffmpeg_path.trim().is_empty();
    let exists = |p: &str| !p.is_empty() && Path::new(p).is_file();
    let ytdlp = st.venv.as_deref().map(|v| venv_tool(&root, v, "yt-dlp"));
    let deno = managed_deno(&root, &st);
    let items = vec![
        Item {
            id: "uv",
            name: "uv (Python manager)",
            version: st.uv_version.clone(),
            installed: uv_exe(&root).is_file(),
            custom: spotdl_custom,
            path: uv_exe(&root).to_string_lossy().into_owned(),
        },
        Item {
            id: "spotdl",
            name: "spotDL",
            version: if spotdl_custom {
                None
            } else {
                st.spotdl_version.clone()
            },
            installed: exists(&r.spotdl_path),
            custom: spotdl_custom,
            path: r.spotdl_path.clone(),
        },
        Item {
            id: "ytdlp",
            name: "yt-dlp",
            version: if spotdl_custom {
                None
            } else {
                st.ytdlp_version.clone()
            },
            installed: spotdl_custom || ytdlp.as_ref().is_some_and(|p| p.is_file()),
            custom: spotdl_custom,
            path: ytdlp
                .map(|p| p.to_string_lossy().into_owned())
                .unwrap_or_default(),
        },
        Item {
            id: "ffmpeg",
            name: "ffmpeg + ffprobe",
            version: if ffmpeg_custom {
                None
            } else {
                st.ffmpeg_version.clone()
            },
            installed: exists(&r.ffmpeg_path),
            custom: ffmpeg_custom,
            path: r.ffmpeg_path.clone(),
        },
        Item {
            id: "deno",
            name: "Deno",
            version: st.deno_version.clone(),
            installed: deno.as_ref().is_some_and(|p| p.is_file()),
            custom: false,
            path: deno
                .as_ref()
                .map(|p| p.to_string_lossy().into_owned())
                .unwrap_or_default(),
        },
    ];
    Status {
        folder: root.to_string_lossy().into_owned(),
        // A missing Deno shows on its own row; downloads still start.
        ready: exists(&r.spotdl_path) && exists(&r.ffmpeg_path),
        items,
        rollback_to: rollback_target(&root, &st)
            .filter(|_| !spotdl_custom)
            .map(|_| {
                st.previous_spotdl_version
                    .clone()
                    .unwrap_or_else(|| "the earlier version".into())
            }),
        last_check: st.last_check,
        last_error: st.last_error,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_root(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("spout-deps-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("temp dir");
        dir
    }

    #[test]
    fn checksums_are_read_in_both_published_formats() {
        let h = "09A92F".to_string() + &"0".repeat(58);
        let want = Some(h.to_ascii_lowercase());
        assert_eq!(
            sha_in(&format!("{h}  deno-aarch64-apple-darwin.zip\n")),
            want
        );
        let ps =
            format!("\r\nAlgorithm : SHA256\r\nHash      : {h}\r\nPath      : C:\\a\\deno.zip\r\n");
        assert_eq!(sha_in(&ps), want);
        assert_eq!(sha_in("Hash : 1234"), None);
    }

    #[test]
    fn only_plain_versions_reach_urls_and_folders() {
        assert!(plain_version("v2.9.9") && plain_version("9.1"));
        for bad in ["v2.9.9/../x", "v1..2", "v2.9-rc", r"9.1\x", "", "v"] {
            assert!(!plain_version(bad), "{bad}");
        }
    }

    #[test]
    fn deno_versions_are_read() {
        assert_eq!(deno_version("v2.9.9\n"), "2.9.9");
        assert_eq!(deno_version("deno 2.9.9 (stable, release)\nv8 14"), "2.9.9");
    }

    #[test]
    fn a_found_deno_folder_is_taken_back() {
        let root = temp_root("deno-recover");
        let dir = root.join("deno-2.9.9-20261209-101500");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(exe("deno")), b"").unwrap();
        recover_state(&root, &|_| None);
        assert_eq!(
            load_state(&root).deno,
            None,
            "a Deno that does not run is not taken"
        );
        recover_state(&root, &|_| Some("deno 2.9.9 (stable, release)".into()));
        let st = load_state(&root);
        assert_eq!(st.deno.as_deref(), Some("deno-2.9.9-20261209-101500"));
        assert_eq!(st.deno_version.as_deref(), Some("2.9.9"));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn versions_compare_numerically() {
        assert!(is_newer("4.2.11", "4.2.9"));
        assert!(is_newer("2025.10.22", "2025.9.30"));
        assert!(is_newer("9.1", "8.0.1"));
        assert!(is_newer("v0.9.10", "0.9.9"));
        assert!(!is_newer("9.1.0", "9.1"), "trailing zeros are equal");
        assert!(!is_newer("4.2.11", "4.2.11"));
        assert!(!is_newer("4.2.10", "4.2.11"));
        assert!(
            !is_newer("garbage", "1.0"),
            "an unreadable version never triggers an update"
        );
        assert!(is_newer("1.0", "unknown"));
        assert_eq!(version_key("2025.10.22.post1"), vec![2025, 10, 22]);
        assert_eq!(version_key("4.2.11-dev"), vec![4, 2, 11]);
    }

    #[test]
    fn ffmpeg_version_comes_from_the_folder_name() {
        assert_eq!(
            ffmpeg_version_from_folder("ffmpeg-9.1-essentials_build").as_deref(),
            Some("9.1")
        );
        assert_eq!(
            ffmpeg_version_from_folder("ffmpeg-7.1.1-essentials_build").as_deref(),
            Some("7.1.1")
        );
        assert_eq!(ffmpeg_version_from_folder("something-else"), None);
    }

    fn fake_install(root: &Path, name: &str) {
        std::fs::create_dir_all(root.join(name).join("bin")).expect("mkdir");
        std::fs::write(root.join(name).join("bin").join(exe("ffmpeg")), b"x").expect("write");
    }

    #[test]
    fn a_passing_copy_replaces_the_old_one() {
        let root = temp_root("swap-ok");
        fake_install(&root, "ffmpeg-8.0-old");
        change_state(&root, |st| st.ffmpeg = Some("ffmpeg-8.0-old".into())).expect("state");
        fake_install(&root, "ffmpeg-9.1-new");

        activate(
            &root,
            "ffmpeg-9.1-new",
            |_| Ok(()),
            |st, ()| {
                st.ffmpeg_version = Some("9.1".into());
                st.ffmpeg.replace("ffmpeg-9.1-new".into())
            },
        )
        .expect("activates");

        let st = load_state(&root);
        assert_eq!(st.ffmpeg.as_deref(), Some("ffmpeg-9.1-new"));
        assert_eq!(st.ffmpeg_version.as_deref(), Some("9.1"));
        assert!(
            !root.join("ffmpeg-8.0-old").exists(),
            "old copy removed after the switch"
        );
        assert!(managed_ffmpeg(&root, &st).expect("path").is_file());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn the_newest_mac_ffmpeg_release_is_found() {
        let page = r#"<a href="/download/macos/arm64/1796396154_N-129481-gfd77d02270/ffmpeg.zip">
            <a href="/download/macos/arm64/1795207104_9.1/ffmpeg.zip">
            <a href="/download/macos/arm64/1780000000_8.0.1/ffmpeg.zip">
            <a href="/download/macos/amd64/1795212433_9.1/ffprobe.zip">
            <a href="/download/linux/arm64/1795204341_9.2/ffmpeg.zip">"#;
        assert_eq!(
            mac_ffmpeg_release(page, "arm64"),
            Some(("/download/macos/arm64/1795207104_9.1".into(), "9.1".into()))
        );
        assert_eq!(
            mac_ffmpeg_release(page, "amd64"),
            Some(("/download/macos/amd64/1795212433_9.1".into(), "9.1".into()))
        );
        assert_eq!(mac_ffmpeg_release("<html></html>", "arm64"), None);
    }

    #[test]
    fn a_failing_copy_is_thrown_away_and_the_old_one_stays() {
        let root = temp_root("swap-fail");
        fake_install(&root, "ffmpeg-8.0-old");
        change_state(&root, |st| {
            st.ffmpeg = Some("ffmpeg-8.0-old".into());
            st.ffmpeg_version = Some("8.0".into());
        })
        .expect("state");
        let before = load_state(&root);
        fake_install(&root, "ffmpeg-9.1-broken");

        let mut pointed = false;
        let err = activate(
            &root,
            "ffmpeg-9.1-broken",
            |_| Err::<(), _>("ffmpeg -version failed".into()),
            |st, ()| {
                pointed = true;
                st.ffmpeg.replace("ffmpeg-9.1-broken".into())
            },
        )
        .expect_err("smoke failed");

        assert!(err.contains("old one stays"), "{err}");
        assert!(!pointed, "the state was never touched");
        assert_eq!(load_state(&root), before);
        assert!(root
            .join("ffmpeg-8.0-old")
            .join("bin")
            .join(exe("ffmpeg"))
            .is_file());
        assert!(!root.join("ffmpeg-9.1-broken").exists());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn clean_up_keeps_the_live_folders_only() {
        let root = temp_root("clean");
        for d in [
            "venv-live",
            "venv-stale",
            "ffmpeg-live",
            "ffmpeg-stale",
            ".staging-uv-1",
            "uv",
            "python",
            "cache",
        ] {
            std::fs::create_dir_all(root.join(d)).expect("mkdir");
        }
        std::fs::create_dir_all(root.join(".download")).expect("mkdir");
        std::fs::write(root.join(".download").join("x.part"), b"half").expect("write");
        change_state(&root, |st| {
            st.venv = Some("venv-live".into());
            st.ffmpeg = Some("ffmpeg-live".into());
        })
        .expect("state");

        clean_up(&root);
        let mut left: Vec<String> = std::fs::read_dir(&root)
            .expect("list")
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        left.sort();
        assert_eq!(
            left,
            [
                "cache",
                "ffmpeg-live",
                "python",
                "state.json",
                "uv",
                "venv-live"
            ]
        );
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn only_one_install_at_a_time() {
        let root = temp_root("lock");
        let first = InstallLock::take(&root).expect("first");
        assert!(
            InstallLock::take(&root).is_err(),
            "second installer refused"
        );
        drop(first);
        let again = InstallLock::take(&root).expect("free after the first ends");
        // A lock left by a crash hours ago is taken over.
        std::mem::forget(again);
        let old = std::time::SystemTime::now() - Duration::from_secs(3 * 60 * 60);
        std::fs::File::options()
            .write(true)
            .open(root.join(".lock"))
            .and_then(|f| f.set_modified(old))
            .expect("age the lock");
        assert!(InstallLock::take(&root).is_ok());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn check_is_due_once_a_day() {
        let mut st = DepsState::default();
        assert!(check_due(&st));
        st.last_check = Some(chrono::Local::now().format("%Y-%m-%dT%H:%M:%S").to_string());
        assert!(!check_due(&st));
        st.last_check = Some("2020-01-01T00:00:00".into());
        assert!(check_due(&st));
    }

    #[test]
    fn unzip_only_takes_what_it_is_asked_for() {
        let root = temp_root("unzip");
        let zip_path = root.join("t.zip");
        {
            let f = std::fs::File::create(&zip_path).expect("create");
            let mut w = zip::ZipWriter::new(f);
            let opts = zip::write::SimpleFileOptions::default();
            for (name, body) in [
                ("ffmpeg-9.1-essentials_build/bin/ffmpeg.exe", "a"),
                ("ffmpeg-9.1-essentials_build/bin/ffplay.exe", "b"),
                ("ffmpeg-9.1-essentials_build/doc/readme.txt", "c"),
                ("../../evil/bin/ffprobe.exe", "d"),
            ] {
                w.start_file(name, opts).expect("entry");
                w.write_all(body.as_bytes()).expect("write");
            }
            w.finish().expect("finish");
        }
        let out = root.join("out");
        unzip(&zip_path, &out, |name| {
            let (_, file) = name.rsplit_once("/bin/")?;
            ["ffmpeg.exe", "ffprobe.exe"]
                .contains(&file)
                .then(|| PathBuf::from("bin").join(file))
        })
        .expect("unzips");
        assert!(out.join("bin").join("ffmpeg.exe").is_file());
        assert!(
            out.join("bin").join("ffprobe.exe").is_file(),
            "taken by file name, inside the folder"
        );
        assert!(!out.join("bin").join("ffplay.exe").exists());
        assert!(!root.join("evil").exists());
        assert_eq!(
            sha256_file(&out.join("bin").join("ffmpeg.exe"))
                .expect("hash")
                .len(),
            64
        );
        let _ = std::fs::remove_dir_all(&root);
    }

    /// Review round 3 (T1): spotDL 4.6 pins yt-dlp<2027. Once 2027.x is on
    /// PyPI the rebuild still installs 2026.x, so a version already tried
    /// must not trigger another rebuild every day.
    #[test]
    fn a_version_already_tried_is_not_rebuilt_again() {
        assert!(needs_update("2027.1.5", "2026.11.23", None));
        assert!(
            !needs_update("2027.1.5", "2026.11.23", Some("2027.1.5")),
            "tried, held back by spotDL's pin"
        );
        assert!(
            needs_update("2027.2.1", "2026.11.23", Some("2027.1.5")),
            "a newer one is tried once"
        );
        assert!(!needs_update("2026.11.23", "2026.11.23", None));
    }

    fn fake_venv(root: &Path, name: &str) {
        std::fs::create_dir_all(root.join(name).join(VENV_BIN)).expect("mkdir");
        for tool in ["spotdl", "yt-dlp"] {
            std::fs::write(root.join(name).join(VENV_BIN).join(exe(tool)), b"x").expect("write");
        }
    }

    /// Review round 3 (T2): a damaged state.json must not make clean_up
    /// delete every installed tool. The state is rebuilt from the folders.
    #[test]
    fn a_lost_state_is_rebuilt_from_the_folders() {
        let root = temp_root("recover");
        fake_venv(&root, "venv-20261101-000000");
        fake_venv(&root, "venv-20261201-000000");
        fake_venv(&root, "venv-20261215-000000"); // newest, but broken
        fake_install(&root, "ffmpeg-9.1-20261201-000000");
        std::fs::write(root.join("state.json"), "{ half a fi").expect("write");

        recover_state(&root, &|exe: &Path| {
            let dir = exe
                .parent()?
                .parent()?
                .file_name()?
                .to_string_lossy()
                .into_owned();
            (dir != "venv-20261215-000000").then(|| "4.6.0+spout.1".to_string())
        });
        let st = load_state(&root);
        assert_eq!(
            st.venv.as_deref(),
            Some("venv-20261201-000000"),
            "newest that works"
        );
        assert_eq!(st.previous_venv.as_deref(), Some("venv-20261101-000000"));
        assert_eq!(st.ffmpeg.as_deref(), Some("ffmpeg-9.1-20261201-000000"));
        assert_eq!(st.ffmpeg_version.as_deref(), Some("9.1"));

        clean_up(&root);
        assert!(root.join("venv-20261201-000000").is_dir());
        assert!(
            root.join("venv-20261101-000000").is_dir(),
            "the previous one is kept for roll back"
        );
        assert!(root.join("ffmpeg-9.1-20261201-000000").is_dir());
        let _ = std::fs::remove_dir_all(&root);
    }

    /// Review round 6 (S1): a lost state.json must never bring a stock
    /// spotDL back as the live venv, even when it is the only one that runs.
    #[test]
    fn a_lost_state_never_recovers_stock_spotdl() {
        let root = temp_root("recover-stock");
        fake_venv(&root, "venv-20261101-000000"); // stock spotDL, works
        fake_venv(&root, "venv-20261201-000000"); // Spout build, slow / broken
        std::fs::write(root.join("state.json"), "{ half a fi").expect("write");

        recover_state(&root, &|exe: &Path| {
            let dir = exe
                .parent()?
                .parent()?
                .file_name()?
                .to_string_lossy()
                .into_owned();
            (dir == "venv-20261101-000000").then(|| "4.6.0".to_string())
        });
        let st = load_state(&root);
        assert_eq!(st.venv, None, "no Spout build runs, so nothing goes live");
        assert_eq!(st.previous_venv, None);

        clean_up(&root);
        assert!(
            root.join("venv-20261201-000000").is_dir(),
            "the Spout build is not deleted while the state has no venv"
        );
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn clean_up_never_runs_against_an_empty_state() {
        let root = temp_root("no-state");
        fake_venv(&root, "venv-20261201-000000");
        fake_install(&root, "ffmpeg-9.1-20261201-000000");
        clean_up(&root);
        assert!(root.join("venv-20261201-000000").is_dir());
        assert!(root.join("ffmpeg-9.1-20261201-000000").is_dir());
        let _ = std::fs::remove_dir_all(&root);
    }

    /// Review round 3 (T3): the venv an update replaces is kept, one
    /// generation, and can be switched back to.
    #[test]
    fn the_previous_venv_is_kept_and_can_be_rolled_back_to() {
        let root = temp_root("rollback");
        fake_venv(&root, "venv-a");
        fake_venv(&root, "venv-b");
        fake_venv(&root, "venv-c");
        change_state(&root, |st| {
            st.venv = Some("venv-a".into());
            st.spotdl_version = Some("4.6.0".into());
        })
        .expect("state");

        activate(
            &root,
            "venv-b",
            |_| Ok(()),
            |st, ()| replace_venv(st, "venv-b", "4.7.0+spout.1", "2027.1.1"),
        )
        .expect("b");
        assert!(root.join("venv-a").is_dir(), "kept as previous");
        activate(
            &root,
            "venv-c",
            |_| Ok(()),
            |st, ()| replace_venv(st, "venv-c", "4.8.0+spout.1", "2027.2.1"),
        )
        .expect("c");
        assert!(!root.join("venv-a").exists(), "only one generation is kept");
        let st = load_state(&root);
        assert_eq!(
            (st.venv.as_deref(), st.previous_venv.as_deref()),
            (Some("venv-c"), Some("venv-b"))
        );
        assert_eq!(st.previous_spotdl_version.as_deref(), Some("4.7.0+spout.1"));

        roll_back(&root).expect("rolls back");
        let st = load_state(&root);
        assert_eq!(
            (st.venv.as_deref(), st.previous_venv.as_deref()),
            (Some("venv-b"), Some("venv-c"))
        );
        assert_eq!(st.spotdl_version.as_deref(), Some("4.7.0+spout.1"));
        assert_eq!(
            st.spotdl_seen.as_deref(),
            Some("4.8.0+spout.1"),
            "the version left behind is not reinstalled"
        );
        let _ = std::fs::remove_dir_all(&root);
    }

    /// Review round 3 (T3): a spotDL that dropped the flags the parser needs
    /// fails the check even though `--version` works.
    #[test]
    fn the_check_needs_the_flags_the_app_uses() {
        assert!(help_has_needed_flags(
            "usage ... --simple-tui ... --print-errors ..."
        ));
        assert!(!help_has_needed_flags("usage ... --print-errors ..."));
    }

    /// Spout's own spotDL replaces another one once, and a roll back away
    /// from it is not undone.
    #[test]
    fn own_spotdl_is_wanted_once() {
        let mut st = DepsState {
            spotdl_version: Some("4.6.0".into()),
            ..DepsState::default()
        };
        assert!(wants_own_spotdl(&st), "PyPI spotDL is replaced");
        st.spotdl_wheel_tried = Some(SPOTDL_WHEEL_VERSION.into());
        assert!(!wants_own_spotdl(&st), "rolled back: left alone");
        st.spotdl_wheel_tried = Some("4.6.0+spout.0".into());
        assert!(wants_own_spotdl(&st), "a newer build is tried again");
        st.spotdl_version = Some(SPOTDL_WHEEL_VERSION.into());
        assert!(!wants_own_spotdl(&st), "already live");
    }

    /// The bundled wheel is a zip named after the version Spout expects.
    #[test]
    fn the_bundled_wheel_is_written() {
        let root = temp_root("wheel");
        let path = write_wheel(&root).expect("written");
        assert!(path.ends_with(SPOTDL_WHEEL_NAME));
        assert!(SPOTDL_WHEEL_NAME.contains(SPOTDL_WHEEL_VERSION));
        let bytes = std::fs::read(&path).expect("read");
        assert!(bytes.starts_with(b"PK") && bytes.len() > 100_000);
        let _ = std::fs::remove_dir_all(&root);
    }
    #[test]
    fn only_spout_builds_count_as_spout_builds() {
        assert!(is_spout_build("4.6.0+spout.1"));
        assert!(is_spout_build("4.7.2+spout.12"));
        for v in [
            "4.6.0",
            "4.6.0+spout.",
            "+spout.1",
            "4.6.0+spout.x",
            "4.6.0+local.1",
            "",
        ] {
            assert!(!is_spout_build(v), "{v}");
        }
        assert!(
            is_spout_build(SPOTDL_WHEEL_VERSION),
            "the bundled wheel is one"
        );
    }

    #[test]
    fn roll_back_never_lands_on_stock_spotdl() {
        let root = temp_root("rollback-stock");
        fake_venv(&root, "venv-stock");
        fake_venv(&root, "venv-spout");
        change_state(&root, |st| {
            st.venv = Some("venv-spout".into());
            st.spotdl_version = Some(SPOTDL_WHEEL_VERSION.into());
            st.previous_venv = Some("venv-stock".into());
            st.previous_spotdl_version = Some("4.6.0".into());
        })
        .expect("state");
        assert!(
            rollback_target(&root, &load_state(&root)).is_none(),
            "not offered"
        );
        assert!(roll_back(&root).is_err(), "and refused");
        let st = load_state(&root);
        assert_eq!(
            st.venv.as_deref(),
            Some("venv-spout"),
            "Spout's build stays live"
        );
        let _ = std::fs::remove_dir_all(&root);
    }
}
