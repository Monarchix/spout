//! Spout: a desktop front-end for spotDL.

#[cfg_attr(not(target_os = "android"), allow(dead_code))]
pub mod android;
#[cfg(not(target_os = "android"))]
pub mod clipboard;
pub mod commands;
pub mod deps;
pub mod library;
pub mod links;
pub mod model;
pub mod music;
pub mod parser;
pub mod platform;
pub mod runner;
pub mod selftest;
pub mod settings;
pub mod state;
pub mod tools;

use std::sync::Arc;

use tauri::Manager;

use state::Shared;

/// Open the window and run until it is closed.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let shared = Shared::load();

    let built = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .manage(Arc::clone(&shared))
        .setup(|app| {
            let shared = Arc::clone(app.state::<Arc<Shared>>().inner());
            shared.start_worker(app.handle().clone());
            #[cfg(not(target_os = "android"))]
            clipboard::spawn(app.handle().clone(), Arc::clone(&shared));
            #[cfg(target_os = "android")]
            android::spawn_inbox(app.handle().clone(), Arc::clone(&shared));
            // Before `--add`: a link given at launch waits for missing tools.
            shared.start_tools_watch(app.handle().clone());
            commands::allow_playback(app.handle(), &state::lock(&shared.settings).output_dir);

            // Test hook for the macOS CI (scripts/mac-e2e.sh): SPOUT_E2E names
            // a script that drives the window. Only in a `--features e2e`
            // build; the shipped app has no such hook.
            #[cfg(feature = "e2e")]
            if let Some(script) =
                std::env::var_os("SPOUT_E2E").and_then(|p| std::fs::read_to_string(p).ok())
            {
                if let Some(window) = app.get_webview_window("main") {
                    // In front, for the screenshots.
                    let _ = window.set_focus();
                    std::thread::spawn(move || {
                        std::thread::sleep(std::time::Duration::from_secs(3));
                        let _ = window.eval(&script);
                    });
                }
            }

            // `--add=<links>` queues links at launch.
            let handle = app.handle().clone();
            for arg in std::env::args() {
                if let Some(text) = arg.strip_prefix("--add=") {
                    shared.enqueue(&handle, links::parse_links(text).valid);
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_settings,
            commands::default_settings,
            commands::save_settings,
            commands::data_folder,
            commands::check_tools,
            commands::test_proxy,
            commands::parse_links,
            commands::add_links,
            commands::get_queue,
            commands::cancel_job,
            commands::retry_job,
            commands::remove_job,
            commands::clear_finished,
            commands::get_log,
            commands::clear_log,
            commands::get_history,
            commands::clear_history,
            commands::scan_library,
            commands::music_library,
            commands::cover,
            commands::edit_tags,
            commands::playlists,
            commands::save_playlist,
            commands::rename_playlist,
            commands::delete_playlist,
            commands::play_file,
            commands::reveal_file,
            commands::trash_file,
            commands::open_output_folder,
            commands::open_link,
            commands::update_spotdl,
            commands::update_status,
            commands::take_notices,
            commands::deps_status,
            commands::deps_check_now,
            commands::deps_rollback,
            commands::read_clipboard,
            commands::initial_screen,
            commands::e2e_log,
        ])
        .build(tauri::generate_context!());

    match built {
        Ok(app) => app.run(move |_app, event| {
            // Closing the window must not leave spotDL downloading unseen.
            if matches!(event, tauri::RunEvent::Exit) {
                shared.kill_running();
            }
        }),
        Err(e) => {
            eprintln!("Spout failed to start: {e}");
            std::process::exit(1);
        }
    }
}
