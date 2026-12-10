//! `--selftest`: run the real download pipeline headlessly.
//!
//! Uses the same settings, the same command line, the same line parser and the
//! same job model as the window, downloads one known track into a temp folder,
//! checks a valid MP3 came out, and deletes the folder again.

use std::path::{Path, PathBuf};

use crate::library;
use crate::model::{Job, JobStatus, SongStatus};
use crate::parser::{clean_line, parse_line};
use crate::runner;
use crate::settings::{self, Settings};

const TRACK: &str = "https://open.spotify.com/track/3tyPOhuVnt5zd5kGfxbCyL";

fn find_mp3(dir: &Path) -> Option<PathBuf> {
    for entry in std::fs::read_dir(dir).ok()?.flatten() {
        let path = entry.path();
        if path.is_dir() {
            if let Some(found) = find_mp3(&path) {
                return Some(found);
            }
        } else if path
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("mp3"))
        {
            return Some(path);
        }
    }
    None
}

fn check_mp3(path: &Path, ffmpeg: &str) -> Result<String, String> {
    let bytes = std::fs::read(path).map_err(|e| format!("cannot read {}: {e}", path.display()))?;
    if bytes.len() < 500_000 {
        return Err(format!("file is only {} bytes", bytes.len()));
    }
    let id3 = bytes.starts_with(b"ID3");
    let frame_sync = bytes[0] == 0xFF && bytes[1] & 0xE0 == 0xE0;
    if !id3 && !frame_sync {
        return Err("file does not start with an ID3 tag or an MPEG frame".into());
    }
    let duration = library::probe_duration(&library::ffprobe_path(ffmpeg), path)
        .ok_or("ffprobe could not read a duration")?;
    if duration < 30.0 {
        return Err(format!("duration is only {duration:.1}s"));
    }
    Ok(format!("{} bytes, {duration:.1}s", bytes.len()))
}

/// Returns the process exit code: 0 on success.
pub fn run() -> i32 {
    let out_dir = std::env::temp_dir().join(format!("spout_selftest_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&out_dir);

    let s = crate::deps::resolve(&Settings {
        output_dir: out_dir.to_string_lossy().into_owned(),
        format: "mp3".into(),
        overwrite: "force".into(),
        ..settings::load(&settings::data_dir()).0
    });
    println!("selftest: {TRACK}");
    println!("selftest: output {}", out_dir.display());
    println!(
        "selftest: spotdl {}",
        runner::build_args(&s, TRACK).join(" ")
    );

    let mut job = Job::new(1, TRACK.into(), "selftest".into());
    let outcome = runner::run_spotdl(
        &s,
        TRACK,
        &mut |child| println!("selftest: pid {}", child.id()),
        &mut |raw| {
            let line = clean_line(raw);
            if !line.is_empty() {
                println!("  | {line}");
                job.apply(&parse_line(&line));
            }
        },
    );

    let result = (|| -> Result<String, String> {
        let exit = outcome?;
        job.finish(exit, false, "selftest".into());
        if exit != Some(0) {
            return Err(format!(
                "spotDL exited with {exit:?}: {}",
                job.error.clone().unwrap_or_default()
            ));
        }
        if job.status != JobStatus::Done {
            return Err(format!(
                "job ended as {:?}: {}",
                job.status,
                job.error.clone().unwrap_or_default()
            ));
        }
        let song = job
            .songs
            .iter()
            .find(|s| s.status == SongStatus::Downloaded)
            .ok_or("the parser saw no downloaded song")?;
        let url = song
            .url
            .as_deref()
            .ok_or("the parser saw no YouTube link for the song")?;
        let mp3 = find_mp3(&out_dir).ok_or("no .mp3 file appeared in the output folder")?;
        let detail = check_mp3(&mp3, &s.ffmpeg_path)?;
        Ok(format!(
            "\"{}\" <- {url}\n          {} ({detail})",
            song.name,
            mp3.strip_prefix(&out_dir).unwrap_or(&mp3).display()
        ))
    })();

    let removed = std::fs::remove_dir_all(&out_dir).is_ok() || !out_dir.exists();
    println!(
        "selftest: temp folder {}",
        if removed {
            "deleted"
        } else {
            "COULD NOT BE DELETED"
        }
    );

    match result {
        Ok(detail) => {
            println!("selftest: PASS {detail}");
            0
        }
        Err(reason) => {
            println!("selftest: FAIL {reason}");
            1
        }
    }
}

/// `--bootstrap`: install (or update) Spout's own tools headlessly, the same
/// way the window does, and print the progress. Exit code 0 = all ready.
pub fn bootstrap() -> i32 {
    let s = settings::load(&settings::data_dir()).0;
    let root = crate::deps::root();
    println!("bootstrap: tools folder {}", root.display());
    let mut last = String::new();
    let result = crate::deps::ensure(&s, &root, true, &mut |p| {
        let line = match p.total {
            Some(t) if t > 0 => format!("{}: {} {}%", p.item, p.stage, p.done * 100 / t),
            _ => format!("{}: {}", p.item, p.stage),
        };
        // Download percentages arrive four times a second; print each once.
        if line != last && !p.stage.is_empty() {
            println!("bootstrap: {line}");
            last = line;
        }
    });
    let st = crate::deps::load_state(&root);
    println!(
        "bootstrap: uv {:?}, spotDL {:?}, yt-dlp {:?}, ffmpeg {:?}, Deno {:?}",
        st.uv_version, st.spotdl_version, st.ytdlp_version, st.ffmpeg_version, st.deno_version
    );
    match result {
        Ok(()) if crate::deps::ready(&s) => {
            println!("bootstrap: READY");
            0
        }
        Ok(()) => {
            println!("bootstrap: FAIL tools still missing");
            1
        }
        Err(e) => {
            println!("bootstrap: FAIL {e}");
            1
        }
    }
}
