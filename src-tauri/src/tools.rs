//! Checks on the outside world: are the tools there, does the proxy work, and
//! the spotDL updater.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, Instant};

use serde::Serialize;

use crate::library::ffprobe_path;
use crate::runner::{apply_proxy_env, kill_tree, quiet_command, run_streaming, spotdl_command};
use crate::settings::{proxy_url_ok, spotdl_name_ok, Settings};

#[derive(Debug, Serialize)]
pub struct ToolStatus {
    pub spotdl_exists: bool,
    pub spotdl_version: Option<String>,
    pub ffmpeg_exists: bool,
    pub ffprobe_found: bool,
    pub output_dir_exists: bool,
}

pub fn check_tools(s: &Settings) -> ToolStatus {
    let spotdl = Path::new(s.spotdl_path.trim());
    // Only ever run a spotdl*.exe: this check fires while the path is being
    // typed, and must not start whatever program the text happens to name.
    // On Android the path is always the built-in launcher.
    let spotdl_exists =
        spotdl.is_file() && (cfg!(target_os = "android") || spotdl_name_ok(&s.spotdl_path));
    let spotdl_version = spotdl_exists
        .then(|| {
            let mut cmd = spotdl_command(&s.spotdl_path);
            cmd.arg("--version");
            output_within(cmd, Duration::from_secs(10))
        })
        .flatten()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .filter(|v| !v.is_empty() && v.len() < 40);

    let probe = ffprobe_path(&s.ffmpeg_path);
    let ffprobe_found = quiet_command(&probe)
        .arg("-version")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|st| st.success());

    ToolStatus {
        spotdl_exists,
        spotdl_version,
        ffmpeg_exists: Path::new(s.ffmpeg_path.trim()).is_file(),
        ffprobe_found,
        output_dir_exists: Path::new(s.output_dir.trim()).is_dir(),
    }
}

/// Run a command and collect its stdout, killing it (and what it started) if
/// it has not finished within `limit`.
pub fn output_within(
    mut cmd: std::process::Command,
    limit: Duration,
) -> Option<std::process::Output> {
    let child = cmd
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let pid = child.id();
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(child.wait_with_output());
    });
    match rx.recv_timeout(limit) {
        Ok(out) => out.ok(),
        Err(_) => {
            kill_tree(pid);
            None
        }
    }
}

#[derive(Debug, Serialize)]
pub struct ProxyTest {
    pub ok: bool,
    pub detail: String,
    pub millis: u128,
}

/// Fetch music.youtube.com through the proxy. Any HTTP answer at all proves the
/// route works; only a connection failure counts as failed.
pub fn test_proxy(url: &str) -> ProxyTest {
    let url = url.trim();
    let started = Instant::now();
    let fail = |detail: String| ProxyTest {
        ok: false,
        detail,
        millis: started.elapsed().as_millis(),
    };

    if !proxy_url_ok(url) {
        return fail("The address should look like http://127.0.0.1:8080".into());
    }
    // The same rule as spotDL's, so the test can never pass an address
    // spotDL would refuse.
    let proxy = match ureq::Proxy::new(url) {
        Ok(p) => p,
        Err(e) => return fail(format!("Not a usable proxy address: {e}")),
    };
    let agent = ureq::AgentBuilder::new()
        .proxy(proxy)
        .timeout_connect(Duration::from_secs(8))
        .timeout(Duration::from_secs(15))
        .redirects(0)
        .build();

    match agent.get("https://music.youtube.com/").call() {
        Ok(resp) => ProxyTest {
            ok: true,
            detail: format!("music.youtube.com answered (HTTP {})", resp.status()),
            millis: started.elapsed().as_millis(),
        },
        Err(ureq::Error::Status(code, _)) => ProxyTest {
            ok: true,
            detail: format!("music.youtube.com answered (HTTP {code})"),
            millis: started.elapsed().as_millis(),
        },
        Err(e) => fail(format!("Could not reach music.youtube.com: {e}")),
    }
}

/// `python(.exe)` of the venv that owns the configured spotDL.
fn venv_python(spotdl_path: &str) -> Option<PathBuf> {
    let py = Path::new(spotdl_path.trim()).with_file_name(crate::deps::exe("python"));
    py.is_file().then_some(py)
}

/// Upgrade spotDL inside its venv. Uses pip when the venv has it, and `uv pip`
/// otherwise (a venv made by uv ships without pip).
pub fn update_spotdl(s: &Settings, on_line: &mut dyn FnMut(&str)) -> Result<bool, String> {
    let python = venv_python(&s.spotdl_path)
        .ok_or("python.exe was not found next to spotdl.exe, so there is no venv to update.")?;

    let has_pip = quiet_command(&python)
        .args(["-m", "pip", "--version"])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|st| st.success());

    let mut cmd = if has_pip {
        on_line("> python -m pip install -U spotdl");
        let mut c = quiet_command(&python);
        c.args(["-m", "pip", "install", "-U", "spotdl"]);
        c
    } else {
        on_line("> uv pip install --python <venv python> -U spotdl");
        let mut c = quiet_command("uv");
        c.args(["pip", "install", "--python"])
            .arg(&python)
            .args(["-U", "spotdl"]);
        c
    };
    apply_proxy_env(&mut cmd, s);

    let code = run_streaming(cmd, &mut |_: &std::process::Child| {}, on_line)
        .map_err(|e| format!("Could not start the updater: {e}"))?;
    Ok(code == Some(0))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn proxy_test_rejects_malformed_addresses_without_touching_the_network() {
        let r = test_proxy("127.0.0.1:8080");
        assert!(!r.ok);
        assert!(r.detail.contains("http://"));
    }

    #[test]
    fn proxy_test_refuses_what_spotdl_refuses() {
        for url in [
            "socks5://127.0.0.1:8080",
            "http://localhost:8080",
            "http://127.0.0.1:8080/",
        ] {
            let r = test_proxy(url);
            assert!(!r.ok, "{url}: {}", r.detail);
        }
    }

    #[test]
    fn proxy_test_reports_a_dead_proxy_as_failed() {
        // Port 9 (discard) on loopback: nothing listens there.
        let r = test_proxy("http://127.0.0.1:9");
        assert!(!r.ok, "{}", r.detail);
    }

    /// Needs a running proxy named in `SPOUT_TEST_PROXY`
    /// (e.g. `http://127.0.0.1:8080`): `cargo test -- --ignored`.
    #[test]
    #[ignore = "needs a proxy and the network"]
    fn live_proxy_reaches_youtube_music() {
        let Some(url) = std::env::var("SPOUT_TEST_PROXY")
            .ok()
            .filter(|u| !u.is_empty())
        else {
            eprintln!("SPOUT_TEST_PROXY not set; skipped");
            return;
        };
        let r = test_proxy(&url);
        assert!(r.ok, "{}", r.detail);
    }

    /// Needs the real spotDL and ffmpeg installs: `cargo test -- --ignored`.
    #[test]
    #[ignore = "needs the real spotDL and ffmpeg installs"]
    fn real_tools_are_found() {
        let t = check_tools(&crate::deps::resolve(&Settings::default()));
        assert!(
            t.spotdl_exists && t.ffmpeg_exists && t.ffprobe_found,
            "{t:?}"
        );
        assert!(t.spotdl_version.is_some());
    }

    #[test]
    fn spotdl_check_never_runs_another_program() {
        let s = Settings {
            spotdl_path: r"C:\Windows\System32
otepad.exe"
                .into(),
            ..Settings::default()
        };
        let t = check_tools(&s);
        assert!(!t.spotdl_exists && t.spotdl_version.is_none(), "{t:?}");
    }

    #[test]
    fn a_hanging_program_is_killed_after_the_timeout() {
        let cmd = if cfg!(windows) {
            let mut c = quiet_command("cmd");
            c.args(["/C", "ping -n 30 127.0.0.1 >nul"]);
            c
        } else {
            let mut c = quiet_command("sh");
            c.args(["-c", "sleep 30"]);
            c
        };
        let started = Instant::now();
        assert!(output_within(cmd, Duration::from_millis(800)).is_none());
        assert!(
            started.elapsed() < Duration::from_secs(10),
            "{:?}",
            started.elapsed()
        );
    }

    #[test]
    fn missing_tools_are_reported_missing() {
        let s = Settings {
            spotdl_path: r"Z:\nope\spotdl.exe".into(),
            ffmpeg_path: r"Z:\nope\ffmpeg.exe".into(),
            output_dir: r"Z:\nope\out".into(),
            ..Settings::default()
        };
        let t = check_tools(&s);
        assert!(!t.spotdl_exists && !t.ffmpeg_exists && !t.output_dir_exists);
        assert!(t.spotdl_version.is_none());
    }
}
