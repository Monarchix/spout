//! The Library tab: what is in the output folder, and how long each file is.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::UNIX_EPOCH;

use serde::Serialize;

use crate::runner::quiet_command;

pub const AUDIO_EXTS: [&str; 7] = ["mp3", "m4a", "flac", "opus", "ogg", "wav", "aac"];

#[derive(Debug, Clone, Serialize)]
pub struct Track {
    pub path: String,
    /// The folder the file sits in, relative to the output folder.
    pub artist: String,
    pub title: String,
    pub ext: String,
    pub size: u64,
    /// Seconds since the Unix epoch.
    pub modified: u64,
    pub duration: Option<f64>,
    /// Identifies this exact file version in the duration cache.
    #[serde(skip)]
    pub cache_key: String,
}

pub type DurationCache = HashMap<String, f64>;

/// Hidden files are skipped: Android's trash keeps deleted songs in place
/// as `.trashed-…`.
fn is_audio(path: &Path) -> bool {
    let hidden = path
        .file_name()
        .and_then(|n| n.to_str())
        .is_some_and(|n| n.starts_with('.'));
    !hidden
        && path
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| AUDIO_EXTS.contains(&e.to_ascii_lowercase().as_str()))
}

/// Every audio file under `root`, newest first.
pub fn scan(root: &Path, cache: &DurationCache) -> Vec<Track> {
    let mut tracks = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let Ok(meta) = entry.metadata() else {
                continue;
            };
            if meta.is_dir() {
                stack.push(path);
            } else if meta.is_file() && is_audio(&path) {
                tracks.push(track_for(root, &path, &meta, cache));
            }
        }
    }
    tracks.sort_by(|a, b| {
        b.modified
            .cmp(&a.modified)
            .then_with(|| a.title.cmp(&b.title))
    });
    tracks
}

fn track_for(root: &Path, path: &Path, meta: &std::fs::Metadata, cache: &DurationCache) -> Track {
    let modified = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_secs());
    let artist = path
        .parent()
        .and_then(|p| p.strip_prefix(root).ok())
        .map(|p| p.to_string_lossy().replace('\\', " / "))
        .unwrap_or_default();
    let path_str = path.to_string_lossy().into_owned();
    let cache_key = format!("{path_str}|{}|{modified}", meta.len());
    Track {
        artist,
        title: path
            .file_stem()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_default(),
        ext: path
            .extension()
            .map(|s| s.to_string_lossy().to_ascii_lowercase())
            .unwrap_or_default(),
        size: meta.len(),
        modified,
        duration: cache.get(&cache_key).copied(),
        path: path_str,
        cache_key,
    }
}

/// Every audio file under `root` (paths only), for "what was there before".
pub fn audio_files(root: &Path) -> HashSet<PathBuf> {
    let mut out = HashSet::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            match entry.file_type() {
                Ok(t) if t.is_dir() => stack.push(path),
                Ok(t) if t.is_file() && is_audio(&path) => {
                    out.insert(path);
                }
                _ => {}
            }
        }
    }
    out
}

/// Letters and digits only, lower-cased: file names lose characters such as
/// `?` or `:` that song names keep.
fn squash(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

/// The title part of spotDL's display name `Artists - Title`, squashed.
fn squashed_title(name: &str) -> String {
    squash(name.split_once(" - ").map_or(name, |(_, title)| title))
}

/// True when a file stem could belong to the song: its squashed name holds the
/// song's squashed title. Works for `{title}`, `{artist} - {title}`,
/// `{track-number} - {title}` and the like.
fn stem_matches(stem: &str, title: &str) -> bool {
    !title.is_empty() && stem.contains(title)
}

/// Audio files that appeared under `root` since `before` was taken and belong
/// to a song that was `cut_short` (still in progress when spotDL stopped) but
/// better than to any `finished` one: what a killed spotDL left half written.
/// A file is only ever picked on a positive match; when in doubt it is kept.
pub fn unfinished_files(
    root: &Path,
    before: &HashSet<PathBuf>,
    finished: &[String],
    cut_short: &[String],
) -> Vec<PathBuf> {
    let finished: Vec<String> = finished.iter().map(|n| squashed_title(n)).collect();
    let cut_short: Vec<String> = cut_short.iter().map(|n| squashed_title(n)).collect();
    if cut_short.iter().all(String::is_empty) {
        return Vec::new();
    }
    let mut out: Vec<PathBuf> = audio_files(root)
        .into_iter()
        .filter(|p| !before.contains(p))
        .filter(|p| {
            let stem = p
                .file_stem()
                .map(|s| squash(&s.to_string_lossy()))
                .unwrap_or_default();
            is_unfinished(&stem, &cut_short, &finished)
        })
        .collect();
    out.sort();
    out
}

/// Whether a (squashed) file stem belongs to a cut-short song rather than a
/// finished one. Both can match: with `{album}` in the pattern the title
/// track's name sits in every song's file name ("Talk That Talk - We Found
/// Love"), and "Favorite - English" holds "Favorite". So when a finished title
/// matches too, the file goes only if a matching cut-short title is longer and
/// contains every matching finished title, i.e. it is the more specific name.
fn is_unfinished(stem: &str, cut_short: &[String], finished: &[String]) -> bool {
    let done: Vec<&String> = finished.iter().filter(|t| stem_matches(stem, t)).collect();
    cut_short
        .iter()
        .filter(|cut| stem_matches(stem, cut))
        .any(|cut| {
            done.iter()
                .all(|d| cut.len() > d.len() && cut.contains(d.as_str()))
        })
}

/// `ffprobe(.exe)` next to the configured ffmpeg, else whatever is on PATH.
pub fn ffprobe_path(ffmpeg: &str) -> PathBuf {
    let name = if cfg!(target_os = "android") {
        "libffprobe.so"
    } else if cfg!(windows) {
        "ffprobe.exe"
    } else {
        "ffprobe"
    };
    let sibling = Path::new(ffmpeg.trim()).with_file_name(name);
    if sibling.is_file() {
        sibling
    } else {
        PathBuf::from("ffprobe")
    }
}

/// Duration in seconds, or `None` when ffprobe cannot read the file.
pub fn probe_duration(ffprobe: &Path, file: &Path) -> Option<f64> {
    let out = quiet_command(ffprobe)
        .args([
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=nw=1:nk=1",
        ])
        .arg(file)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    String::from_utf8_lossy(&out.stdout)
        .trim()
        .parse::<f64>()
        .ok()
        .filter(|d| d.is_finite() && *d > 0.0)
}

/// True when `path` is inside `root` once both are resolved. Guards every
/// open / reveal / delete so the UI can only act on library files.
pub fn is_inside(root: &Path, path: &Path) -> bool {
    match (root.canonicalize(), path.canonicalize()) {
        (Ok(root), Ok(path)) => path.starts_with(&root) && path != root,
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("spout_test_{name}_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("temp dir");
        dir
    }

    #[test]
    fn scans_recursively_and_ignores_other_files() {
        let root = temp_dir("scan");
        std::fs::create_dir_all(root.join("Rihanna")).expect("mkdir");
        std::fs::write(root.join("Rihanna").join("Diamonds.mp3"), b"x").expect("write");
        std::fs::write(root.join("loose.FLAC"), b"xy").expect("write");
        std::fs::write(root.join("cover.jpg"), b"x").expect("write");
        std::fs::write(root.join(".trashed-1799394135-Gone.mp3"), b"x").expect("write");

        let tracks = scan(&root, &DurationCache::new());
        assert_eq!(tracks.len(), 2);
        let diamonds = tracks
            .iter()
            .find(|t| t.title == "Diamonds")
            .expect("found");
        assert_eq!(diamonds.artist, "Rihanna");
        assert_eq!(diamonds.ext, "mp3");
        let loose = tracks.iter().find(|t| t.title == "loose").expect("found");
        assert_eq!((loose.artist.as_str(), loose.size), ("", 2));

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn cached_durations_are_reused() {
        let root = temp_dir("cache");
        std::fs::write(root.join("a.mp3"), b"x").expect("write");
        let first = scan(&root, &DurationCache::new());
        let mut cache = DurationCache::new();
        cache.insert(first[0].cache_key.clone(), 123.5);
        assert_eq!(scan(&root, &cache)[0].duration, Some(123.5));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn inside_check_blocks_escapes() {
        let root = temp_dir("inside");
        std::fs::write(root.join("a.mp3"), b"x").expect("write");
        assert!(is_inside(&root, &root.join("a.mp3")));
        assert!(!is_inside(&root, &root));
        assert!(!is_inside(&root, &root.join("..")));
        assert!(!is_inside(&root, Path::new(r"C:\Windows\notepad.exe")));
        let _ = std::fs::remove_dir_all(&root);
    }

    /// A cancelled run leaves the song that was converting at its real name.
    /// Only a file that is new since the run started, matches a song that was
    /// cut short and matches no finished song is unfinished. Anything else is
    /// kept, whatever the file name pattern.
    #[test]
    fn unfinished_files_need_a_positive_match() {
        let root = temp_dir("unfinished");
        std::fs::create_dir_all(root.join("Isabel LaRosa")).expect("mkdir");
        let old = root.join("Isabel LaRosa").join("Muse.mp3");
        std::fs::write(&old, b"old").expect("write");
        let before = audio_files(&root);

        let finished_files = [
            "Isabel LaRosa/Favorite.mp3", // {artist}/{title}
            "01 - Hope It Hurts.mp3",     // {track-number} - {title}
            "Famous - Isabel LaRosa.mp3", // {title} - {artist}
            "Badshah - Banger.mp3",       // {artist} - {title}, several artists
            "We Found Love (feat. Calvin Harris).mp3",
            "Why.mp3", // "?" cannot be in a file name
        ];
        let half = root.join("Isabel LaRosa").join("Favorite - English.mp3");
        let half2 = root.join("02 - Burning.mp3");
        let stranger = root.join("Something Else.mp3");
        for f in finished_files.iter().map(|f| root.join(f)).chain([
            half.clone(),
            half2.clone(),
            stranger.clone(),
        ]) {
            std::fs::write(&f, b"new").expect("write");
        }

        let finished: Vec<String> = [
            "Isabel LaRosa - Favorite",
            "Isabel LaRosa - Hope It Hurts",
            "Isabel LaRosa - Famous",
            "Badshah, Aastha Gill - Banger",
            "Rihanna, Calvin Harris - We Found Love (feat. Calvin Harris)",
            "Isabel LaRosa - Why?",
        ]
        .map(String::from)
        .to_vec();
        let cut_short = vec![
            "Isabel LaRosa - Favorite - English".to_string(),
            "Isabel LaRosa - Burning".to_string(),
        ];
        let got = unfinished_files(&root, &before, &finished, &cut_short);
        let mut want = vec![half, half2];
        want.sort();
        assert_eq!(got, want);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// Review round 3 (R1b): with `{album}` in the pattern, the cut-short
    /// title track's name sits in every finished song's file name. Only a
    /// cut-short title that contains the finished one may win.
    #[test]
    fn album_in_the_pattern_keeps_finished_songs() {
        let cut = vec![squashed_title("Rihanna - Talk That Talk")];
        let done: Vec<String> = [
            "Rihanna - We Found Love",
            "Rihanna - Farewell",
            "Rihanna - You Da One",
        ]
        .iter()
        .map(|n| squashed_title(n))
        .collect();
        for stem in [
            "Talk That Talk - We Found Love",
            "Talk That Talk - Farewell",
            "Rihanna - Talk That Talk - You Da One",
        ] {
            assert!(
                !is_unfinished(&squash(stem), &cut, &done),
                "{stem} must be kept"
            );
        }
        assert!(is_unfinished(
            &squash("Talk That Talk - Talk That Talk"),
            &cut,
            &done
        ));
        // The case the rule exists for: "Favorite - English" holds "Favorite".
        let cut = vec![squashed_title("Isabel LaRosa - Favorite - English")];
        let done = vec![squashed_title("Isabel LaRosa - Favorite")];
        assert!(is_unfinished(&squash("Favorite - English"), &cut, &done));
        assert!(!is_unfinished(&squash("Favorite"), &cut, &done));
    }
}
