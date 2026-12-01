//! Spotify link parsing and validation.
//!
//! Everything that reaches the spotDL command line passes through here first,
//! so the output is always a canonical `https://open.spotify.com/<kind>/<id>`
//! and never free text.

use serde::Serialize;

const KINDS: [&str; 4] = ["track", "album", "playlist", "artist"];

#[derive(Debug, Default, Serialize, PartialEq, Eq)]
pub struct ParsedLinks {
    /// Canonical links, in the order given, without duplicates.
    pub valid: Vec<String>,
    /// Tokens that are not Spotify links.
    pub invalid: Vec<String>,
}

/// Canonical form of one token, or `None` if it is not a Spotify link.
pub fn normalize(token: &str) -> Option<String> {
    let t = token
        .trim()
        .trim_matches(|c| matches!(c, '"' | '\'' | '<' | '>' | ',' | ';'));

    // spotify:track:<id>
    if let Some(rest) = t.strip_prefix("spotify:") {
        let mut parts = rest.split(':');
        let kind = parts.next()?;
        let id = parts.next()?;
        if parts.next().is_some() {
            return None;
        }
        return canonical(kind, id);
    }

    let rest = t
        .strip_prefix("https://")
        .or_else(|| t.strip_prefix("http://"))
        .unwrap_or(t);
    let rest = rest.strip_prefix("open.spotify.com/")?;
    // Drop `?si=…` and any fragment.
    let path = rest.split(['?', '#']).next().unwrap_or("");
    let mut segs: Vec<&str> = path.split('/').filter(|s| !s.is_empty()).collect();
    // Localised links carry an `intl-xx` prefix.
    if segs.first().is_some_and(|s| s.starts_with("intl-")) {
        segs.remove(0);
    }
    if segs.len() != 2 {
        return None;
    }
    canonical(segs[0], segs[1])
}

fn canonical(kind: &str, id: &str) -> Option<String> {
    let id_ok = (16..=32).contains(&id.len()) && id.chars().all(|c| c.is_ascii_alphanumeric());
    if KINDS.contains(&kind) && id_ok {
        Some(format!("https://open.spotify.com/{kind}/{id}"))
    } else {
        None
    }
}

/// `track`, `album`, `playlist` or `artist` for a canonical link.
pub fn kind_of(link: &str) -> &'static str {
    KINDS
        .iter()
        .copied()
        .find(|k| link.contains(&format!("/{k}/")))
        .unwrap_or("track")
}

/// Split pasted text on whitespace and sort the pieces into valid and invalid.
pub fn parse_links(input: &str) -> ParsedLinks {
    let mut out = ParsedLinks::default();
    for token in input.split(|c: char| c.is_whitespace() || c == ',') {
        let token = token.trim();
        if token.is_empty() {
            continue;
        }
        match normalize(token) {
            Some(link) => {
                if !out.valid.contains(&link) {
                    out.valid.push(link);
                }
            }
            None => {
                if !out.invalid.iter().any(|t| t == token) {
                    out.invalid.push(token.to_string());
                }
            }
        }
    }
    out
}

/// The links to queue from clipboard text: only when the text is nothing but
/// Spotify links. Prose or a log that mentions one (including Spout's own
/// "Copy log") is someone copying text, not a link.
pub fn links_in_text(text: &str) -> Vec<String> {
    // A clipboard holding a whole document is not someone copying a link.
    if text.len() > 8192 {
        return Vec::new();
    }
    let parsed = parse_links(text);
    if parsed.invalid.is_empty() {
        parsed.valid
    } else {
        Vec::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "3tyPOhuVnt5zd5kGfxbCyL";

    #[test]
    fn strips_si_parameter() {
        let got = normalize(&format!(
            "https://open.spotify.com/track/{ID}?si=abc123&nd=1"
        ));
        assert_eq!(got, Some(format!("https://open.spotify.com/track/{ID}")));
    }

    #[test]
    fn accepts_all_four_kinds() {
        for kind in ["track", "album", "playlist", "artist"] {
            let link = format!("https://open.spotify.com/{kind}/{ID}");
            assert_eq!(normalize(&link), Some(link.clone()));
            assert_eq!(kind_of(&link), kind);
        }
    }

    #[test]
    fn accepts_intl_prefix_missing_scheme_and_uri() {
        let want = Some(format!("https://open.spotify.com/album/{ID}"));
        assert_eq!(
            normalize(&format!("https://open.spotify.com/intl-de/album/{ID}")),
            want
        );
        assert_eq!(normalize(&format!("open.spotify.com/album/{ID}")), want);
        assert_eq!(normalize(&format!("spotify:album:{ID}")), want);
    }

    #[test]
    fn rejects_other_hosts_kinds_and_bad_ids() {
        assert_eq!(
            normalize("https://music.youtube.com/watch?v=DxC-PpNdwxo"),
            None
        );
        assert_eq!(
            normalize(&format!("https://evil.example/open.spotify.com/track/{ID}")),
            None
        );
        assert_eq!(
            normalize(&format!("https://open.spotify.com/show/{ID}")),
            None
        );
        assert_eq!(normalize("https://open.spotify.com/track/short"), None);
        assert_eq!(
            normalize("https://open.spotify.com/track/--output=x;rm"),
            None
        );
        assert_eq!(
            normalize(&format!("https://open.spotify.com/track/{ID}/extra")),
            None
        );
    }

    #[test]
    fn parses_many_separated_by_newlines_and_spaces() {
        let text = format!(
            "https://open.spotify.com/track/{ID}?si=1\nhttps://open.spotify.com/album/{ID}  \
             https://open.spotify.com/track/{ID}\r\nnot-a-link"
        );
        let parsed = parse_links(&text);
        assert_eq!(parsed.valid.len(), 2, "duplicates collapse");
        assert_eq!(parsed.invalid, vec!["not-a-link".to_string()]);
    }

    #[test]
    fn clipboard_text_ignores_huge_blobs() {
        assert!(links_in_text(&"x".repeat(10_000)).is_empty());
    }

    /// Copying the app's own log (or any sentence that mentions a link) must
    /// not queue the links inside it again.
    #[test]
    fn clipboard_text_counts_only_when_it_is_just_links() {
        let a = format!("https://open.spotify.com/track/{ID}?si=x");
        assert_eq!(
            links_in_text(&a),
            vec![format!("https://open.spotify.com/track/{ID}")]
        );
        assert_eq!(
            links_in_text(&format!(
                "{a}
  {a} "
            ))
            .len(),
            1
        );
        let log = format!(
            "> spotdl download https://open.spotify.com/album/{ID} --format mp3
Processing query: https://open.spotify.com/album/{ID}"
        );
        assert!(links_in_text(&log).is_empty());
        assert!(links_in_text(&format!("listen to this {a}")).is_empty());
    }
}
