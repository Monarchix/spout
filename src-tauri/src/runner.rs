//! Runs spotDL (and other helper processes) without a console window and
//! streams their output line by line.

use std::io::Read;
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;

use crate::settings::Settings;

/// Windows `CREATE_NO_WINDOW`: no console flashes up behind the app.
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// A `Command` that never opens a console window.
pub fn quiet_command(program: impl AsRef<std::ffi::OsStr>) -> Command {
    let mut cmd = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

/// The spotDL arguments for one link. `link` must already be canonical.
pub fn build_args(s: &Settings, link: &str) -> Vec<String> {
    let mut args: Vec<String> = vec![
        "download".into(),
        link.into(),
        "--format".into(),
        s.format.clone(),
        "--bitrate".into(),
        s.bitrate.clone(),
        "--threads".into(),
        s.threads.to_string(),
        "--output".into(),
        s.output_template.trim().to_string(),
        "--overwrite".into(),
        s.overwrite.clone(),
        // One plain line per change instead of a redrawn Rich table.
        "--simple-tui".into(),
        "--print-errors".into(),
    ];
    if !s.lyrics {
        // An empty provider list: no lyrics lookups at all.
        args.push("--lyrics".into());
    }
    if s.proxy_enabled {
        args.push("--proxy".into());
        args.push(s.proxy_url.trim().to_string());
    }
    if !s.ffmpeg_path.trim().is_empty() {
        args.push("--ffmpeg".into());
        args.push(s.ffmpeg_path.trim().to_string());
    }
    if s.sponsor_block {
        args.push("--sponsor-block".into());
    }
    // Last, because `--m3u` takes an optional value and would otherwise
    // swallow whatever follows it.
    if s.m3u {
        args.push("--m3u".into());
    }
    args
}

/// Where Spout's spotDL keeps its Spotify web session (tokens and query
/// hashes) between runs. Ignored by any other spotDL.
pub fn apply_spout_env(cmd: &mut Command, deps_root: &Path) {
    cmd.env(
        "SPOTDL_FREE_CACHE",
        deps_root.join("cache").join("spotify-web-session.json"),
    );
}

/// Proxy variables for a child process. spotDL's own `--proxy` only covers the
/// download; the search requests read these.
pub fn apply_proxy_env(cmd: &mut Command, s: &Settings) {
    if s.proxy_enabled {
        let url = s.proxy_url.trim();
        for key in ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY"] {
            cmd.env(key, url);
        }
    }
}

/// Run a process to completion, handing every output line (stdout and stderr,
/// in arrival order) to `on_line`. `on_spawn` sees the process as soon as it
/// has started.
pub fn run_streaming(
    mut cmd: Command,
    on_spawn: &mut dyn FnMut(&Child),
    on_line: &mut dyn FnMut(&str),
) -> std::io::Result<Option<i32>> {
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        // Python defaults to the ANSI code page when piped, which turns
        // Persian titles into question marks.
        .env("PYTHONIOENCODING", "utf-8")
        .env("PYTHONUTF8", "1")
        .env("PYTHONUNBUFFERED", "1")
        // Rich wraps at 80 columns when there is no terminal; a wide console
        // keeps each message on one line.
        .env("COLUMNS", "1000")
        .env("NO_COLOR", "1");

    let mut child = cmd.spawn()?;
    on_spawn(&child);

    let (tx, rx) = mpsc::channel::<String>();
    let mut readers = Vec::new();
    let pipes: [Option<Box<dyn Read + Send>>; 2] = [
        child
            .stdout
            .take()
            .map(|p| Box::new(p) as Box<dyn Read + Send>),
        child
            .stderr
            .take()
            .map(|p| Box::new(p) as Box<dyn Read + Send>),
    ];
    for pipe in pipes.into_iter().flatten() {
        let tx = tx.clone();
        readers.push(std::thread::spawn(move || pump_lines(pipe, &tx)));
    }
    drop(tx);

    for line in rx {
        on_line(&line);
    }
    for r in readers {
        let _ = r.join();
    }
    Ok(child.wait()?.code())
}

/// Split a byte stream on `\n` and `\r` (progress bars redraw with `\r`).
fn pump_lines(mut pipe: Box<dyn Read + Send>, tx: &mpsc::Sender<String>) {
    let mut buf = [0u8; 8192];
    let mut pending: Vec<u8> = Vec::new();
    loop {
        let n = match pipe.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => n,
        };
        for &b in &buf[..n] {
            if b == b'\n' || b == b'\r' {
                if !pending.is_empty() {
                    let _ = tx.send(String::from_utf8_lossy(&pending).into_owned());
                    pending.clear();
                }
            } else {
                pending.push(b);
            }
        }
    }
    if !pending.is_empty() {
        let _ = tx.send(String::from_utf8_lossy(&pending).into_owned());
    }
}

/// Run spotDL for one link in the output folder.
pub fn run_spotdl(
    s: &Settings,
    link: &str,
    on_spawn: &mut dyn FnMut(&Child),
    on_line: &mut dyn FnMut(&str),
) -> Result<Option<i32>, String> {
    let spotdl = s.spotdl_path.trim();
    if spotdl.is_empty() {
        return Err("spotDL is not installed yet. Open Setup to install it.".into());
    }
    if !Path::new(spotdl).is_file() {
        return Err(format!(
            "spotdl.exe was not found at {spotdl}. Fix the path in Settings."
        ));
    }
    let out = Path::new(s.output_dir.trim());
    std::fs::create_dir_all(out)
        .map_err(|e| format!("Could not create the output folder {}: {e}", out.display()))?;

    let mut cmd = quiet_command(spotdl);
    cmd.args(build_args(s, link)).current_dir(out);
    apply_proxy_env(&mut cmd, s);
    apply_spout_env(&mut cmd, &crate::deps::root());
    run_streaming(cmd, on_spawn, on_line).map_err(|e| format!("Could not start spotDL: {e}"))
}

/// Put a process in a Windows job object that kills it, and everything it
/// starts afterwards, when the returned handle is dropped, including when
/// Spout itself is killed from Task Manager. `None` if Windows refused.
#[cfg(windows)]
pub fn kill_on_close(child: &Child) -> Option<win32job::Job> {
    use std::os::windows::io::AsRawHandle;
    let mut info = win32job::ExtendedLimitInfo::new();
    info.limit_kill_on_job_close();
    let job = win32job::Job::create_with_limit_info(&info).ok()?;
    job.assign_process(child.as_raw_handle() as isize).ok()?;
    Some(job)
}

/// Kill a process and everything it started (spotDL spawns ffmpeg and yt-dlp).
pub fn kill_tree(pid: u32) {
    let _ = quiet_command("taskkill")
        .args(["/PID", &pid.to_string(), "/T", "/F"])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
}

#[cfg(test)]
mod tests {
    use super::*;

    const LINK: &str = "https://open.spotify.com/track/3tyPOhuVnt5zd5kGfxbCyL";

    #[test]
    fn default_args_match_the_known_working_command() {
        let args = build_args(&Settings::default(), LINK);
        let joined = args.join(" ");
        assert!(joined.starts_with(&format!(
            "download {LINK} --format mp3 --bitrate 320k --threads 16"
        )));
        assert!(joined.contains("--output {artist}/{title}.{output-ext}"));
        assert!(
            !joined.contains("--proxy"),
            "no proxy unless the user sets one"
        );
        let with_proxy = Settings {
            proxy_enabled: true,
            proxy_url: "http://127.0.0.1:8080".into(),
            ..Settings::default()
        };
        assert!(build_args(&with_proxy, LINK)
            .join(" ")
            .contains("--proxy http://127.0.0.1:8080"));
        assert!(joined.contains("--simple-tui"));
        assert!(joined.contains("--overwrite skip"));
        assert!(!joined.contains("--m3u") && !joined.contains("--sponsor-block"));
        // Lyrics off by default: an empty `--lyrics` list skips the lyrics
        // sites, which often refuse (a few seconds per song before the search).
        let at = args.iter().position(|a| a == "--lyrics").expect("--lyrics");
        assert!(args.get(at + 1).is_none_or(|next| next.starts_with("--")));
    }

    #[test]
    fn lyrics_on_leaves_spotdls_own_providers() {
        let s = Settings {
            lyrics: true,
            ..Settings::default()
        };
        assert!(!build_args(&s, LINK).contains(&"--lyrics".to_string()));
    }

    /// spotDL is told where to keep its Spotify web session between runs.
    #[test]
    fn spotdl_gets_the_spotify_cache_folder() {
        let mut cmd = quiet_command("spotdl");
        apply_spout_env(&mut cmd, Path::new(r"X:\deps"));
        let set: Vec<_> = cmd
            .get_envs()
            .filter(|(k, _)| *k == "SPOTDL_FREE_CACHE")
            .filter_map(|(_, v)| v.map(|v| v.to_string_lossy().into_owned()))
            .collect();
        assert_eq!(
            set,
            vec![r"X:\deps\cache\spotify-web-session.json".to_string()]
        );
    }

    #[test]
    fn optional_flags_follow_settings() {
        let s = Settings {
            proxy_enabled: false,
            m3u: true,
            sponsor_block: true,
            overwrite: "force".into(),
            ..Settings::default()
        };
        let args = build_args(&s, LINK);
        assert!(!args.contains(&"--proxy".to_string()));
        assert!(args.contains(&"--sponsor-block".to_string()));
        assert_eq!(
            args.last().map(String::as_str),
            Some("--m3u"),
            "--m3u must be last"
        );
        assert!(args
            .windows(2)
            .any(|w| w[0] == "--overwrite" && w[1] == "force"));
    }

    #[test]
    fn streams_stdout_and_stderr_lines() {
        let mut cmd = quiet_command("cmd");
        cmd.args(["/C", "echo one& echo two 1>&2"]);
        let mut lines = Vec::new();
        let mut pid = 0;
        let code = run_streaming(cmd, &mut |c| pid = c.id(), &mut |l| {
            lines.push(l.trim().to_string())
        })
        .expect("cmd runs");
        assert_eq!(code, Some(0));
        assert!(pid > 0);
        lines.sort();
        assert_eq!(lines, vec!["one", "two"]);
    }

    /// If Spout dies, the job handle closes and spotDL goes with it.
    #[test]
    fn dropping_the_job_kills_the_process() {
        let mut child = quiet_command("cmd")
            .args(["/C", "ping -n 30 127.0.0.1 >nul"])
            .stdout(Stdio::null())
            .spawn()
            .expect("cmd runs");
        let job = kill_on_close(&child).expect("job object");
        assert!(child.try_wait().expect("wait").is_none(), "still running");
        drop(job);
        let started = std::time::Instant::now();
        while child.try_wait().expect("wait").is_none() {
            assert!(
                started.elapsed().as_secs() < 5,
                "process survived the job closing"
            );
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
    }
}
