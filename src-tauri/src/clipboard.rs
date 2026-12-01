//! Clipboard watcher: while the toggle is on, Spotify links copied anywhere
//! are added to the queue.

use std::collections::HashSet;
use std::sync::Arc;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::links;
use crate::state::{lock, Shared};

#[derive(Clone, Serialize)]
struct ClipboardAdded {
    added: Vec<String>,
}

pub fn spawn(app: AppHandle, shared: Arc<Shared>) {
    std::thread::spawn(move || {
        let mut clipboard: Option<arboard::Clipboard> = None;
        // `None` means "not primed": whatever is on the clipboard at the moment
        // the toggle goes on was copied before the user asked us to watch.
        let mut last: Option<String> = None;
        let mut seen: HashSet<String> = HashSet::new();

        loop {
            std::thread::sleep(Duration::from_millis(700));
            if !lock(&shared.settings).clipboard_watch {
                last = None;
                continue;
            }
            if clipboard.is_none() {
                clipboard = arboard::Clipboard::new().ok();
            }
            let Some(cb) = clipboard.as_mut() else {
                continue;
            };
            // Non-text content (an image, files) is simply not a link.
            let text = cb.get_text().unwrap_or_default();
            match &last {
                None => {
                    last = Some(text);
                    continue;
                }
                Some(prev) if *prev == text => continue,
                Some(_) => last = Some(text.clone()),
            }

            let fresh: Vec<String> = links::links_in_text(&text)
                .into_iter()
                .filter(|l| seen.insert(l.clone()))
                .collect();
            if fresh.is_empty() {
                continue;
            }
            let result = shared.enqueue(&app, fresh);
            if !result.added.is_empty() {
                let _ = app.emit(
                    "clipboard-added",
                    ClipboardAdded {
                        added: result.added,
                    },
                );
            }
        }
    });
}
