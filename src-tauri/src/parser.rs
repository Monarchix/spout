//! Turns spotDL's console output into events.
//!
//! spotDL is run with `--simple-tui`, which prints one plain line per change
//! instead of redrawing a Rich progress table. The lines may still carry ANSI
//! colour codes and box-drawing characters, so those are stripped first.

/// Where a song is in spotDL's pipeline.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Stage {
    Working(String),
    Done,
    Skipped,
    Error,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LineEvent {
    /// `Processing query: <url>`
    ProcessingQuery(String),
    /// `Found 12 songs in Loud (Album)`
    Found {
        count: u32,
        name: String,
    },
    /// `Artist - Title: Downloading`
    SongStage {
        name: String,
        stage: Stage,
    },
    /// `3/12 complete`
    Progress {
        done: u32,
        total: u32,
    },
    /// `Downloaded "Artist - Title": https://music.youtube.com/watch?v=…`
    /// The URL is missing when the console wrapped it onto the next line.
    Downloaded {
        name: String,
        url: Option<String>,
    },
    /// `Skipping Artist - Title (file already exists) (duplicate)`
    Skipped {
        name: String,
    },
    /// A line that is only a URL: the wrapped half of a `Downloaded` line.
    Url(String),
    /// An exception line or a traceback header.
    Error {
        message: String,
    },
    /// The `--print-errors` summary after the run: `<spotify url> - Exc: msg`.
    /// Each one repeats a failure a song row already shows.
    PrintedError {
        message: String,
    },
    Other,
}

const WORKING: [&str; 7] = [
    "Searching for song",
    "Getting audio meta",
    "Processing",
    "Downloading",
    "Converting",
    "Embedding metadata",
    "Downloading lyrics",
];

/// Remove ANSI escape sequences and Rich box-drawing, then trim.
pub fn clean_line(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut chars = raw.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' {
            match chars.peek() {
                // CSI: ESC [ params final-byte
                Some('[') => {
                    chars.next();
                    for n in chars.by_ref() {
                        if ('@'..='~').contains(&n) {
                            break;
                        }
                    }
                }
                // OSC: ESC ] … BEL or ESC \
                Some(']') => {
                    chars.next();
                    while let Some(n) = chars.next() {
                        if n == '\u{7}' {
                            break;
                        }
                        if n == '\u{1b}' {
                            chars.next();
                            break;
                        }
                    }
                }
                _ => {
                    chars.next();
                }
            }
            continue;
        }
        // Box drawing and block elements, plus stray control characters.
        if ('\u{2500}'..='\u{259f}').contains(&c) || (c.is_control() && c != '\t') {
            continue;
        }
        out.push(c);
    }
    mask_credentials(out.trim())
}

/// Hide `user:pass@` in any `scheme://user:pass@host` (spotDL prints the
/// proxy address it uses), so the log and Copy log never show a password.
pub fn mask_credentials(line: &str) -> String {
    let mut out = String::with_capacity(line.len());
    let mut rest = line;
    while let Some(i) = rest.find("://") {
        let (head, tail) = rest.split_at(i + 3);
        out.push_str(head);
        let end = tail
            .find(|c: char| c == '/' || c.is_whitespace())
            .unwrap_or(tail.len());
        match tail[..end].rfind('@') {
            Some(at) => {
                out.push_str("***");
                rest = &tail[at..];
            }
            None => rest = tail,
        }
    }
    out.push_str(rest);
    out
}

fn is_url(s: &str) -> bool {
    (s.starts_with("https://") || s.starts_with("http://")) && !s.contains(char::is_whitespace)
}

fn looks_like_error(line: &str) -> bool {
    if line.starts_with("Traceback (most recent call last)") {
        return true;
    }
    // `SomeError: message`, optionally module-qualified, or the
    // `--print-errors` form `<spotify url> - SomeError: message`.
    let Some((head, _)) = line.split_once(": ") else {
        return false;
    };
    let class = head.rsplit(" - ").next().unwrap_or(head);
    let class = class.rsplit('.').next().unwrap_or(class);
    !class.is_empty()
        && class.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
        && ["Error", "Exception", "Timeout", "Interrupt"]
            .iter()
            .any(|s| class.ends_with(s))
}

/// Classify one already-cleaned line.
pub fn parse_line(line: &str) -> LineEvent {
    if line.is_empty() {
        return LineEvent::Other;
    }
    if let Some(q) = line.strip_prefix("Processing query: ") {
        return LineEvent::ProcessingQuery(q.trim().to_string());
    }
    if is_url(line) {
        return LineEvent::Url(line.to_string());
    }
    if let Some(rest) = line.strip_prefix("Downloaded \"") {
        if let Some(end) = rest.rfind("\":") {
            let name = rest[..end].to_string();
            let tail = rest[end + 2..].trim();
            let url = is_url(tail).then(|| tail.to_string());
            return LineEvent::Downloaded { name, url };
        }
    }
    if let Some(rest) = line.strip_prefix("Skipping ") {
        let name = rest.split(" (file already exists)").next().unwrap_or(rest);
        let name = name.trim_end_matches(" (duplicate)").trim();
        if !name.is_empty() {
            return LineEvent::Skipped {
                name: name.to_string(),
            };
        }
    }
    if let Some(rest) = line.strip_prefix("Found ") {
        if let Some((count, tail)) = rest.split_once(" songs in ") {
            if let Ok(count) = count.trim().parse::<u32>() {
                // Drop the trailing "(Album)" / "(Playlist)" / "(Artist)".
                let name = match tail.rfind(" (") {
                    Some(i) if tail.ends_with(')') => &tail[..i],
                    _ => tail,
                };
                return LineEvent::Found {
                    count,
                    name: name.trim().to_string(),
                };
            }
        }
    }
    if let Some(head) = line.strip_suffix(" complete") {
        if let Some((done, total)) = head.split_once('/') {
            if let (Ok(done), Ok(total)) = (done.trim().parse(), total.trim().parse()) {
                return LineEvent::Progress { done, total };
            }
        }
    }
    if looks_like_error(line) {
        if line.starts_with("https://") {
            return LineEvent::PrintedError {
                message: line.to_string(),
            };
        }
        return LineEvent::Error {
            message: line.to_string(),
        };
    }
    // `<song>: <stage>` — split on the last ": " because titles contain colons.
    if let Some((name, status)) = line.rsplit_once(": ") {
        let stage = match status {
            "Done" => Some(Stage::Done),
            "Skipped" => Some(Stage::Skipped),
            "Error" => Some(Stage::Error),
            s if WORKING.contains(&s) => Some(Stage::Working(s.to_string())),
            _ => None,
        };
        if let Some(stage) = stage {
            return LineEvent::SongStage {
                name: name.trim().to_string(),
                stage,
            };
        }
    }
    LineEvent::Other
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_ansi_and_padding() {
        let raw = "\u{1b}[32mDownloaded\u{1b}[0m \"A - B\":   \u{1b}]8;;x\u{7}   ";
        assert_eq!(clean_line(raw), "Downloaded \"A - B\":");
        assert_eq!(clean_line("│ Rihanna ━━━━ 50% │"), "Rihanna  50%");
        assert_eq!(
            clean_line("Setting proxy server: http://me:s3cret@127.0.0.1:8080"),
            "Setting proxy server: http://***@127.0.0.1:8080"
        );
        assert_eq!(
            clean_line("https://open.spotify.com/track/x - LookupError: y"),
            "https://open.spotify.com/track/x - LookupError: y",
            "links without credentials are unchanged"
        );
        assert_eq!(mask_credentials("a@b http://h/x@y"), "a@b http://h/x@y");
    }

    #[test]
    fn parses_processing_query() {
        assert_eq!(
            parse_line("Processing query: https://open.spotify.com/track/3tyPOhuVnt5zd5kGfxbCyL"),
            LineEvent::ProcessingQuery(
                "https://open.spotify.com/track/3tyPOhuVnt5zd5kGfxbCyL".into()
            )
        );
    }

    #[test]
    fn parses_downloaded_with_and_without_url() {
        assert_eq!(
            parse_line(
                "Downloaded \"Rihanna - Where Have You Been\": https://music.youtube.com/watch?v=DxC-PpNdwxo"
            ),
            LineEvent::Downloaded {
                name: "Rihanna - Where Have You Been".into(),
                url: Some("https://music.youtube.com/watch?v=DxC-PpNdwxo".into()),
            }
        );
        // What spotDL really prints at 80 columns: the URL wraps.
        assert_eq!(
            parse_line("Downloaded \"Rihanna - Where Have You Been\":"),
            LineEvent::Downloaded {
                name: "Rihanna - Where Have You Been".into(),
                url: None
            }
        );
        assert_eq!(
            parse_line("https://music.youtube.com/watch?v=DxC-PpNdwxo"),
            LineEvent::Url("https://music.youtube.com/watch?v=DxC-PpNdwxo".into())
        );
    }

    #[test]
    fn parses_skip() {
        assert_eq!(
            parse_line("Skipping Rihanna - Where Have You Been (file already exists) (duplicate)"),
            LineEvent::Skipped {
                name: "Rihanna - Where Have You Been".into()
            }
        );
    }

    #[test]
    fn parses_song_stages_even_with_colons_in_the_title() {
        assert_eq!(
            parse_line("Artist - Part 1: The Start: Downloading"),
            LineEvent::SongStage {
                name: "Artist - Part 1: The Start".into(),
                stage: Stage::Working("Downloading".into()),
            }
        );
        assert_eq!(
            parse_line("Rihanna - Where Have You Been: Done"),
            LineEvent::SongStage {
                name: "Rihanna - Where Have You Been".into(),
                stage: Stage::Done
            }
        );
        assert_eq!(
            parse_line("گوگوش - من آمده ام: Error"),
            LineEvent::SongStage {
                name: "گوگوش - من آمده ام".into(),
                stage: Stage::Error
            }
        );
    }

    #[test]
    fn parses_progress_and_found() {
        assert_eq!(
            parse_line("3/12 complete"),
            LineEvent::Progress { done: 3, total: 12 }
        );
        assert_eq!(
            parse_line("Found 12 songs in Talk That Talk (Deluxe) (Album)"),
            LineEvent::Found {
                count: 12,
                name: "Talk That Talk (Deluxe)".into()
            }
        );
    }

    #[test]
    fn recognises_error_lines() {
        for line in [
            "LookupError: No results found for song: X - Y",
            "AudioProviderError: YT-DLP download error - https://music.youtube.com/watch?v=x",
            "httpx.ConnectTimeout: timed out",
            "Traceback (most recent call last):",
        ] {
            assert!(
                matches!(parse_line(line), LineEvent::Error { .. }),
                "{line}"
            );
        }
        assert_eq!(
            parse_line("https://open.spotify.com/track/abc - LookupError: No results found"),
            LineEvent::PrintedError {
                message: "https://open.spotify.com/track/abc - LookupError: No results found"
                    .into()
            }
        );
        assert_eq!(
            parse_line("Setting proxy server: http://127.0.0.1:8080"),
            LineEvent::Other
        );
    }
}
