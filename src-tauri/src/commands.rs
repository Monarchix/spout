//! Everything the window can ask the backend to do.
//!
//! Commands that touch the disk, the network or another process are `async`
//! and hop to a blocking thread, so the window never waits on them.

use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};

use serde::Serialize;
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_opener::OpenerExt;

use crate::library::{self, Track};
use crate::links::{self, ParsedLinks};
use crate::model::Job;
use crate::settings::{self, Settings};
use crate::state::{lock, AddResult, HistoryEntry, LogLine, Shared};
use crate::tools::{self, ProxyTest, ToolStatus};

type Ctx<'a> = State<'a, Arc<Shared>>;

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())
}

// ── Settings ────────────────────────────────────────────────────────────────

#[tauri::command]
pub fn get_settings(ctx: Ctx<'_>) -> Settings {
    lock(&ctx.settings).clone()
}

#[tauri::command]
pub fn default_settings() -> Settings {
    Settings::default()
}

#[tauri::command]
pub fn save_settings(app: AppHandle, ctx: Ctx<'_>, settings: Settings) -> Result<Settings, String> {
    settings.validate()?;
    settings::save(&ctx.data_dir, &settings)?;
    allow_playback(&app, &settings.output_dir);
    *lock(&ctx.settings) = settings.clone();
    Ok(settings)
}

#[tauri::command]
pub fn data_folder(ctx: Ctx<'_>) -> String {
    ctx.data_dir.to_string_lossy().into_owned()
}

#[tauri::command]
pub async fn check_tools(settings: Settings) -> Result<ToolStatus, String> {
    blocking(move || tools::check_tools(&crate::deps::resolve(&settings))).await
}

#[tauri::command]
pub async fn test_proxy(url: String) -> Result<ProxyTest, String> {
    blocking(move || tools::test_proxy(&url)).await
}

// ── Queue ───────────────────────────────────────────────────────────────────

#[tauri::command]
pub fn parse_links(text: String) -> ParsedLinks {
    links::parse_links(&text)
}

#[tauri::command]
pub fn add_links(app: AppHandle, ctx: Ctx<'_>, text: String) -> AddResult {
    let parsed = links::parse_links(&text);
    let mut result = ctx.enqueue(&app, parsed.valid);
    result.invalid = parsed.invalid;
    result
}

#[tauri::command]
pub fn get_queue(ctx: Ctx<'_>) -> Vec<Job> {
    lock(&ctx.jobs).clone()
}

/// `taskkill` takes a moment, so it runs off the window's thread.
#[tauri::command]
pub async fn cancel_job(app: AppHandle, ctx: Ctx<'_>, id: u64) -> Result<(), String> {
    let shared = Arc::clone(&ctx);
    blocking(move || shared.cancel(&app, id)).await
}

/// Queue a finished job's link again. With the default "skip" overwrite mode
/// spotDL passes over what is already on disk, so only the failures download.
#[tauri::command]
pub fn retry_job(app: AppHandle, ctx: Ctx<'_>, id: u64) -> Result<(), String> {
    let link = {
        let mut jobs = lock(&ctx.jobs);
        let pos = jobs
            .iter()
            .position(|j| j.id == id && j.is_finished())
            .ok_or("That job is still running.")?;
        jobs.remove(pos).link
    };
    ctx.enqueue(&app, vec![link]);
    Ok(())
}

#[tauri::command]
pub fn remove_job(app: AppHandle, ctx: Ctx<'_>, id: u64) {
    lock(&ctx.jobs).retain(|j| j.id != id || !j.is_finished());
    let _ = app.emit("queue-changed", ());
}

#[tauri::command]
pub fn clear_finished(app: AppHandle, ctx: Ctx<'_>) {
    lock(&ctx.jobs).retain(|j| !j.is_finished());
    let _ = app.emit("queue-changed", ());
}

// ── Log ─────────────────────────────────────────────────────────────────────

#[tauri::command]
pub fn get_log(ctx: Ctx<'_>) -> Vec<LogLine> {
    lock(&ctx.log).iter().cloned().collect()
}

#[tauri::command]
pub fn clear_log(ctx: Ctx<'_>) {
    lock(&ctx.log).clear();
}

// ── History ─────────────────────────────────────────────────────────────────

#[tauri::command]
pub fn get_history(ctx: Ctx<'_>) -> Vec<HistoryEntry> {
    lock(&ctx.history).clone()
}

#[tauri::command]
pub fn clear_history(app: AppHandle, ctx: Ctx<'_>) {
    lock(&ctx.history).clear();
    ctx.save_history();
    let _ = app.emit("history-changed", ());
}

// ── Library ─────────────────────────────────────────────────────────────────

#[derive(Clone, Serialize)]
struct DurationEvent {
    path: String,
    duration: Option<f64>,
}

/// The player reads songs over the asset protocol; only the output folder.
/// shortcut: a folder used before stays readable until restart; fine, it held the user's own songs.
pub fn allow_playback(app: &AppHandle, output_dir: &str) {
    use tauri::Manager;
    let dir = output_dir.trim();
    if !dir.is_empty() {
        let _ = app.asset_protocol_scope().allow_directory(dir, true);
    }
}

fn output_root(shared: &Shared) -> PathBuf {
    PathBuf::from(lock(&shared.settings).output_dir.trim())
}

/// List the output folder. Durations already known come back with the list;
/// the rest are measured on background threads and arrive as events.
#[tauri::command]
pub async fn scan_library(app: AppHandle, ctx: Ctx<'_>) -> Result<Vec<Track>, String> {
    let shared = Arc::clone(&ctx);
    blocking(move || {
        let root = output_root(&shared);
        if !root.is_dir() {
            return Err(format!(
                "The output folder {} does not exist yet.",
                root.display()
            ));
        }
        let tracks = library::scan(&root, &lock(&shared.durations));
        probe_missing(app, shared, &tracks);
        Ok(tracks)
    })
    .await?
}

fn probe_missing(app: AppHandle, shared: Arc<Shared>, tracks: &[Track]) {
    // A newer scan supersedes this one; its workers stop at the next file.
    let generation = shared.scan_generation.fetch_add(1, Ordering::SeqCst) + 1;
    let todo: VecDeque<(String, String)> = tracks
        .iter()
        .filter(|t| t.duration.is_none())
        .map(|t| (t.path.clone(), t.cache_key.clone()))
        .collect();
    if todo.is_empty() {
        return;
    }
    let ffprobe = library::ffprobe_path(&crate::deps::resolve(&lock(&shared.settings)).ffmpeg_path);
    let todo = Arc::new(Mutex::new(todo));
    let workers: Vec<_> = (0..4)
        .map(|_| {
            let (app, shared, todo, ffprobe) = (
                app.clone(),
                Arc::clone(&shared),
                Arc::clone(&todo),
                ffprobe.clone(),
            );
            std::thread::spawn(move || loop {
                if shared.scan_generation.load(Ordering::SeqCst) != generation {
                    break;
                }
                let Some((path, key)) = lock(&todo).pop_front() else {
                    break;
                };
                let duration = library::probe_duration(&ffprobe, Path::new(&path));
                if let Some(d) = duration {
                    lock(&shared.durations).insert(key, d);
                }
                let _ = app.emit("library-duration", DurationEvent { path, duration });
            })
        })
        .collect();
    std::thread::spawn(move || {
        for w in workers {
            let _ = w.join();
        }
        shared.save_durations();
    });
}

/// Resolve a path the UI sent and refuse anything outside the output folder.
fn library_file(shared: &Shared, path: &str) -> Result<PathBuf, String> {
    let path = PathBuf::from(path);
    if library::is_inside(&output_root(shared), &path) && path.is_file() {
        Ok(path)
    } else {
        Err("That file is not in the output folder any more.".into())
    }
}

#[tauri::command]
pub fn play_file(app: AppHandle, ctx: Ctx<'_>, path: String) -> Result<(), String> {
    let file = library_file(&ctx, &path)?;
    app.opener()
        .open_path(file.to_string_lossy(), None::<&str>)
        .map_err(|e| format!("Could not open the file: {e}"))
}

#[tauri::command]
pub fn reveal_file(app: AppHandle, ctx: Ctx<'_>, path: String) -> Result<(), String> {
    let file = library_file(&ctx, &path)?;
    #[cfg(windows)]
    {
        let _ = app;
        crate::platform::reveal(&file)
    }
    #[cfg(not(windows))]
    app.opener()
        .reveal_item_in_dir(file)
        .map_err(|e| format!("Could not open the folder: {e}"))
}

#[tauri::command]
pub async fn trash_file(ctx: Ctx<'_>, path: String) -> Result<(), String> {
    let file = library_file(&ctx, &path)?;
    blocking(move || crate::platform::trash(&file)).await?
}

#[tauri::command]
pub fn open_output_folder(app: AppHandle, ctx: Ctx<'_>) -> Result<(), String> {
    let root = output_root(&ctx);
    if !root.is_dir() {
        return Err(format!("{} does not exist yet.", root.display()));
    }
    app.opener()
        .open_path(root.to_string_lossy(), None::<&str>)
        .map_err(|e| format!("Could not open the folder: {e}"))
}

/// Open a song's source page. Only the two sites the app ever shows links
/// for, plus the two project pages linked from Settings > About (exactly).
#[tauri::command]
pub fn open_link(app: AppHandle, url: String) -> Result<(), String> {
    if !link_allowed(&url) {
        return Err("That link is not a YouTube or Spotify address.".into());
    }
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| format!("Could not open the link: {e}"))
}

fn link_allowed(url: &str) -> bool {
    const PREFIXES: [&str; 4] = [
        "https://music.youtube.com/",
        "https://www.youtube.com/",
        "https://youtu.be/",
        "https://open.spotify.com/",
    ];
    const EXACT: [&str; 2] = [
        "https://github.com/Monarchix/spout",
        "https://github.com/spotDL/spotify-downloader",
    ];
    !url.contains(char::is_whitespace)
        && (PREFIXES.iter().any(|p| url.starts_with(p)) || EXACT.contains(&url))
}

#[cfg(test)]
mod link_tests {
    use super::link_allowed;

    #[test]
    fn only_known_sites_and_the_two_project_pages_open() {
        assert!(link_allowed("https://open.spotify.com/track/abc"));
        assert!(link_allowed("https://music.youtube.com/watch?v=abc"));
        assert!(link_allowed("https://github.com/Monarchix/spout"));
        assert!(link_allowed("https://github.com/spotDL/spotify-downloader"));
        for bad in [
            "https://github.com/Monarchix/spout/../evil",
            "https://github.com/someone/else",
            "file:///C:/Windows/System32/calc.exe",
            "https://open.spotify.com/track/a b",
            "http://open.spotify.com/track/abc",
        ] {
            assert!(!link_allowed(bad), "{bad}");
        }
    }
}

// ── Update spotDL ───────────────────────────────────────────────────────────

/// Start the updater. Output arrives as `update-line` events and the result as
/// `update-done`; `update_status` returns both again later.
#[tauri::command]
pub fn update_spotdl(app: AppHandle, ctx: Ctx<'_>) -> Result<(), String> {
    if lock(&ctx.settings).spotdl_path.trim().is_empty() {
        return Err("Spout's own spotDL is updated from the Setup screen (Check now).".into());
    }
    if lock(&ctx.jobs).iter().any(|j| !j.is_finished()) {
        return Err("Wait for the downloads to finish before updating spotDL.".into());
    }
    ctx.hold_queue()?;
    lock(&ctx.update_lines).clear();
    *lock(&ctx.update_ok) = None;
    let shared = Arc::clone(&ctx);
    std::thread::spawn(move || {
        let settings = lock(&shared.settings).clone();
        let emit = |line: String| {
            lock(&shared.update_lines).push(line.clone());
            let _ = app.emit("update-line", line);
        };
        let mut on_line = |raw: &str| {
            let line = crate::parser::clean_line(raw);
            if !line.is_empty() {
                emit(line);
            }
        };
        let ok = match tools::update_spotdl(&settings, &mut on_line) {
            Ok(ok) => ok,
            Err(message) => {
                emit(message);
                false
            }
        };
        *lock(&shared.update_ok) = Some(ok);
        shared.updating.store(false, Ordering::SeqCst);
        let _ = app.emit("update-done", ok);
        // Links added during the update waited for it; start them now.
        shared.wake_worker();
    });
    Ok(())
}

#[derive(Serialize)]
pub struct UpdateStatus {
    running: bool,
    lines: Vec<String>,
    ok: Option<bool>,
}

#[tauri::command]
pub fn update_status(ctx: Ctx<'_>) -> UpdateStatus {
    UpdateStatus {
        running: ctx.updating.load(Ordering::SeqCst),
        lines: lock(&ctx.update_lines).clone(),
        ok: *lock(&ctx.update_ok),
    }
}

#[derive(Serialize)]
pub struct DepsView {
    #[serde(flatten)]
    status: crate::deps::Status,
    running: bool,
    progress: Vec<crate::deps::Progress>,
}

#[tauri::command]
pub async fn deps_status(ctx: Ctx<'_>) -> Result<DepsView, String> {
    let shared = Arc::clone(&ctx);
    blocking(move || DepsView {
        status: crate::deps::status(&lock(&shared.settings)),
        running: shared.deps_running.load(Ordering::SeqCst),
        progress: lock(&shared.deps_progress).clone(),
    })
    .await
}

/// Install anything missing and update anything outdated, now. Progress comes
/// as `deps-progress` events and the end as `deps-changed`.
#[tauri::command]
pub fn deps_check_now(app: AppHandle, ctx: Ctx<'_>) -> Result<(), String> {
    ctx.hold_queue()?;
    let shared = Arc::clone(&ctx);
    std::thread::spawn(move || {
        let _ = shared.run_deps(&app, true, true);
    });
    Ok(())
}

/// Switch Spout's own spotDL back to the copy the last update replaced.
#[tauri::command]
pub async fn deps_rollback(app: AppHandle, ctx: Ctx<'_>) -> Result<(), String> {
    ctx.hold_queue()?;
    let shared = Arc::clone(&ctx);
    let result = blocking(move || crate::deps::roll_back(&crate::deps::root())).await;
    ctx.updating.store(false, Ordering::SeqCst);
    let _ = app.emit("deps-changed", ());
    shared.wake_worker();
    result?
}

/// Problems found at start-up (a damaged file set aside), each shown once.
#[tauri::command]
pub fn take_notices(ctx: Ctx<'_>) -> Vec<String> {
    std::mem::take(&mut *lock(&ctx.notices))
}

/// The clipboard's text, for the Paste button (WebView2 may refuse
/// `navigator.clipboard`).
#[tauri::command]
pub async fn read_clipboard() -> Result<String, String> {
    #[cfg(target_os = "android")]
    return Err("Paste with a long press in the box instead.".into());
    #[cfg(not(target_os = "android"))]
    blocking(|| {
        arboard::Clipboard::new()
            .and_then(|mut c| c.get_text())
            .map_err(|_| "The clipboard has no text. Paste with Ctrl+V instead.".to_string())
    })
    .await?
}

// ── Launch arguments ────────────────────────────────────────────────────────

/// `--screen=<name>` opens the window on that screen (used for screenshots).
#[tauri::command]
pub fn initial_screen() -> Option<String> {
    std::env::args().find_map(|a| a.strip_prefix("--screen=").map(str::to_string))
}

// ── Music (the phone's player and library) ─────────────────────────────────

/// Tags per file version, loaded on first use and kept for the session.
static TAGS: Mutex<Option<crate::music::TagCache>> = Mutex::new(None);

/// Every library song with its tags. Tags not cached yet are read here
/// (lofty reads only the headers, about a millisecond a file).
#[tauri::command]
pub async fn music_library(ctx: Ctx<'_>) -> Result<Vec<crate::music::Song>, String> {
    let shared = Arc::clone(&ctx);
    blocking(move || {
        let root = output_root(&shared);
        if !root.is_dir() {
            return Ok(Vec::new());
        }
        let tracks = library::scan(&root, &lock(&shared.durations));
        let file = shared.data_dir.join("tags.json");
        let mut tags = lock(&TAGS);
        let cache = tags.get_or_insert_with(|| crate::settings::read_json(&file).0);
        let before = cache.len();
        let songs = crate::music::songs(&tracks, cache);
        let added = cache.len() != before;
        crate::music::prune(cache, &tracks);
        if added || cache.len() != tracks.len() {
            let _ = crate::settings::write_json(&file, &*cache);
        }
        Ok(songs)
    })
    .await?
}

/// The song's cover as JPEG bytes (an ArrayBuffer in JS); `size` 0 for full size.
#[tauri::command]
pub async fn cover(ctx: Ctx<'_>, path: String, size: u32) -> Result<tauri::ipc::Response, String> {
    let shared = Arc::clone(&ctx);
    blocking(move || {
        let file = library_file(&shared, &path)?;
        crate::music::cover(&file, size.min(1024), &shared.data_dir.join("covers"))
            .map(tauri::ipc::Response::new)
            .ok_or_else(|| "No cover".to_string())
    })
    .await?
}

#[tauri::command]
pub async fn edit_tags(
    ctx: Ctx<'_>,
    path: String,
    title: String,
    artist: String,
    album: String,
) -> Result<(), String> {
    if title.trim().is_empty() {
        return Err("A song needs a title.".into());
    }
    let shared = Arc::clone(&ctx);
    blocking(move || {
        crate::music::write_tags(&library_file(&shared, &path)?, &title, &artist, &album)
    })
    .await?
}

#[tauri::command]
pub fn playlists(ctx: Ctx<'_>) -> Vec<crate::music::Playlist> {
    crate::music::playlists(&output_root(&ctx))
}

/// Create or replace a playlist. Only library files can go in.
#[tauri::command]
pub fn save_playlist(ctx: Ctx<'_>, name: String, songs: Vec<String>) -> Result<(), String> {
    let root = output_root(&ctx);
    let file = crate::music::playlist_file(&root, &name)?;
    crate::music::check_writable(&file)?;
    // Lines already in the list stay as they are, even songs that are missing
    // right now or live outside the library; only new songs must be library files.
    let kept: std::collections::HashSet<PathBuf> =
        crate::music::read_m3u(&file).into_iter().collect();
    let songs: Vec<PathBuf> = songs
        .iter()
        .filter_map(|s| match kept.contains(Path::new(s)) {
            true => Some(PathBuf::from(s)),
            false => library_file(&ctx, s).ok(),
        })
        .collect();
    crate::music::write_m3u(&file, &songs)
}

#[tauri::command]
pub fn rename_playlist(ctx: Ctx<'_>, from: String, to: String) -> Result<(), String> {
    let root = output_root(&ctx);
    let (old, new) = (
        crate::music::playlist_file(&root, &from)?,
        crate::music::playlist_file(&root, &to)?,
    );
    // "gym" -> "Gym" is the same file on Windows: let a case-only rename through.
    let same = from.trim().eq_ignore_ascii_case(to.trim());
    if new.exists() && !same {
        return Err(format!("There is already a playlist called {}.", to.trim()));
    }
    // Keep the old file's .m3u or .m3u8.
    let new = new.with_extension(old.extension().unwrap_or_default());
    std::fs::rename(old, new).map_err(|e| format!("Could not rename the playlist: {e}"))
}

#[tauri::command]
pub fn delete_playlist(ctx: Ctx<'_>, name: String) -> Result<(), String> {
    let file = crate::music::playlist_file(&output_root(&ctx), &name)?;
    crate::platform::trash(&file)
}

/// The macOS CI's test hook (scripts/mac-e2e.sh): one line for its log. Does
/// nothing outside a `--features e2e` build started with `SPOUT_E2E_LOG` set.
#[cfg(feature = "e2e")]
#[tauri::command]
pub fn e2e_log(line: String) -> Result<(), String> {
    use std::io::Write;
    let path = std::env::var_os("SPOUT_E2E_LOG").ok_or("Not a test run.")?;
    let mut f = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .map_err(|e| e.to_string())?;
    writeln!(f, "{line}").map_err(|e| e.to_string())
}

#[cfg(not(feature = "e2e"))]
#[tauri::command]
pub fn e2e_log(_line: String) -> Result<(), String> {
    Err("Not a test build.".into())
}
