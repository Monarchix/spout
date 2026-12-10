//! Runs spotDL (and other helper processes) without a console window and
//! streams their output line by line.

use std::io::Read;
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;

use crate::settings::Settings;

/// Windows `CREATE_NO_WINDOW`: no console flashes up behind the app.
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// A `Command` that never opens a console window.
pub fn quiet_command(program: impl AsRef<std::ffi::OsStr>) -> Command {
    let mut cmd = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(unix)]
    {
        // Its own process group, so a cancel can kill what it starts too.
        // shortcut: unlike Windows' job object, nothing ends this group if
        // Spout itself is force-quit or crashes (Quit does end it); add a
        // watchdog if that turns out to matter.
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    #[cfg(target_os = "android")]
    crate::android::apply_env(&mut cmd);
    cmd
}

/// The command that starts spotDL (`python -m spotdl` on Android).
pub fn spotdl_command(spotdl: &str) -> Command {
    let mut cmd = quiet_command(spotdl.trim());
    if cfg!(target_os = "android") {
        cmd.args(crate::android::SPOTDL_ARGS);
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
    // Android has no Deno: yt-dlp's YouTube solver runs on the bundled QuickJS.
    #[cfg(target_os = "android")]
    {
        args.push("--yt-dlp-args".into());
        args.push(crate::android::yt_dlp_args());
    }
    // Last, because `--m3u` takes an optional value and would otherwise
    // swallow whatever follows it.
    if s.m3u {
        args.push("--m3u".into());
    }
    args
}

/// The command line as the log shows it (passwords masked, see [`mask_passwords`]).
pub fn shown_command(s: &Settings, link: &str) -> String {
    format!("> spotdl {}", build_args(s, link).join(" "))
}

/// Replace the password in every `scheme://user:pass@host` in a log line
/// with `***`, so a log copied into a bug report does not give a proxy
/// password away. spotDL's own error lines can repeat the proxy too.
pub fn mask_passwords(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(i) = rest.find("://") {
        let (head, tail) = rest.split_at(i + 3);
        out.push_str(head);
        let end = tail
            .find(|c: char| c.is_whitespace() || matches!(c, '\'' | '"' | ')' | ']' | '>' | ','))
            .unwrap_or(tail.len());
        let (url, after) = tail.split_at(end);
        match url.rsplit_once('@').and_then(|(auth, host)| {
            let (user, _) = auth.split_once(':')?;
            Some(format!("{user}:***@{host}"))
        }) {
            Some(masked) => out.push_str(&masked),
            None => out.push_str(url),
        }
        rest = after;
    }
    out.push_str(rest);
    out
}

/// Where Spout's spotDL keeps its Spotify web session (tokens and query
/// hashes) between runs. Ignored by any other spotDL.
/// Spout's own Deno goes first on PATH, where spotDL and yt-dlp look for it.
pub fn apply_spout_env(cmd: &mut Command, deps_root: &Path) {
    cmd.env(
        "SPOTDL_FREE_CACHE",
        deps_root.join("cache").join("spotify-web-session.json"),
    );
    let st = crate::deps::load_state(deps_root);
    if let Some(dir) =
        crate::deps::managed_deno(deps_root, &st).and_then(|d| d.parent().map(Path::to_path_buf))
    {
        let rest = std::env::var_os("PATH").unwrap_or_default();
        if let Ok(path) =
            std::env::join_paths(std::iter::once(dir).chain(std::env::split_paths(&rest)))
        {
            cmd.env("PATH", path);
        }
    }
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
            "{} was not found at {spotdl}. Fix the path in Settings.",
            crate::deps::exe("spotdl")
        ));
    }
    let out = Path::new(s.output_dir.trim());
    std::fs::create_dir_all(out)
        .map_err(|e| format!("Could not create the output folder {}: {e}", out.display()))?;

    let mut cmd = spotdl_command(spotdl);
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
    if cfg!(target_os = "android") {
        return crate::android::kill_tree(pid);
    }
    if cfg!(unix) {
        // The whole process group quiet_command gave it: asked to stop first,
        // so ffmpeg and spotDL can remove their part files, then forced.
        let group = format!("-{pid}");
        let _ = std::process::Command::new("/bin/kill")
            .args(["-TERM", "--", &group])
            .status();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_secs(3));
            let _ = std::process::Command::new("/bin/kill")
                .args(["-KILL", "--", &group])
                .status();
        });
        return;
    }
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
    fn log_hides_the_proxy_password() {
        let s = Settings {
            proxy_enabled: true,
            proxy_url: "http://me:secret1@127.0.0.1:8080".into(),
            ..Settings::default()
        };
        let line = mask_passwords(&shown_command(&s, LINK));
        assert!(!line.contains("secret1"), "{line}");
        assert!(
            line.contains("--proxy http://me:***@127.0.0.1:8080"),
            "{line}"
        );
        assert_eq!(
            mask_passwords(
                "ProxyError('http://me:secret1@1.2.3.4:80') and https://open.spotify.com/x"
            ),
            "ProxyError('http://me:***@1.2.3.4:80') and https://open.spotify.com/x"
        );
        // spotDL itself still gets the real password.
        assert!(build_args(&s, LINK).contains(&"http://me:secret1@127.0.0.1:8080".to_string()));
    }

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
        let want = Path::new(r"X:\deps")
            .join("cache")
            .join("spotify-web-session.json");
        assert_eq!(set, vec![want.to_string_lossy().into_owned()]);
    }

    /// A clean install has no `~/.spotdl/deno`: spotDL and yt-dlp find
    /// Spout's own Deno first on PATH.
    #[test]
    fn spotdl_finds_spouts_own_deno_first() {
        let root = std::env::temp_dir().join(format!("spout-deno-path-{}", std::process::id()));
        let dir = root.join("deno-2.9.9-1");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(crate::deps::exe("deno")), b"").unwrap();
        std::fs::write(
            root.join("state.json"),
            r#"{"deno":"deno-2.9.9-1","deno_version":"2.9.9"}"#,
        )
        .unwrap();
        let mut cmd = quiet_command("spotdl");
        apply_spout_env(&mut cmd, &root);
        let path = cmd
            .get_envs()
            .find(|(k, _)| *k == "PATH")
            .and_then(|(_, v)| v)
            .expect("PATH set")
            .to_owned();
        assert_eq!(std::env::split_paths(&path).next(), Some(dir));
        let _ = std::fs::remove_dir_all(&root);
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
        let cmd = if cfg!(windows) {
            let mut c = quiet_command("cmd");
            c.args(["/C", "echo one& echo two 1>&2"]);
            c
        } else {
            let mut c = quiet_command("sh");
            c.args(["-c", "echo one; echo two 1>&2"]);
            c
        };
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
    #[cfg(windows)]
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
