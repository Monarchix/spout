//! Settings, and where the app keeps its files.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

pub const FORMATS: [&str; 6] = ["mp3", "m4a", "flac", "opus", "ogg", "wav"];
pub const BITRATES: [&str; 7] = ["auto", "128k", "160k", "192k", "224k", "256k", "320k"];
pub const OVERWRITE: [&str; 3] = ["skip", "metadata", "force"];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Settings {
    pub output_dir: String,
    pub format: String,
    pub bitrate: String,
    pub threads: u32,
    pub proxy_enabled: bool,
    pub proxy_url: String,
    pub output_template: String,
    pub overwrite: String,
    pub m3u: bool,
    pub sponsor_block: bool,
    pub spotdl_path: String,
    pub ffmpeg_path: String,
    pub clipboard_watch: bool,
    pub notifications: bool,
    /// Check for newer spotDL, yt-dlp and ffmpeg once a day and install them.
    pub auto_update: bool,
    /// Look up lyrics. Off by default: lyrics sites often refuse automated
    /// requests, and each lookup costs a few seconds per song.
    pub lyrics: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            // Android: the shared Music folder (EXTERNAL_STORAGE is /sdcard).
            output_dir: default_output(
                std::env::var_os(if cfg!(target_os = "android") {
                    "EXTERNAL_STORAGE"
                } else if cfg!(windows) {
                    "USERPROFILE"
                } else {
                    "HOME"
                })
                .map(PathBuf::from),
            ),
            format: "mp3".into(),
            bitrate: "320k".into(),
            threads: 16,
            proxy_enabled: false,
            proxy_url: String::new(),
            output_template: "{artist}/{title}.{output-ext}".into(),
            overwrite: "skip".into(),
            m3u: false,
            sponsor_block: false,
            // Empty: Spout's own copies in `deps\`.
            spotdl_path: String::new(),
            ffmpeg_path: String::new(),
            clipboard_watch: false,
            notifications: true,
            auto_update: true,
            lyrics: false,
        }
    }
}

/// True for the addresses spotDL 4.6 accepts for `--proxy`:
/// `http(s)://[user[:pass]@]<IPv4>[:port]` with nothing after it. spotDL
/// refuses SOCKS, host names and a trailing slash with "Invalid proxy server",
/// so the app refuses them too.
pub fn proxy_url_ok(url: &str) -> bool {
    let rest = match url.split_once("://") {
        Some(("http" | "https", rest)) => rest,
        _ => return false,
    };
    let host_port = match rest.rsplit_once('@') {
        Some((auth, hp)) => {
            let (user, pass) = auth.split_once(':').unwrap_or((auth, "x"));
            let fine = |p: &str| {
                !p.is_empty() && p.chars().all(|c| c.is_alphanumeric() || c == '_')
                // spotDL's regex: \w only
            };
            if !fine(user) || !fine(pass) {
                return false;
            }
            hp
        }
        None => rest,
    };
    let (host, port) = match host_port.split_once(':') {
        Some((h, p)) => (h, Some(p)),
        None => (host_port, None),
    };
    let port_ok = port.is_none_or(|p| {
        !p.is_empty()
            && p.len() <= 5
            && p.chars().all(|c| c.is_ascii_digit())
            && p.parse::<u32>().is_ok_and(|n| (1..=65535).contains(&n))
    });
    let octets: Vec<&str> = host.split('.').collect();
    let ipv4_ok = octets.len() == 4
        && octets.iter().all(|o| {
            !o.is_empty()
                && o.len() <= 3
                && o.chars().all(|c| c.is_ascii_digit())
                && o.parse::<u16>().is_ok_and(|n| n <= 255)
        });
    port_ok && ipv4_ok
}

impl Settings {
    /// Reject values that would produce a broken or surprising command line.
    pub fn validate(&self) -> Result<(), String> {
        if !FORMATS.contains(&self.format.as_str()) {
            return Err(format!("Unknown format: {}", self.format));
        }
        if !BITRATES.contains(&self.bitrate.as_str()) {
            return Err(format!("Unknown bitrate: {}", self.bitrate));
        }
        if !OVERWRITE.contains(&self.overwrite.as_str()) {
            return Err(format!("Unknown overwrite mode: {}", self.overwrite));
        }
        if !(1..=32).contains(&self.threads) {
            return Err("Threads must be between 1 and 32.".into());
        }
        if self.output_dir.trim().is_empty() {
            return Err("Choose an output folder.".into());
        }
        if !template_ok(&self.output_template) {
            return Err("The file name template is not valid.".into());
        }
        if self.proxy_enabled && !proxy_url_ok(self.proxy_url.trim()) {
            return Err("The proxy address should look like http://127.0.0.1:8080".into());
        }
        if !spotdl_name_ok(&self.spotdl_path) {
            return Err(format!(
                "The spotDL path should end in {}.",
                crate::deps::exe("spotdl")
            ));
        }
        Ok(())
    }

    /// Replace each field that would fail `validate` with its default, so a
    /// hand-edited or older settings.json never reaches the command line.
    pub fn sanitized(self) -> Settings {
        let d = Settings::default();
        let mut s = self;
        if !FORMATS.contains(&s.format.as_str()) {
            s.format = d.format;
        }
        if !BITRATES.contains(&s.bitrate.as_str()) {
            s.bitrate = d.bitrate;
        }
        if !OVERWRITE.contains(&s.overwrite.as_str()) {
            s.overwrite = d.overwrite;
        }
        if !(1..=32).contains(&s.threads) {
            s.threads = d.threads;
        }
        if s.output_dir.trim().is_empty() {
            s.output_dir = d.output_dir;
        }
        if !template_ok(&s.output_template) {
            s.output_template = d.output_template;
        }
        if !proxy_url_ok(s.proxy_url.trim()) {
            s.proxy_url = d.proxy_url;
        }
        if !spotdl_name_ok(&s.spotdl_path) {
            s.spotdl_path = d.spotdl_path;
        }
        s
    }
}

fn template_ok(template: &str) -> bool {
    let t = template.trim();
    !t.is_empty() && !t.starts_with('-') && !t.contains("..")
}

/// The spotDL path must name a `spotdl*.exe` (`spotdl` on a Mac): the app runs it, and the live
/// check runs it with `--version` while the field is being typed in, so
/// anything else (`calc.exe`, an installer) must never get that far.
/// Empty means Spout's own copy and is fine.
pub fn spotdl_name_ok(path: &str) -> bool {
    path.trim().is_empty()
        || std::path::Path::new(path.trim())
            .file_name()
            .map(|n| n.to_string_lossy().to_ascii_lowercase())
            .is_some_and(|n| {
                if cfg!(windows) {
                    n.starts_with("spotdl") && n.ends_with(".exe")
                } else {
                    // No extension to tell a program by: only the venv's own name.
                    n == "spotdl"
                }
            })
}

/// `%APPDATA%\SpotDL_GUI` (`~/Library/Application Support/Spout` on a Mac),
/// or `SPOTDL_GUI_DATA_DIR` when set (used by tests and screenshots so they
/// never touch the real settings and history).
pub fn data_dir() -> PathBuf {
    if let Some(dir) = std::env::var_os("SPOTDL_GUI_DATA_DIR") {
        return PathBuf::from(dir);
    }
    // A Mac app started from Finder runs in `/`, so there is no `.` fallback.
    #[cfg(target_os = "macos")]
    if let Some(home) = std::env::var_os("HOME") {
        return PathBuf::from(home)
            .join("Library")
            .join("Application Support")
            .join("Spout");
    }
    match std::env::var_os("APPDATA") {
        Some(appdata) => PathBuf::from(appdata).join("SpotDL_GUI"),
        None => std::env::current_exe()
            .ok()
            .and_then(|p| p.parent().map(Path::to_path_buf))
            .unwrap_or_else(|| PathBuf::from("."))
            .join("SpotDL_GUI_data"),
    }
}

/// Read a JSON file. A missing file is the default. A damaged one (a power cut
/// mid-write, a bad hand edit) is renamed to `<name>.broken-<time>` so the next
/// save cannot overwrite it, and the second value says so.
pub fn read_json<T: serde::de::DeserializeOwned + Default>(path: &Path) -> (T, Option<String>) {
    let Ok(text) = std::fs::read_to_string(path) else {
        return (T::default(), None);
    };
    match serde_json::from_str(&text) {
        Ok(value) => (value, None),
        Err(_) => {
            let name = path
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S");
            let aside = path.with_file_name(format!("{name}.broken-{stamp}"));
            let notice = match std::fs::rename(path, &aside) {
                Ok(()) => format!(
                    "{name} was damaged, so Spout started it fresh. The old file is kept as {}.",
                    aside.display()
                ),
                Err(e) => format!("{name} was damaged and could not be set aside ({e})."),
            };
            (T::default(), Some(notice))
        }
    }
}

/// Write via a temp file, flushed to disk before the rename, so a crash or
/// power cut never leaves half a file behind.
pub fn write_json<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    use std::io::Write;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)
            .map_err(|e| format!("Could not create {}: {e}", dir.display()))?;
    }
    let text = serde_json::to_string_pretty(value).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("tmp");
    let write = || -> std::io::Result<()> {
        let mut f = std::fs::File::create(&tmp)?;
        f.write_all(text.as_bytes())?;
        f.sync_all()
    };
    write().map_err(|e| format!("Could not write {}: {e}", tmp.display()))?;
    std::fs::rename(&tmp, path).map_err(|e| format!("Could not save {}: {e}", path.display()))
}

/// Settings from disk, with any value that would not pass `validate` replaced
/// by its default.
pub fn load(dir: &Path) -> (Settings, Option<String>) {
    let (s, notice): (Settings, _) = read_json(&dir.join("settings.json"));
    (s.sanitized(), notice)
}

pub fn save(dir: &Path, settings: &Settings) -> Result<(), String> {
    write_json(&dir.join("settings.json"), settings)
}

/// `Music\Spout` in the user's profile, or `Spout songs` next to the app when
/// there is no profile.
fn default_output(profile: Option<PathBuf>) -> String {
    match profile {
        Some(home) => home.join("Music").join("Spout"),
        None => std::env::current_exe()
            .ok()
            .and_then(|p| p.parent().map(Path::to_path_buf))
            .unwrap_or_else(|| PathBuf::from("."))
            .join("Spout songs"),
    }
    .to_string_lossy()
    .into_owned()
}

#[cfg(test)]
mod tests {
    #[test]
    fn only_a_spotdl_program_is_accepted() {
        use super::spotdl_name_ok;
        assert!(spotdl_name_ok(""));
        if cfg!(windows) {
            assert!(spotdl_name_ok(r"C:\x\Scripts\spotdl.exe"));
            assert!(!spotdl_name_ok(r"C:\x\spotdl-setup.bat"));
        } else {
            assert!(spotdl_name_ok("/Users/x/venv/bin/spotdl"));
            assert!(!spotdl_name_ok("/Users/x/Downloads/spotdl-setup.command"));
        }
    }

    #[test]
    fn default_songs_folder_is_music_spout() {
        let (home, want) = if cfg!(windows) {
            (r"C:\Users\x", r"C:\Users\x\Music\Spout")
        } else {
            ("/Users/x", "/Users/x/Music/Spout")
        };
        assert_eq!(super::default_output(Some(home.into())), want);
        assert!(super::default_output(None).ends_with("Spout songs"));
    }

    use super::*;

    #[test]
    fn defaults_are_valid() {
        assert_eq!(Settings::default().validate(), Ok(()));
    }

    #[test]
    fn rejects_bad_values() {
        let base = Settings {
            proxy_enabled: true,
            proxy_url: "http://127.0.0.1:8080".into(),
            ..Settings::default()
        };
        let cases: Vec<Settings> = vec![
            Settings {
                format: "exe".into(),
                ..base.clone()
            },
            Settings {
                bitrate: "9000k".into(),
                ..base.clone()
            },
            Settings {
                threads: 0,
                ..base.clone()
            },
            Settings {
                threads: 33,
                ..base.clone()
            },
            Settings {
                overwrite: "nuke".into(),
                ..base.clone()
            },
            Settings {
                output_template: "--config".into(),
                ..base.clone()
            },
            Settings {
                output_template: "../../{title}".into(),
                ..base.clone()
            },
            Settings {
                proxy_url: "127.0.0.1:8080".into(),
                ..base.clone()
            },
            Settings {
                spotdl_path: r"C:\Windows\System32\calc.exe".into(),
                ..base.clone()
            },
        ];
        for bad in cases {
            assert!(bad.validate().is_err(), "{bad:?}");
        }
        // A bad proxy address does not matter while the proxy is off.
        let off = Settings {
            proxy_enabled: false,
            proxy_url: String::new(),
            ..base
        };
        assert_eq!(off.validate(), Ok(()));
    }

    /// spotDL 4.6 checks `--proxy` against
    /// `^(http|https)://(user(:pass)?@)?<IPv4>(:port)?$` and refuses the rest.
    #[test]
    fn proxy_rule_matches_spotdl() {
        for good in [
            "http://127.0.0.1:8080",
            "https://127.0.0.1:8080",
            "http://10.0.0.5",
            "http://user:pass@127.0.0.1:8080",
            "http://user@192.168.1.1:3128",
            "http://my_user:p4ss@127.0.0.1:8080",
        ] {
            assert!(proxy_url_ok(good), "{good}");
        }
        for bad in [
            "socks5://127.0.0.1:8080",
            "socks5h://127.0.0.1:8080",
            "http://localhost:8080",
            "http://127.0.0.1:8080/",
            "http://127.0.0.1:8080/path",
            "http://256.0.0.1:80",
            "http://127.0.0.1:",
            "http://127.0.0.1:99999",
            "127.0.0.1:8080",
            "http://1.2.3:80",
            "http://my-user:pass@127.0.0.1:8080",
            "http://user:pa.ss@127.0.0.1:8080",
        ] {
            assert!(!proxy_url_ok(bad), "{bad}");
        }
    }

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("spout-test-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("temp dir");
        dir
    }

    #[test]
    fn damaged_file_is_kept_aside_not_overwritten() {
        let dir = temp_dir("broken");
        let path = dir.join("history.json");
        std::fs::write(&path, "[{\"name\": \"half a fi").expect("write");
        let (value, notice): (Vec<String>, Option<String>) = read_json(&path);
        assert!(value.is_empty());
        assert!(notice.is_some_and(|n| n.contains("history.json")));
        assert!(!path.exists(), "the damaged file was moved out of the way");
        let kept: Vec<_> = std::fs::read_dir(&dir)
            .expect("list")
            .flatten()
            .filter(|e| {
                e.file_name()
                    .to_string_lossy()
                    .starts_with("history.json.broken-")
            })
            .collect();
        assert_eq!(kept.len(), 1);
        assert_eq!(
            std::fs::read_to_string(kept[0].path()).expect("read"),
            "[{\"name\": \"half a fi"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn missing_file_is_quietly_the_default() {
        let dir = temp_dir("missing");
        let (value, notice): (Vec<String>, Option<String>) = read_json(&dir.join("nope.json"));
        assert!(value.is_empty() && notice.is_none());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn bad_values_on_disk_fall_back_field_by_field() {
        let s = Settings {
            threads: 0,
            format: "exe".into(),
            output_template: "--config x".into(),
            proxy_url: "socks5://127.0.0.1:1".into(),
            bitrate: "192k".into(),
            ..Settings::default()
        }
        .sanitized();
        let d = Settings::default();
        assert_eq!(s.threads, d.threads);
        assert_eq!(s.format, d.format);
        assert_eq!(s.output_template, d.output_template);
        assert_eq!(s.proxy_url, d.proxy_url);
        assert_eq!(s.bitrate, "192k", "valid fields are kept");
        assert_eq!(s.validate(), Ok(()));
    }

    #[test]
    fn missing_fields_fall_back_to_defaults() {
        let s: Settings = serde_json::from_str(r#"{"threads": 4}"#).expect("parses");
        assert_eq!(s.threads, 4);
        assert_eq!(s.format, "mp3");
        assert!(
            !s.proxy_enabled,
            "the proxy is off unless the user turns it on"
        );
    }
}
