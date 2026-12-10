//! The phone's music library: tags, cover art and playlists.
//!
//! Tags come from the files themselves (spotDL writes title, artist, album
//! and the cover), cached per file version like the song lengths. Playlists
//! are plain `.m3u` files in `<output>/Playlists`, so any music player sees
//! the same lists and there is nothing to export.

use std::collections::HashMap;
use std::path::{Component, Path, PathBuf};

use lofty::config::WriteOptions;
use lofty::prelude::*;
use lofty::tag::Tag;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::library::Track;

/// What the files' own tags say. Empty strings when a tag is missing.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Tags {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub album_artist: String,
    pub track: Option<u32>,
    pub duration: Option<f64>,
    /// kbit/s.
    pub bitrate: Option<u32>,
    pub has_cover: bool,
}

pub type TagCache = HashMap<String, Tags>;

/// A library file with its tags; names fall back to the file and folder.
#[derive(Debug, Clone, Serialize)]
pub struct Song {
    pub path: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub album_artist: String,
    pub track: Option<u32>,
    pub duration: Option<f64>,
    pub bitrate: Option<u32>,
    pub has_cover: bool,
    pub ext: String,
    pub size: u64,
    pub modified: u64,
}

/// Relaxed: spotDL's MP3s carry frames the strict parser refuses outright.
fn open(path: &Path) -> Result<lofty::file::TaggedFile, String> {
    use lofty::config::{ParseOptions, ParsingMode};
    lofty::probe::Probe::open(path)
        .map_err(|e| e.to_string())?
        .options(ParseOptions::new().parsing_mode(ParsingMode::Relaxed))
        .read()
        .map_err(|e| e.to_string())
}

/// `None` when the file cannot be read (still being written, damaged).
pub fn read_tags(path: &Path) -> Option<Tags> {
    let file = open(path).ok()?;
    let props = file.properties();
    let mut tags = Tags {
        duration: Some(props.duration().as_secs_f64()).filter(|d| *d > 0.0),
        bitrate: props.audio_bitrate().or(props.overall_bitrate()),
        ..Tags::default()
    };
    if let Some(tag) = file.primary_tag().or_else(|| file.first_tag()) {
        let text = |v: Option<std::borrow::Cow<'_, str>>| {
            v.map(|s| s.trim().to_string()).unwrap_or_default()
        };
        tags.title = text(tag.title());
        tags.artist = text(tag.artist());
        tags.album = text(tag.album());
        tags.album_artist = tag
            .get_string(ItemKey::AlbumArtist)
            .unwrap_or_default()
            .trim()
            .to_string();
        tags.track = tag.track();
        tags.has_cover = !tag.pictures().is_empty();
    }
    Some(tags)
}

/// Every library file with its tags. Files not in `cache` are read and added.
pub fn songs(tracks: &[Track], cache: &mut TagCache) -> Vec<Song> {
    tracks
        .iter()
        .map(|t| {
            // A file that cannot be read is tried again next time, not cached.
            let tags = match cache.get(&t.cache_key) {
                // No duration = a failed read cached by an older build: read again.
                Some(tags) if tags.duration.is_some() => tags.clone(),
                _ => {
                    let tags = read_tags(Path::new(&t.path));
                    if let Some(tags) = &tags {
                        cache.insert(t.cache_key.clone(), tags.clone());
                    }
                    tags.unwrap_or_default()
                }
            };
            let or = |tag: &str, fallback: &str| {
                if tag.is_empty() {
                    fallback.to_string()
                } else {
                    tag.to_string()
                }
            };
            Song {
                path: t.path.clone(),
                title: or(&tags.title, &t.title),
                artist: or(&tags.artist, &t.artist),
                album: tags.album.clone(),
                album_artist: or(&tags.album_artist, &tags.artist),
                track: tags.track,
                duration: tags.duration.or(t.duration),
                bitrate: tags.bitrate,
                has_cover: tags.has_cover,
                ext: t.ext.clone(),
                size: t.size,
                modified: t.modified,
            }
        })
        .collect()
}

/// Drop cache entries for files that are gone or changed.
pub fn prune(cache: &mut TagCache, tracks: &[Track]) {
    let live: std::collections::HashSet<&str> =
        tracks.iter().map(|t| t.cache_key.as_str()).collect();
    cache.retain(|k, _| live.contains(k.as_str()));
}

/// The embedded cover as JPEG, `size` pixels square at most (0: as stored).
/// Thumbnails are made once and kept in `cache_dir`.
pub fn cover(path: &Path, size: u32, cache_dir: &Path) -> Option<Vec<u8>> {
    let meta = std::fs::metadata(path).ok()?;
    let stamp = format!(
        "{}|{}|{:?}|{size}",
        path.display(),
        meta.len(),
        meta.modified().ok()
    );
    let key = Sha256::digest(stamp.as_bytes());
    let cached = cache_dir.join(format!("{}.jpg", hex(&key[..12])));
    if let Ok(bytes) = std::fs::read(&cached) {
        return Some(bytes);
    }
    let file = open(path).ok()?;
    let tag = file.primary_tag().or_else(|| file.first_tag())?;
    let pic = tag
        .pictures()
        .iter()
        .find(|p| p.pic_type() == lofty::picture::PictureType::CoverFront)
        .or_else(|| tag.pictures().first())?;
    let img = image::load_from_memory(pic.data()).ok()?;
    let img = if size > 0 && (img.width() > size || img.height() > size) {
        img.thumbnail(size, size)
    } else {
        img
    };
    let mut out = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 85)
        .encode_image(&img.to_rgb8())
        .ok()?;
    if std::fs::create_dir_all(cache_dir).is_ok() {
        let _ = std::fs::write(&cached, &out);
    }
    Some(out)
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Set title, artist and album in the file itself.
pub fn write_tags(path: &Path, title: &str, artist: &str, album: &str) -> Result<(), String> {
    // Android lets an app write only the files it saved itself.
    if let Err(e) = std::fs::OpenOptions::new().append(true).open(path) {
        return Err(if e.kind() == std::io::ErrorKind::PermissionDenied {
            "Android lets Spout change only the songs this install saved.".to_string()
        } else {
            format!("Could not open the file: {e}")
        });
    }
    let fail = |e: &dyn std::fmt::Display| format!("Could not save the tags: {e}");
    let mut file = open(path).map_err(|e| fail(&e))?;
    if file.primary_tag().is_none() {
        file.insert_tag(Tag::new(file.primary_tag_type()));
    }
    let tag = file
        .primary_tag_mut()
        .ok_or("This file cannot hold tags.")?;
    tag.set_title(title.trim().to_string());
    tag.set_artist(artist.trim().to_string());
    if album.trim().is_empty() {
        tag.remove_album();
    } else {
        tag.set_album(album.trim().to_string());
    }
    // Save into a hidden copy, then swap it in: a crash mid-save cannot damage the song.
    let name = path.file_name().ok_or("No file name.")?.to_string_lossy();
    let temp = path.with_file_name(format!(".{name}"));
    let saved = std::fs::copy(path, &temp)
        .map_err(|e| fail(&e))
        .and_then(|_| {
            tag.save_to_path(&temp, WriteOptions::default())
                .map_err(|e| fail(&e))
        })
        .and_then(|_| std::fs::rename(&temp, path).map_err(|e| fail(&e)));
    if saved.is_err() {
        let _ = std::fs::remove_file(&temp);
    }
    saved
}

// ── Playlists ──────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize)]
pub struct Playlist {
    pub name: String,
    pub songs: Vec<String>,
}

pub fn playlist_dir(output: &Path) -> PathBuf {
    output.join("Playlists")
}

/// A playlist name that is safe as a file name.
pub fn valid_name(name: &str) -> Result<String, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("Give the playlist a name.".into());
    }
    if name.len() > 120
        || name.starts_with('.')
        || name
            .chars()
            .any(|c| "/\\:*?\"<>|".contains(c) || c.is_control())
    {
        return Err("A playlist name cannot start with a dot or hold / \\ : * ? \" < > |".into());
    }
    // Windows refuses these names (also with an extension) and a trailing dot.
    let stem = name
        .split('.')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_uppercase();
    let reserved = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (stem.len() == 4
            && (stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.as_bytes()[3].is_ascii_digit());
    if reserved || name.ends_with('.') {
        return Err("Windows does not allow that playlist name. Try another.".into());
    }
    Ok(name.to_string())
}

/// `.` and `..` removed without touching the disk (the file may be gone).
fn normalize(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for c in path.components() {
        match c {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            other => out.push(other),
        }
    }
    out
}

pub fn read_m3u(file: &Path) -> Vec<PathBuf> {
    let dir = file.parent().unwrap_or(Path::new(""));
    let bytes = std::fs::read(file).unwrap_or_default();
    String::from_utf8_lossy(&bytes)
        .lines()
        .map(|l| l.trim().trim_start_matches('\u{feff}'))
        .filter(|l| !l.is_empty() && !l.starts_with('#'))
        // Web links are kept as written; they are not files.
        .map(|l| match l.contains("://") {
            true => PathBuf::from(l),
            false => normalize(&dir.join(l.replace('\\', "/"))),
        })
        .collect()
}

/// Refuses to rewrite a playlist Spout could not read faithfully (another
/// app's file in a legacy text encoding), so saving never loses its lines.
pub fn check_writable(file: &Path) -> Result<(), String> {
    if !file.exists() {
        return Ok(());
    }
    let bytes = std::fs::read(file).map_err(|e| format!("Could not read the playlist: {e}"))?;
    match std::str::from_utf8(&bytes) {
        Ok(_) => Ok(()),
        Err(_) => Err("Another app saved this playlist in a text format Spout cannot keep, so Spout leaves it unchanged.".into()),
    }
}

/// Paths are written relative to the playlist, so the list survives the
/// folder being copied elsewhere.
pub fn write_m3u(file: &Path, songs: &[PathBuf]) -> Result<(), String> {
    let dir = file.parent().ok_or("No folder for the playlist.")?;
    let parent = dir.parent().unwrap_or(dir);
    let mut text = String::from("#EXTM3U\n");
    for song in songs {
        let line = match song.strip_prefix(parent) {
            Ok(rel) => format!("../{}", rel.to_string_lossy().replace('\\', "/")),
            Err(_) => song.to_string_lossy().into_owned(),
        };
        text.push_str(&line);
        text.push('\n');
    }
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    // Android's Music folder takes only audio and playlist names, so the
    // temporary file is a hidden .m3u (playlists() skips hidden files).
    let name = file
        .file_name()
        .ok_or("No name for the playlist.")?
        .to_string_lossy();
    let part = file.with_file_name(format!(".{name}"));
    std::fs::write(&part, text)
        .and_then(|()| std::fs::rename(&part, file))
        .map_err(|e| format!("Could not save the playlist: {e}"))
}

pub fn playlists(output: &Path) -> Vec<Playlist> {
    let Ok(entries) = std::fs::read_dir(playlist_dir(output)) else {
        return Vec::new();
    };
    let mut out: Vec<Playlist> = entries
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            p.extension()
                .is_some_and(|e| e.eq_ignore_ascii_case("m3u") || e.eq_ignore_ascii_case("m3u8"))
        })
        .filter(|p| {
            !p.file_name()
                .is_some_and(|n| n.to_string_lossy().starts_with('.'))
        })
        .map(|p| Playlist {
            name: p
                .file_stem()
                .map(|s| s.to_string_lossy().into_owned())
                .unwrap_or_default(),
            songs: read_m3u(&p)
                .iter()
                .map(|s| s.to_string_lossy().into_owned())
                .collect(),
        })
        .collect();
    out.sort_by_key(|p| p.name.to_lowercase());
    out
}

pub fn playlist_file(output: &Path, name: &str) -> Result<PathBuf, String> {
    let name = valid_name(name)?;
    let dir = playlist_dir(output);
    // A playlist another app saved as .m3u8 keeps that file.
    let m3u8 = dir.join(format!("{name}.m3u8"));
    let m3u = dir.join(format!("{name}.m3u"));
    Ok(if m3u8.exists() && !m3u.exists() {
        m3u8
    } else {
        m3u
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("spout-music-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn playlists_round_trip_with_relative_paths() {
        let root = temp("m3u");
        let songs = vec![
            root.join("Rihanna").join("SOS.mp3"),
            root.join("Eminem").join("The Monster.mp3"),
        ];
        let file = playlist_file(&root, "Gym").unwrap();
        write_m3u(&file, &songs).unwrap();
        let text = std::fs::read_to_string(&file).unwrap();
        assert!(text.starts_with("#EXTM3U\n../Rihanna/SOS.mp3\n"), "{text}");
        let lists = playlists(&root);
        assert_eq!(lists.len(), 1);
        assert_eq!(lists[0].name, "Gym");
        assert_eq!(read_m3u(&file), songs);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn foreign_playlists_are_kept_not_rewritten() {
        let root = temp("foreign");
        let dir = playlist_dir(&root);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("Radio.m3u8"),
            "#EXTM3U\nhttp://radio.example/stream\n",
        )
        .unwrap();
        assert_eq!(
            playlist_file(&root, "Radio").unwrap(),
            dir.join("Radio.m3u8")
        );
        assert_eq!(
            read_m3u(&dir.join("Radio.m3u8")),
            vec![PathBuf::from("http://radio.example/stream")]
        );
        std::fs::write(dir.join("Old.m3u"), b"C:\\Musik\\K\xf6ln.mp3\r\n").unwrap();
        assert_eq!(read_m3u(&dir.join("Old.m3u")).len(), 1);
        assert!(check_writable(&dir.join("Old.m3u")).is_err());
        assert!(check_writable(&dir.join("Radio.m3u8")).is_ok());
        assert!(check_writable(&dir.join("New.m3u")).is_ok());
    }

    #[test]
    fn m3u_from_other_players_is_read() {
        let root = temp("m3u-other");
        let dir = playlist_dir(&root);
        std::fs::create_dir_all(&dir).unwrap();
        let abs = root.join("a.mp3");
        let text = format!(
            "\u{feff}#EXTM3U\n#EXTINF:123,A - B\n..\\X\\b.mp3\n\n{}\n",
            abs.display()
        );
        std::fs::write(dir.join("Mix.m3u8"), text).unwrap();
        assert_eq!(
            read_m3u(&dir.join("Mix.m3u8")),
            vec![root.join("X").join("b.mp3"), abs]
        );
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn playlist_names_cannot_leave_the_folder() {
        for bad in ["CON", "nul", "Com1", "lpt9.m3u", "mix."] {
            assert!(valid_name(bad).is_err(), "{bad}");
        }
        assert!(valid_name("Console").is_ok());
        assert_eq!(valid_name("  Road trip ").unwrap(), "Road trip");
        for bad in ["", "  ", "../x", "a/b", "a\\b", ".hidden", "a:b"] {
            assert!(valid_name(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn tags_fall_back_to_file_and_folder_names() {
        let track = Track {
            path: "/m/Rihanna/SOS.mp3".into(),
            artist: "Rihanna".into(),
            title: "SOS".into(),
            ext: "mp3".into(),
            size: 1,
            modified: 2,
            duration: Some(3.0),
            cache_key: "k".into(),
        };
        let mut cache = TagCache::from([(
            "k".to_string(),
            Tags {
                album: "A Girl Like Me".into(),
                duration: Some(3.0),
                ..Tags::default()
            },
        )]);
        let song = &songs(std::slice::from_ref(&track), &mut cache)[0];
        assert_eq!(
            (
                song.title.as_str(),
                song.artist.as_str(),
                song.album.as_str()
            ),
            ("SOS", "Rihanna", "A Girl Like Me")
        );
        assert_eq!(song.duration, Some(3.0));
        // Unreadable files are not cached, so they are read again later.
        let broken = Track {
            path: "/nowhere/x.mp3".into(),
            cache_key: "gone".into(),
            ..track.clone()
        };
        assert_eq!(
            songs(std::slice::from_ref(&broken), &mut cache)[0].title,
            "SOS"
        );
        assert!(!cache.contains_key("gone"));
        // An old build's failed read (no duration) is read again, not trusted.
        cache.insert(
            "gone".into(),
            Tags {
                title: "stale".into(),
                ..Tags::default()
            },
        );
        assert_eq!(
            songs(std::slice::from_ref(&broken), &mut cache)[0].title,
            "SOS"
        );
        prune(&mut cache, &[]);
        assert!(cache.is_empty());
    }

    #[test]
    fn tags_and_cover_are_read_and_written() {
        // A real MP3 with an ID3 cover, made with ffmpeg when it is available.
        let dir = temp("tags");
        let mp3 = dir.join("s.mp3");
        let png = dir.join("c.png");
        image::RgbImage::from_pixel(64, 64, image::Rgb([120, 80, 220]))
            .save(&png)
            .unwrap();
        let ok = std::process::Command::new("ffmpeg")
            .args([
                "-v",
                "error",
                "-y",
                "-f",
                "lavfi",
                "-t",
                "1",
                "-i",
                "anullsrc=r=44100:cl=mono",
            ])
            .arg("-i")
            .arg(&png)
            .args([
                "-map",
                "0",
                "-map",
                "1",
                "-c:a",
                "libmp3lame",
                "-b:a",
                "128k",
                "-id3v2_version",
                "3",
            ])
            .args(["-metadata", "title=Old", "-metadata", "artist=Someone"])
            .arg(&mp3)
            .status()
            .is_ok_and(|s| s.success());
        if !ok {
            eprintln!("ffmpeg not available: skipped");
            return;
        }
        let tags = read_tags(&mp3).unwrap();
        assert_eq!(
            (tags.title.as_str(), tags.artist.as_str()),
            ("Old", "Someone")
        );
        assert!(tags.has_cover && tags.duration.is_some() && tags.bitrate.is_some());

        let thumb = cover(&mp3, 32, &dir.join("covers")).expect("cover");
        assert_eq!(image::load_from_memory(&thumb).unwrap().width(), 32);
        assert_eq!(
            cover(&mp3, 32, &dir.join("covers")),
            Some(thumb),
            "second read comes from the cache"
        );

        write_tags(&mp3, "New", "Me", "Album").unwrap();
        let tags = read_tags(&mp3).unwrap();
        assert_eq!(
            (
                tags.title.as_str(),
                tags.artist.as_str(),
                tags.album.as_str()
            ),
            ("New", "Me", "Album")
        );
        assert!(tags.has_cover, "writing tags keeps the cover");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
