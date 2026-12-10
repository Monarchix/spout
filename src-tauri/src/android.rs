//! Android: Python, spotDL and ffmpeg ship inside the APK's native-library
//! folder (built by scripts/android-runtime.py) and are unpacked once per app
//! version. MainActivity sets SPOUT_NATIVE_DIR, SPOUT_DEPS_DIR and
//! SPOTDL_GUI_DATA_DIR before the Rust side starts.
//!
//! The Kotlin side and this module talk through two files in the data
//! folder: `inbox/` (links shared to Spout) and `status` (shown by the
//! foreground service while it exists).

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Arc;
use std::time::Duration;

use tauri::AppHandle;

use crate::deps::{Item, Progress, Report, Status};
use crate::settings::Settings;
use crate::state::{lock, Shared};

/// The zip of py/lib, site and fflib inside the native-library folder.
const RUNTIME_ZIP: &str = "libspoutrt.so";

fn native_dir() -> PathBuf {
    PathBuf::from(std::env::var_os("SPOUT_NATIVE_DIR").unwrap_or_default())
}

fn runtime(root: &Path) -> PathBuf {
    root.join("runtime")
}

/// Changes with every install of the APK.
/// Which APK the runtime came from. Every install or update gets a new
/// native-library folder (mtimes in an APK are all 1981, so they say nothing).
fn stamp(native: &Path) -> Option<String> {
    let m = std::fs::metadata(native.join(RUNTIME_ZIP)).ok()?;
    Some(format!("{}|{}", native.display(), m.len()))
}

fn unpacked(root: &Path, native: &Path) -> bool {
    stamp(native).is_some_and(|s| {
        std::fs::read_to_string(runtime(root).join(".stamp")).is_ok_and(|have| have == s)
    })
}

pub fn ready(root: &Path) -> bool {
    unpacked(root, &native_dir())
}

/// Unpack the bundled tools unless this APK's copy is already there.
pub fn ensure(root: &Path, report: Report) -> Result<(), String> {
    unpack(root, &native_dir(), report)
}

fn unpack(root: &Path, native: &Path, report: Report) -> Result<(), String> {
    if unpacked(root, native) {
        return Ok(());
    }
    let stamp = stamp(native).ok_or("The app's bundled tools are missing. Reinstall Spout.")?;
    let file = std::fs::File::open(native.join(RUNTIME_ZIP))
        .map_err(|e| format!("Could not open the bundled tools: {e}"))?;
    let mut zip = zip::ZipArchive::new(file).map_err(|e| format!("Bundled tools damaged: {e}"))?;
    let fresh = root.join("runtime.new");
    let _ = std::fs::remove_dir_all(&fresh);
    let count = zip.len();
    for i in 0..count {
        let mut entry = zip.by_index(i).map_err(|e| e.to_string())?;
        // `enclosed_name` refuses `..` and absolute paths.
        let Some(rel) = entry.enclosed_name() else {
            continue;
        };
        let dest = fresh.join(rel);
        if let Some(parent) = dest.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let mut out = std::fs::File::create(&dest)
            .map_err(|e| format!("Could not write {}: {e}", dest.display()))?;
        std::io::copy(&mut entry, &mut out).map_err(|e| {
            format!(
                "Could not write {}: {e} (is the phone full?)",
                dest.display()
            )
        })?;
        if i % 200 == 0 || i + 1 == count {
            report(Progress {
                item: "spotdl",
                stage: "Unpacking the built-in tools".into(),
                done: i as u64 + 1,
                total: Some(count as u64),
            });
        }
    }
    std::fs::write(fresh.join(".stamp"), &stamp).map_err(|e| e.to_string())?;
    let live = runtime(root);
    let _ = std::fs::remove_dir_all(&live);
    std::fs::rename(&fresh, &live).map_err(|e| e.to_string())
}

/// The built-in tools; Android has no way to point at other copies.
pub fn resolve(s: &Settings) -> Settings {
    let native = native_dir();
    Settings {
        spotdl_path: native.join("libspoutpy.so").to_string_lossy().into_owned(),
        ffmpeg_path: native.join("libffmpeg.so").to_string_lossy().into_owned(),
        ..s.clone()
    }
}

/// yt-dlp needs a JavaScript runtime for YouTube, and Deno has no Android
/// build: point it at QuickJS-ng, shipped as libqjs.so (scripts/android-runtime.py).
pub fn yt_dlp_args() -> String {
    format!(
        "--js-runtimes quickjs:{}",
        native_dir().join("libqjs.so").display()
    )
}

/// The environment the bundled Python and ffmpeg need, for every child.
pub fn apply_env(cmd: &mut Command) {
    let root = crate::deps::root();
    let rt = runtime(&root);
    let tmp = root.join("tmp");
    let _ = std::fs::create_dir_all(&tmp);
    let lib = format!(
        "{}:{}",
        rt.join("py").join("lib").display(),
        rt.join("fflib").display()
    );
    cmd.env("LD_LIBRARY_PATH", lib)
        .env("PYTHONHOME", rt.join("py"))
        .env("PYTHONPATH", rt.join("site"))
        .env("SSL_CERT_FILE", rt.join("site/certifi/cacert.pem"))
        .env("HOME", &root)
        .env("TMPDIR", &tmp);
}

/// spotDL runs as `python -m spotdl`.
pub const SPOTDL_ARGS: [&str; 2] = ["-m", "spotdl"];

/// Kill spotDL and what it started: it runs in its own process group.
pub fn kill_tree(pid: u32) {
    let _ = Command::new("kill")
        .args(["-9", "--", &format!("-{pid}")])
        .status();
}

/// Android's own trash: a `.trashed-<expiry>-` name hides the file from the
/// media library, the Files app lists it under Trash, and the system deletes
/// it after 30 days.
pub fn trash(path: &Path) -> Result<(), String> {
    let expires = chrono::Utc::now().timestamp() + 30 * 24 * 3600;
    std::fs::rename(path, trashed_name(path, expires)).map_err(|e| {
        if e.kind() == std::io::ErrorKind::PermissionDenied {
            // Android lets an app change only the files it saved itself.
            "This song was saved by an earlier install of Spout, so Android lets only the Files app delete it."
                .to_string()
        } else {
            format!("Could not move it to the trash: {e}")
        }
    })
}

fn trashed_name(path: &Path, expires: i64) -> PathBuf {
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    path.with_file_name(format!(".trashed-{expires}-{name}"))
}

pub fn status(_s: &Settings) -> Status {
    let root = crate::deps::root();
    let native = native_dir();
    let ok = unpacked(&root, &native);
    let item = |id, name, file: &str| Item {
        id,
        name,
        version: None,
        installed: ok,
        custom: false,
        path: native.join(file).to_string_lossy().into_owned(),
    };
    Status {
        folder: runtime(&root).to_string_lossy().into_owned(),
        ready: ok,
        items: vec![
            item("spotdl", "spotDL (built in)", "libspoutpy.so"),
            item("ffmpeg", "FFmpeg (built in)", "libffmpeg.so"),
        ],
        last_check: None,
        last_error: None,
        rollback_to: None,
    }
}

// ── Talking to the Kotlin side ──────────────────────────────────────────────

/// Links shared to Spout land in `inbox/` as text files; queue them.
pub fn spawn_inbox(app: AppHandle, shared: Arc<Shared>) {
    // Left by a run the system ended; it would keep a stale notification up.
    set_status(&shared, None);
    let inbox = shared.data_dir.join("inbox");
    std::thread::spawn(move || loop {
        for text in take_inbox(&inbox) {
            shared.enqueue(&app, crate::links::parse_links(&text).valid);
        }
        std::thread::sleep(Duration::from_millis(700));
    });
}

fn take_inbox(inbox: &Path) -> Vec<String> {
    let Ok(dir) = std::fs::read_dir(inbox) else {
        return Vec::new();
    };
    let mut files: Vec<PathBuf> = dir.flatten().map(|e| e.path()).collect();
    files.sort();
    files
        .into_iter()
        .filter_map(|f| {
            let text = std::fs::read_to_string(&f).ok();
            let _ = std::fs::remove_file(&f);
            text
        })
        .collect()
}

/// What the progress notification says; `None` ends the foreground service.
pub fn set_status(shared: &Shared, text: Option<&str>) {
    let file = shared.data_dir.join("status");
    match text {
        Some(t) => {
            // Written aside and renamed, so Kotlin never reads half a line.
            let part = file.with_extension("part");
            if std::fs::write(&part, t).is_ok() {
                let _ = std::fs::rename(part, file);
            }
        }
        None => {
            let _ = std::fs::remove_file(file);
        }
    }
}

/// The notification line for the running job.
pub fn status_line(shared: &Shared) -> Option<String> {
    let jobs = lock(&shared.jobs);
    let job = jobs
        .iter()
        .find(|j| j.status == crate::model::JobStatus::Processing)?;
    let name = job.title.clone().unwrap_or_else(|| job.link.clone());
    let waiting = jobs
        .iter()
        .filter(|j| j.status == crate::model::JobStatus::Waiting)
        .count();
    let mut line = match job.total {
        Some(t) if t > 1 => format!("{name}: {} of {t}", job.done),
        _ => name,
    };
    if waiting > 0 {
        line.push_str(&format!(" (+{waiting} waiting)"));
    }
    Some(line)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn trashed_name_follows_the_media_store_pattern() {
        let p = trashed_name(Path::new("/sdcard/Music/Spout/A/b c.mp3"), 1_800_000_000);
        assert_eq!(
            p,
            Path::new("/sdcard/Music/Spout/A/.trashed-1800000000-b c.mp3")
        );
    }

    #[test]
    fn inbox_files_are_read_once_in_order() {
        let dir = std::env::temp_dir().join(format!("spout-inbox-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("2.txt"), "second").unwrap();
        std::fs::write(dir.join("1.txt"), "first").unwrap();
        assert_eq!(take_inbox(&dir), vec!["first", "second"]);
        assert!(take_inbox(&dir).is_empty());
        assert!(take_inbox(&dir.join("missing")).is_empty());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn unpacks_once_per_apk_and_refuses_escaping_paths() {
        use std::io::Write;
        let base = std::env::temp_dir().join(format!("spout-rt-{}", std::process::id()));
        let (native, root) = (base.join("native"), base.join("root"));
        std::fs::create_dir_all(&native).unwrap();
        let mut z = zip::ZipWriter::new(std::fs::File::create(native.join(RUNTIME_ZIP)).unwrap());
        let opts = zip::write::SimpleFileOptions::default();
        z.start_file("py/lib/os.py", opts).unwrap();
        z.write_all(b"x").unwrap();
        z.start_file("../evil.txt", opts).unwrap();
        z.write_all(b"x").unwrap();
        z.finish().unwrap();

        assert!(!unpacked(&root, &native));
        let mut reports = 0;
        unpack(&root, &native, &mut |_| reports += 1).unwrap();
        assert!(reports > 0);
        assert!(unpacked(&root, &native));
        assert!(runtime(&root).join("py/lib/os.py").is_file());
        assert!(!base.join("evil.txt").exists() && !root.join("evil.txt").exists());

        // Already there: nothing happens.
        unpack(&root, &native, &mut |_| panic!("unpacked twice")).unwrap();

        // An app update installs to a new folder: unpack again.
        let updated = base.join("native2");
        std::fs::create_dir_all(&updated).unwrap();
        std::fs::copy(native.join(RUNTIME_ZIP), updated.join(RUNTIME_ZIP)).unwrap();
        assert!(!unpacked(&root, &updated));
        std::fs::remove_dir_all(base).unwrap();
    }
}
