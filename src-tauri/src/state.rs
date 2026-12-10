//! Shared application state and the download worker.
//!
//! One worker thread runs one spotDL process at a time; spotDL's own
//! `--threads` handles parallelism inside a job. Nothing here runs on the UI
//! thread.

use std::collections::{HashSet, VecDeque};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex, MutexGuard};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};
use tauri_plugin_notification::NotificationExt;

use crate::deps;
use crate::library::{self, DurationCache};
use crate::model::{Counts, Job, JobStatus, SongStatus};
use crate::parser::{clean_line, parse_line, LineEvent};
use crate::runner;
use crate::settings::{self, Settings};

const LOG_CAP: usize = 5000;
const HISTORY_CAP: usize = 20_000;

#[derive(Debug, Clone, Serialize)]
pub struct LogLine {
    pub seq: u64,
    pub job_id: Option<u64>,
    pub text: String,
    /// `info`, `error`, `ok` or `cmd`.
    pub level: &'static str,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HistoryEntry {
    pub name: String,
    pub youtube_url: Option<String>,
    pub spotify_link: String,
    pub date: String,
    pub format: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct JobFinished {
    pub job_id: u64,
    pub title: String,
    pub status: JobStatus,
    pub counts: Counts,
    /// Half-written files sent to the Recycle Bin after a cancel.
    pub removed: u32,
}

#[derive(Debug, Default, Serialize)]
pub struct AddResult {
    pub added: Vec<String>,
    pub duplicates: Vec<String>,
    pub invalid: Vec<String>,
}

struct Running {
    job_id: u64,
    pid: u32,
    /// Kills spotDL and its children if Spout dies without cleaning up.
    #[cfg(windows)]
    _job: Option<win32job::Job>,
}

pub struct Shared {
    pub data_dir: PathBuf,
    /// Problems found while loading (a damaged file set aside), shown once.
    pub notices: Mutex<Vec<String>>,
    pub settings: Mutex<Settings>,
    pub jobs: Mutex<Vec<Job>>,
    pub history: Mutex<Vec<HistoryEntry>>,
    pub log: Mutex<VecDeque<LogLine>>,
    pub durations: Mutex<DurationCache>,
    pub scan_generation: AtomicU64,
    pub updating: AtomicBool,
    /// The last spotDL update's output and result, so the Settings screen can
    /// show it again after the user has been on another screen.
    pub update_lines: Mutex<Vec<String>>,
    pub update_ok: Mutex<Option<bool>>,
    /// Installing or updating Spout's own tools right now, and the newest
    /// progress line per tool, for the Setup screen.
    pub deps_running: AtomicBool,
    pub deps_progress: Mutex<Vec<deps::Progress>>,
    /// Set when the window closes: no new job may start after that.
    shutting_down: AtomicBool,
    next_job: AtomicU64,
    log_seq: AtomicU64,
    running: Mutex<Option<Running>>,
    cancelled: Mutex<HashSet<u64>>,
    wake: Mutex<Option<mpsc::Sender<()>>>,
}

/// Lock that survives a panicked holder: the data is plain state, and a
/// poisoned queue must not take the whole app down with it.
pub fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

pub fn now_string() -> String {
    chrono::Local::now().format("%Y-%m-%dT%H:%M:%S").to_string()
}

impl Shared {
    pub fn load() -> Arc<Self> {
        Self::from_dir(settings::data_dir())
    }

    pub fn from_dir(data_dir: PathBuf) -> Arc<Self> {
        let (loaded_settings, n1) = settings::load(&data_dir);
        let (history, n2) = settings::read_json(&data_dir.join("history.json"));
        let (durations, n3) = settings::read_json(&data_dir.join("durations.json"));
        Arc::new(Self {
            settings: Mutex::new(loaded_settings),
            history: Mutex::new(history),
            durations: Mutex::new(durations),
            notices: Mutex::new([n1, n2, n3].into_iter().flatten().collect()),
            data_dir,
            jobs: Mutex::new(Vec::new()),
            log: Mutex::new(VecDeque::new()),
            scan_generation: AtomicU64::new(0),
            updating: AtomicBool::new(false),
            update_lines: Mutex::new(Vec::new()),
            update_ok: Mutex::new(None),
            deps_running: AtomicBool::new(false),
            deps_progress: Mutex::new(Vec::new()),
            shutting_down: AtomicBool::new(false),
            next_job: AtomicU64::new(1),
            log_seq: AtomicU64::new(1),
            running: Mutex::new(None),
            cancelled: Mutex::new(HashSet::new()),
            wake: Mutex::new(None),
        })
    }

    pub fn save_history(&self) {
        let history = lock(&self.history).clone();
        let _ = settings::write_json(&self.data_dir.join("history.json"), &history);
    }

    pub fn save_durations(&self) {
        let cache = lock(&self.durations).clone();
        let _ = settings::write_json(&self.data_dir.join("durations.json"), &cache);
    }

    pub fn push_log(
        &self,
        app: &AppHandle,
        job_id: Option<u64>,
        text: String,
        level: &'static str,
    ) {
        let line = LogLine {
            seq: self.log_seq.fetch_add(1, Ordering::Relaxed),
            job_id,
            // No proxy password on screen or in a copied log.
            text: crate::runner::mask_passwords(&text),
            level,
        };
        {
            let mut log = lock(&self.log);
            if log.len() >= LOG_CAP {
                log.pop_front();
            }
            log.push_back(line.clone());
        }
        let _ = app.emit("log-line", line);
    }

    /// Queue canonical links, skipping any that are already waiting or running.
    pub fn enqueue(&self, app: &AppHandle, links: Vec<String>) -> AddResult {
        let mut result = AddResult::default();
        {
            let mut jobs = lock(&self.jobs);
            for link in links {
                let active = jobs.iter().any(|j| j.link == link && !j.is_finished());
                if active {
                    result.duplicates.push(link);
                    continue;
                }
                let id = self.next_job.fetch_add(1, Ordering::Relaxed);
                jobs.push(Job::new(id, link.clone(), now_string()));
                result.added.push(link);
            }
        }
        if !result.added.is_empty() {
            let _ = app.emit("queue-changed", ());
            self.wake_worker();
        }
        result
    }

    pub fn wake_worker(&self) {
        if let Some(tx) = lock(&self.wake).as_ref() {
            let _ = tx.send(());
        }
    }

    /// Stop a job: a waiting one is simply marked, a running one has its whole
    /// process tree killed.
    pub fn cancel(&self, app: &AppHandle, job_id: u64) {
        lock(&self.cancelled).insert(job_id);
        let pid = lock(&self.running)
            .as_ref()
            .filter(|r| r.job_id == job_id)
            .map(|r| r.pid);
        match pid {
            Some(pid) => runner::kill_tree(pid),
            None => {
                let mut jobs = lock(&self.jobs);
                if let Some(job) = jobs
                    .iter_mut()
                    .find(|j| j.id == job_id && j.status == JobStatus::Waiting)
                {
                    job.finish(None, true, now_string());
                    lock(&self.cancelled).remove(&job_id);
                }
            }
        }
        let _ = app.emit("queue-changed", ());
    }

    /// Kill whatever is running. Called when the window closes so no orphaned
    /// spotDL keeps downloading in the background.
    pub fn kill_running(&self) {
        self.shutting_down.store(true, Ordering::SeqCst);
        if let Some(r) = lock(&self.running).as_ref() {
            runner::kill_tree(r.pid);
        }
    }

    /// A download is actually running (waiting links do not count: they are
    /// held while tools are installed).
    pub fn any_processing(&self) -> bool {
        lock(&self.jobs)
            .iter()
            .any(|j| j.status == JobStatus::Processing)
    }

    /// Stop new downloads from starting, for an update. Fails when one is
    /// already running. Done under the jobs lock, the same lock `next_waiting`
    /// takes to start a job, so a download and an update can never both win.
    pub fn hold_queue(&self) -> Result<(), String> {
        let jobs = lock(&self.jobs);
        if self.updating.swap(true, Ordering::SeqCst) {
            return Err("An update is already running.".into());
        }
        if jobs.iter().any(|j| j.status == JobStatus::Processing) {
            self.updating.store(false, Ordering::SeqCst);
            return Err("Wait for the downloads to finish, then try again.".into());
        }
        Ok(())
    }

    /// Install missing tools and, with `check`, update outdated ones. Holds
    /// the queue meanwhile. `held` means the caller already holds it.
    pub fn run_deps(&self, app: &AppHandle, check: bool, held: bool) -> Result<(), String> {
        if !held {
            self.hold_queue()?;
        }
        self.deps_running.store(true, Ordering::SeqCst);
        let _ = app.emit("deps-changed", ());
        let settings = lock(&self.settings).clone();
        let mut report = |p: deps::Progress| {
            {
                let mut all = lock(&self.deps_progress);
                all.retain(|x| x.item != p.item);
                all.push(p.clone());
            }
            let _ = app.emit("deps-progress", p);
        };
        let result = deps::ensure(&settings, &deps::root(), check, &mut report);
        lock(&self.deps_progress).clear();
        self.deps_running.store(false, Ordering::SeqCst);
        self.updating.store(false, Ordering::SeqCst);
        if let Err(e) = &result {
            for line in e.lines() {
                self.push_log(app, None, format!("Tools: {line}"), "error");
            }
        }
        let _ = app.emit("deps-changed", ());
        // Links added meanwhile waited; start them now.
        self.wake_worker();
        result
    }

    /// Install the tools at start if they are missing (holding any link that
    /// arrives first), then check for updates at most once a day while no
    /// download is running.
    pub fn start_tools_watch(self: &Arc<Self>, app: AppHandle) {
        let missing = !deps::ready(&lock(&self.settings));
        if missing {
            self.updating.store(true, Ordering::SeqCst);
        }
        let shared = Arc::clone(self);
        std::thread::spawn(move || {
            if missing {
                let _ = shared.run_deps(&app, true, true);
            } else if !deps::healthy(&lock(&shared.settings)) {
                // Installed but does not start (the folder was moved): rebuild.
                let _ = shared.run_deps(&app, false, false);
            } else if deps::deno_missing() {
                // Once per launch, then with the daily check: a network that
                // blocks Deno's server must not cost a try every round.
                let _ = shared.run_deps(&app, false, false);
            }
            loop {
                let s = lock(&shared.settings).clone();
                let due = s.auto_update && deps::check_due(&deps::load_state(&deps::root()));
                if due || !deps::ready(&s) || deps::switch_due(&s) {
                    // Skipped (an error) while a download runs; tried again
                    // on the next round.
                    let _ = shared.run_deps(&app, s.auto_update, false);
                }
                std::thread::sleep(std::time::Duration::from_secs(10 * 60));
            }
        });
    }

    /// Android: keep the progress notification (and the foreground service
    /// that keeps downloads going with the screen off) up to date.
    fn show_progress(&self) {
        #[cfg(target_os = "android")]
        crate::android::set_status(self, crate::android::status_line(self).as_deref());
    }

    pub fn start_worker(self: &Arc<Self>, app: AppHandle) {
        let (tx, rx) = mpsc::channel::<()>();
        *lock(&self.wake) = Some(tx);
        let shared = Arc::clone(self);
        std::thread::spawn(move || {
            while rx.recv().is_ok() {
                while let Some((id, link)) = shared.next_waiting() {
                    shared.run_job(&app, id, &link);
                }
                #[cfg(target_os = "android")]
                crate::android::set_status(&shared, None);
            }
        });
    }

    /// The next job to run, marked Processing at once. None while spotDL is
    /// being updated (its exe is being replaced) or the app is closing; the
    /// update wakes the worker again when it ends. The flags are read under
    /// the jobs lock, see `hold_queue`.
    fn next_waiting(&self) -> Option<(u64, String)> {
        let mut jobs = lock(&self.jobs);
        if self.updating.load(Ordering::SeqCst) || self.shutting_down.load(Ordering::SeqCst) {
            return None;
        }
        let job = jobs.iter_mut().find(|j| j.status == JobStatus::Waiting)?;
        job.status = JobStatus::Processing;
        Some((job.id, job.link.clone()))
    }

    fn with_job(&self, id: u64, f: impl FnOnce(&mut Job)) {
        if let Some(job) = lock(&self.jobs).iter_mut().find(|j| j.id == id) {
            f(job);
        }
    }

    /// Send the files a cut-short run left half written to the Recycle Bin.
    fn remove_unfinished(
        &self,
        app: &AppHandle,
        id: u64,
        out_dir: &std::path::Path,
        before: &HashSet<PathBuf>,
        done_names: &[String],
        cut_names: &[String],
    ) -> u32 {
        let mut removed = 0;
        for file in library::unfinished_files(out_dir, before, done_names, cut_names) {
            let shown = file
                .strip_prefix(out_dir)
                .unwrap_or(&file)
                .display()
                .to_string();
            match crate::platform::trash(&file) {
                Ok(()) => {
                    removed += 1;
                    self.push_log(
                        app,
                        Some(id),
                        format!("Moved unfinished {shown} to the {}", crate::platform::TRASH),
                        "info",
                    );
                }
                Err(e) => self.push_log(
                    app,
                    Some(id),
                    format!("Could not remove unfinished {shown}: {e}"),
                    "error",
                ),
            }
        }
        removed
    }

    fn run_job(&self, app: &AppHandle, id: u64, link: &str) {
        // Empty tool paths become Spout's own copies in deps\.
        let settings = deps::resolve(&lock(&self.settings));
        self.with_job(id, |j| j.status = JobStatus::Processing);
        let _ = app.emit("queue-changed", ());
        self.show_progress();
        self.push_log(app, Some(id), runner::shown_command(&settings, link), "cmd");

        // What was in the output folder before, so a cancel can tell the files
        // this run left half written from songs that were already there.
        let out_dir = PathBuf::from(settings.output_dir.trim());
        let before = library::audio_files(&out_dir);

        let mut on_spawn = |child: &std::process::Child| {
            let pid = child.id();
            *lock(&self.running) = Some(Running {
                job_id: id,
                pid,
                #[cfg(windows)]
                _job: runner::kill_on_close(child),
            });
            // Cancel pressed in the instant between dequeue and spawn.
            if lock(&self.cancelled).contains(&id) {
                runner::kill_tree(pid);
            }
        };
        let mut on_line = |raw: &str| {
            let line = clean_line(raw);
            if line.is_empty() {
                return;
            }
            let event = parse_line(&line);
            let level = match &event {
                LineEvent::Error { .. } | LineEvent::PrintedError { .. } => "error",
                LineEvent::Downloaded { .. } => "ok",
                LineEvent::SongStage {
                    stage: crate::parser::Stage::Error,
                    ..
                } => "error",
                _ => "info",
            };
            self.push_log(app, Some(id), line, level);
            let mut changed = false;
            self.with_job(id, |j| changed = j.apply(&event));
            if changed {
                let _ = app.emit("queue-changed", ());
                self.show_progress();
            }
        };

        let outcome = runner::run_spotdl(&settings, link, &mut on_spawn, &mut on_line);
        *lock(&self.running) = None;
        let cancelled = lock(&self.cancelled).remove(&id);

        let exit = match outcome {
            Ok(code) => code,
            Err(message) => {
                self.push_log(app, Some(id), message.clone(), "error");
                self.with_job(id, |j| j.error = Some(message));
                None
            }
        };

        let mut finished: Option<JobFinished> = None;
        let mut new_history: Vec<HistoryEntry> = Vec::new();
        let mut done_names: Vec<String> = Vec::new();
        let mut cut_names: Vec<String> = Vec::new();
        self.with_job(id, |job| {
            cut_names = job
                .songs
                .iter()
                .filter(|s| s.status == SongStatus::Processing)
                .map(|s| s.name.clone())
                .collect();
            job.finish(exit, cancelled, now_string());
            done_names = job
                .songs
                .iter()
                .filter(|s| matches!(s.status, SongStatus::Downloaded | SongStatus::Skipped))
                .map(|s| s.name.clone())
                .collect();
            for song in job
                .songs
                .iter()
                .filter(|s| s.status == SongStatus::Downloaded)
            {
                new_history.push(HistoryEntry {
                    name: song.name.clone(),
                    youtube_url: song.url.clone(),
                    spotify_link: job.link.clone(),
                    date: now_string(),
                    format: settings.format.clone(),
                });
            }
            finished = Some(JobFinished {
                job_id: id,
                title: job
                    .title
                    .clone()
                    .or_else(|| job.songs.first().map(|s| s.name.clone()))
                    .unwrap_or_else(|| job.link.clone()),
                status: job.status,
                counts: job.counts(),
                removed: 0,
            });
        });

        // spotDL's ffmpeg writes straight to the final name, so a killed run
        // leaves a truncated song that the next "skip" run would keep.
        if !cut_names.is_empty() {
            let removed =
                self.remove_unfinished(app, id, &out_dir, &before, &done_names, &cut_names);
            if let Some(f) = finished.as_mut() {
                f.removed = removed;
            }
        }

        if !new_history.is_empty() {
            {
                let mut history = lock(&self.history);
                history.extend(new_history);
                let overflow = history.len().saturating_sub(HISTORY_CAP);
                history.drain(..overflow);
            }
            self.save_history();
            let _ = app.emit("history-changed", ());
        }

        let _ = app.emit("queue-changed", ());
        if let Some(done) = finished {
            let c = done.counts;
            let mut summary = format!(
                "{} downloaded, {} skipped, {} failed",
                c.downloaded, c.skipped, c.failed
            );
            if done.removed > 0 {
                summary.push_str(&format!(
                    ". {} unfinished file{} moved to the {}",
                    done.removed,
                    if done.removed == 1 { "" } else { "s" },
                    crate::platform::TRASH
                ));
            }
            self.push_log(
                app,
                Some(id),
                format!("Finished: {summary}"),
                if c.failed > 0 { "error" } else { "ok" },
            );
            if settings.notifications && done.status != JobStatus::Cancelled {
                // A toast that fails to show is a missing nicety; the in-app
                // one below always appears.
                let _ = app
                    .notification()
                    .builder()
                    .title(&done.title)
                    .body(&summary)
                    .show();
            }
            let _ = app.emit("job-finished", done);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn no_job_starts_while_updating_or_closing() {
        let dir = std::env::temp_dir().join(format!("spout-test-state-{}", std::process::id()));
        let shared = Shared::from_dir(dir.clone());
        lock(&shared.jobs).push(Job::new(
            7,
            "https://open.spotify.com/track/3tyPOhuVnt5zd5kGfxbCyL".into(),
            "t".into(),
        ));
        shared.updating.store(true, Ordering::SeqCst);
        assert_eq!(shared.next_waiting(), None, "spotdl.exe is being replaced");
        shared.updating.store(false, Ordering::SeqCst);
        shared.shutting_down.store(true, Ordering::SeqCst);
        assert_eq!(shared.next_waiting(), None, "the window is closing");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Review round 3 (T4): taking a job and holding the queue for an update
    /// are one step each, so they cannot both happen.
    #[test]
    fn a_started_job_and_an_update_exclude_each_other() {
        let dir = std::env::temp_dir().join(format!("spout-test-hold-{}", std::process::id()));
        let shared = Shared::from_dir(dir.clone());
        for id in [1, 2] {
            lock(&shared.jobs).push(Job::new(
                id,
                "https://open.spotify.com/track/3tyPOhuVnt5zd5kGfxbCyL".into(),
                "t".into(),
            ));
        }
        assert_eq!(shared.next_waiting().map(|j| j.0), Some(1));
        assert!(
            shared.any_processing(),
            "taken means Processing, before spotDL starts"
        );
        assert!(shared.hold_queue().is_err(), "no update while job 1 runs");
        assert!(
            !shared.updating.load(Ordering::SeqCst),
            "a refused hold lets go"
        );

        lock(&shared.jobs).retain(|j| j.id != 1);
        shared.hold_queue().expect("free now");
        assert!(shared.hold_queue().is_err(), "only one update at a time");
        assert_eq!(shared.next_waiting(), None, "job 2 waits for the update");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
