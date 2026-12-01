//! The queue as the UI sees it: one job per submitted link, one row per song
//! spotDL reports for it. Pure data plus the rules for applying parsed lines,
//! so it can be tested without a process.

use serde::Serialize;

use crate::links;
use crate::parser::{LineEvent, Stage};

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum SongStatus {
    Processing,
    Downloaded,
    Skipped,
    Failed,
}

#[derive(Debug, Clone, Serialize)]
pub struct Song {
    pub name: String,
    pub status: SongStatus,
    /// spotDL's own words for what it is doing right now.
    pub stage: String,
    pub url: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum JobStatus {
    Waiting,
    Processing,
    Done,
    Failed,
    Cancelled,
}

#[derive(Debug, Clone, Serialize)]
pub struct Job {
    pub id: u64,
    pub link: String,
    pub kind: String,
    /// Album / playlist / artist name once spotDL has reported it.
    pub title: Option<String>,
    pub status: JobStatus,
    pub songs: Vec<Song>,
    pub total: Option<u32>,
    pub done: u32,
    /// Songs spotDL skipped because they already came down earlier in this
    /// same link (artist and playlist links often list a song twice).
    pub duplicates: u32,
    pub error: Option<String>,
    pub added_at: String,
    pub finished_at: Option<String>,
    /// Name from a `Downloaded "…":` line whose URL wrapped to the next line.
    #[serde(skip)]
    pending_url: Option<String>,
}

#[derive(Debug, Clone, Copy, Default, Serialize, PartialEq, Eq)]
pub struct Counts {
    pub downloaded: u32,
    pub skipped: u32,
    pub failed: u32,
}

impl Job {
    pub fn new(id: u64, link: String, added_at: String) -> Self {
        Self {
            id,
            kind: links::kind_of(&link).to_string(),
            link,
            title: None,
            status: JobStatus::Waiting,
            songs: Vec::new(),
            total: None,
            done: 0,
            duplicates: 0,
            error: None,
            added_at,
            finished_at: None,
            pending_url: None,
        }
    }

    pub fn is_finished(&self) -> bool {
        matches!(
            self.status,
            JobStatus::Done | JobStatus::Failed | JobStatus::Cancelled
        )
    }

    fn song_mut(&mut self, name: &str) -> &mut Song {
        if let Some(i) = self.songs.iter().position(|s| s.name == name) {
            return &mut self.songs[i];
        }
        self.songs.push(Song {
            name: name.to_string(),
            status: SongStatus::Processing,
            stage: "Queued".into(),
            url: None,
            error: None,
        });
        let last = self.songs.len() - 1;
        &mut self.songs[last]
    }

    /// Apply one parsed line. Returns true when something visible changed.
    pub fn apply(&mut self, event: &LineEvent) -> bool {
        match event {
            LineEvent::ProcessingQuery(_) => {
                self.status = JobStatus::Processing;
            }
            LineEvent::Found { count, name } => {
                self.total = Some(*count);
                self.title = Some(name.clone());
            }
            LineEvent::SongStage { name, stage } => {
                let song = self.song_mut(name);
                match stage {
                    Stage::Working(what) => {
                        song.status = SongStatus::Processing;
                        song.stage = what.clone();
                    }
                    // A skip prints "Skipped" and then nothing else, but a
                    // download prints "Done" before its "Downloaded" line.
                    Stage::Done => {
                        if song.status != SongStatus::Skipped {
                            song.status = SongStatus::Downloaded;
                        }
                        song.stage = "Done".into();
                    }
                    // A song listed twice in one link is downloaded once and
                    // then skipped; the row keeps its "Downloaded".
                    Stage::Skipped if song.status == SongStatus::Downloaded => {}
                    Stage::Skipped => {
                        song.status = SongStatus::Skipped;
                        song.stage = "Already on disk".into();
                    }
                    Stage::Error => {
                        song.status = SongStatus::Failed;
                        song.stage = "Failed".into();
                    }
                }
            }
            LineEvent::Progress { done, total } => {
                self.done = *done;
                self.total = Some(*total);
            }
            LineEvent::Downloaded { name, url } => {
                let song = self.song_mut(name);
                song.status = SongStatus::Downloaded;
                song.stage = "Done".into();
                match url {
                    Some(u) => {
                        song.url = Some(u.clone());
                        self.pending_url = None;
                    }
                    None => self.pending_url = Some(name.clone()),
                }
            }
            LineEvent::Url(url) => match self.pending_url.take() {
                Some(name) => self.song_mut(&name).url = Some(url.clone()),
                None => return false,
            },
            LineEvent::Skipped { name } => {
                let song = self.song_mut(name);
                if song.status == SongStatus::Downloaded {
                    self.duplicates += 1;
                } else {
                    song.status = SongStatus::Skipped;
                    song.stage = "Already on disk".into();
                }
            }
            // Only worth showing when nothing else explains the failure.
            LineEvent::PrintedError { message } => {
                if !self.songs.is_empty() || self.error.is_some() {
                    return false;
                }
                self.error = Some(explain(message));
            }
            LineEvent::Error { message } => {
                // spotDL prints "<song>: Error" and then the exception on its
                // own line, so the newest failed row without a reason owns it.
                let target = self
                    .songs
                    .iter_mut()
                    .rev()
                    .find(|s| s.status == SongStatus::Failed && s.error.is_none());
                match target {
                    Some(song) => song.error = Some(message.clone()),
                    None => self.error = Some(explain(message)),
                }
            }
            LineEvent::Other => return false,
        }
        true
    }

    pub fn counts(&self) -> Counts {
        let mut c = Counts::default();
        for s in &self.songs {
            match s.status {
                SongStatus::Downloaded => c.downloaded += 1,
                SongStatus::Skipped => c.skipped += 1,
                SongStatus::Failed => c.failed += 1,
                SongStatus::Processing => {}
            }
        }
        c
    }

    /// Close the job once the process has gone.
    pub fn finish(&mut self, exit_code: Option<i32>, cancelled: bool, now: String) {
        for s in &mut self.songs {
            if s.status == SongStatus::Processing {
                s.status = SongStatus::Failed;
                s.stage = if cancelled {
                    "Cancelled".into()
                } else {
                    "Failed".into()
                };
                if s.error.is_none() {
                    s.error = Some(if cancelled {
                        "Cancelled before it finished.".into()
                    } else {
                        "spotDL stopped before this song finished.".into()
                    });
                }
            }
        }
        let c = self.counts();
        let succeeded = c.downloaded + c.skipped;
        self.status = if cancelled {
            JobStatus::Cancelled
        } else if succeeded == 0 {
            if self.error.is_none() {
                self.error = Some(match exit_code {
                    Some(0) => "spotDL finished without reporting any song.".into(),
                    Some(code) => format!("spotDL exited with code {code}."),
                    None => "spotDL was stopped.".into(),
                });
            }
            JobStatus::Failed
        } else {
            JobStatus::Done
        };
        if self.total.is_none() && !self.songs.is_empty() {
            self.total = Some(self.songs.len() as u32);
        }
        self.done = self.done.max(succeeded + c.failed);
        self.finished_at = Some(now);
    }
}

/// A link-level error in plain words, with spotDL's own text kept after it.
/// Unknown errors pass through unchanged.
pub fn explain(message: &str) -> String {
    let lower = message.to_lowercase();
    let plain = if lower.contains("could not get session")
        || lower.contains("too many requests")
        || is_http_429(&lower)
    {
        "Spotify refused or did not answer, usually because it is limiting this connection \
         (too many requests). Wait a few minutes, or switch the proxy to another \
         server, then press Try again."
    } else if lower.contains("not available or not accessible") {
        "This playlist is private or was deleted. In Spotify, open it and choose \
         Make public, then press Try again."
    } else {
        return message.to_string();
    };
    format!("{plain} (spotDL: {message})")
}

/// A 429 that is an HTTP status: a number of its own (not part of an id or
/// track number) in a message that talks about HTTP, a status or an error.
fn is_http_429(lower: &str) -> bool {
    let standalone = lower.match_indices("429").any(|(i, _)| {
        let before = lower[..i].chars().next_back();
        let after = lower[i + 3..].chars().next();
        !before.is_some_and(char::is_alphanumeric) && !after.is_some_and(char::is_alphanumeric)
    });
    standalone
        && ["http", "status", "error"]
            .iter()
            .any(|w| lower.contains(w))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::parser::{clean_line, parse_line};

    fn run(lines: &[&str]) -> Job {
        let mut job = Job::new(
            1,
            "https://open.spotify.com/track/3tyPOhuVnt5zd5kGfxbCyL".into(),
            "t".into(),
        );
        for l in lines {
            job.apply(&parse_line(&clean_line(l)));
        }
        job
    }

    /// The exact output captured from a real spotDL 4.6.0 run at 80 columns.
    #[test]
    fn real_download_transcript() {
        let mut job = run(&[
            "Setting proxy server: http://127.0.0.1:8080                                   ",
            "Processing query: https://open.spotify.com/track/3tyPOhuVnt5zd5kGfxbCyL        ",
            "Rihanna - Where Have You Been: Searching for song                              ",
            "Rihanna - Where Have You Been: Getting audio meta                              ",
            "Rihanna - Where Have You Been: Downloading                                     ",
            "Rihanna - Where Have You Been: Embedding metadata                              ",
            "Rihanna - Where Have You Been: Done                                            ",
            "1/1 complete                                                                   ",
            "Downloaded \"Rihanna - Where Have You Been\":                                    ",
            "https://music.youtube.com/watch?v=DxC-PpNdwxo                                  ",
        ]);
        job.finish(Some(0), false, "now".into());
        assert_eq!(job.status, JobStatus::Done);
        assert_eq!(job.songs.len(), 1);
        assert_eq!(job.songs[0].status, SongStatus::Downloaded);
        assert_eq!(
            job.songs[0].url.as_deref(),
            Some("https://music.youtube.com/watch?v=DxC-PpNdwxo")
        );
        assert_eq!((job.done, job.total), (1, Some(1)));
        assert_eq!(
            job.counts(),
            Counts {
                downloaded: 1,
                skipped: 0,
                failed: 0
            }
        );
    }

    #[test]
    fn real_skip_transcript() {
        let mut job = run(&[
            "Processing query: https://open.spotify.com/track/3tyPOhuVnt5zd5kGfxbCyL",
            "Skipping Rihanna - Where Have You Been (file already exists) (duplicate)",
            "Rihanna - Where Have You Been: Skipped",
            "1/1 complete",
        ]);
        job.finish(Some(0), false, "now".into());
        assert_eq!(job.status, JobStatus::Done);
        assert_eq!(
            job.counts(),
            Counts {
                downloaded: 0,
                skipped: 1,
                failed: 0
            }
        );
    }

    #[test]
    fn failed_song_gets_the_error_line() {
        let mut job = run(&[
            "Found 2 songs in Some Album (Album)",
            "A - One: Downloading",
            "B - Two: Error",
            "LookupError: No results found for song: B - Two",
            "A - One: Done",
            "Downloaded \"A - One\": https://music.youtube.com/watch?v=aaa",
        ]);
        job.finish(Some(0), false, "now".into());
        assert_eq!(job.title.as_deref(), Some("Some Album"));
        assert_eq!(job.status, JobStatus::Done);
        assert_eq!(
            job.counts(),
            Counts {
                downloaded: 1,
                skipped: 0,
                failed: 1
            }
        );
        let failed = job
            .songs
            .iter()
            .find(|s| s.name == "B - Two")
            .expect("row exists");
        assert_eq!(
            failed.error.as_deref(),
            Some("LookupError: No results found for song: B - Two")
        );
    }

    #[test]
    fn nothing_reported_is_a_failed_job_with_the_reason() {
        let mut job = run(&[
            "Processing query: https://open.spotify.com/track/3tyPOhuVnt5zd5kGfxbCyL",
            "ConnectTimeout: timed out",
        ]);
        job.finish(Some(1), false, "now".into());
        assert_eq!(job.status, JobStatus::Failed);
        assert_eq!(job.error.as_deref(), Some("ConnectTimeout: timed out"));
    }

    #[test]
    fn cancel_marks_unfinished_songs() {
        let mut job = run(&["A - One: Downloading", "B - Two: Done"]);
        job.finish(None, true, "now".into());
        assert_eq!(job.status, JobStatus::Cancelled);
        assert_eq!(
            job.counts(),
            Counts {
                downloaded: 1,
                skipped: 0,
                failed: 1
            }
        );
    }

    /// From a real artist run (`artist_log.txt`): the same song appears twice
    /// in an artist link, so spotDL downloads it once and then skips the copy.
    #[test]
    fn duplicate_in_one_link_stays_downloaded() {
        let mut job = run(&[
            "Found 3 songs in Isabel LaRosa (Artist)",
            "Isabel LaRosa - Favorite: Done",
            "1/3 complete",
            "Downloaded \"Isabel LaRosa - Favorite\":",
            "https://music.youtube.com/watch?v=STsjU8qow-M",
            "Isabel LaRosa - Muse: Done",
            "2/3 complete",
            "Downloaded \"Isabel LaRosa - Muse\": https://music.youtube.com/watch?v=5TsIiv_8PJ0",
            "Skipping Isabel LaRosa - Favorite (file already exists) (duplicate)",
            "Isabel LaRosa - Favorite: Skipped",
            "3/3 complete",
        ]);
        let fav = job
            .songs
            .iter()
            .find(|s| s.name == "Isabel LaRosa - Favorite")
            .expect("row");
        assert_eq!(fav.status, SongStatus::Downloaded);
        assert_eq!(
            fav.url.as_deref(),
            Some("https://music.youtube.com/watch?v=STsjU8qow-M")
        );
        assert_eq!(job.duplicates, 1);
        assert_eq!(
            job.done, 3,
            "progress follows spotDL's own counter, not the rows"
        );
        job.finish(Some(0), false, "now".into());
        assert_eq!(
            job.counts(),
            Counts {
                downloaded: 2,
                skipped: 0,
                failed: 0
            }
        );
        assert_eq!((job.done, job.total), (3, Some(3)));
    }

    /// `--print-errors` repeats every failure after the run as
    /// `<spotify url> - Exc: msg`; that must not become a job-level error.
    #[test]
    fn printed_error_summary_does_not_flag_a_finished_job() {
        let mut job = run(&[
            "Found 2 songs in Some Album (Album)",
            "A - One: Done",
            "Downloaded \"A - One\": https://music.youtube.com/watch?v=aaa",
            "B - Two: Error",
            "LookupError: No results found for song: B - Two",
            "https://open.spotify.com/track/abc - LookupError: No results found for song: B - Two",
        ]);
        job.finish(Some(0), false, "now".into());
        assert_eq!(job.status, JobStatus::Done);
        assert_eq!(job.error, None);
    }

    /// Spotify's 429 and a private playlist reach the user as spotDL's own
    /// exception text; the job says what it means and what to do.
    #[test]
    fn link_errors_are_explained() {
        let mut job = run(&["BaseClientError: Could not get session"]);
        job.finish(Some(1), false, "now".into());
        let e = job.error.clone().unwrap_or_default();
        assert!(e.contains("too many requests"), "{e}");
        assert!(
            e.contains("Could not get session"),
            "the original stays: {e}"
        );

        let mut job = run(&[
            "SpotifyException: Playlist not available or not accessible, make sure it is public.",
        ]);
        job.finish(Some(1), false, "now".into());
        let e = job.error.clone().unwrap_or_default();
        assert!(e.starts_with("This playlist is private"), "{e}");

        let mut job = run(&["ValueError: something else"]);
        job.finish(Some(1), false, "now".into());
        assert_eq!(job.error.as_deref(), Some("ValueError: something else"));
    }

    /// Explanations read as one sentence (no runs of spaces), and a bare 429
    /// inside an id or a track number is not a rate limit.
    #[test]
    fn explanations_are_clean_and_429_needs_context() {
        for msg in [
            "BaseClientError: Could not get session",
            "Playlist not available or not accessible",
        ] {
            let e = explain(msg);
            assert!(!e.contains("  "), "double space in: {e}");
        }
        assert_eq!(explain("track 1429 failed"), "track 1429 failed");
        assert_eq!(explain("id 4290abc missing"), "id 4290abc missing");
        assert!(explain("HTTP Error 429: Too Many").starts_with("Spotify refused"));
        assert!(explain("returned status 429").starts_with("Spotify refused"));
        assert!(explain("status code: 429").starts_with("Spotify refused"));
    }
}
