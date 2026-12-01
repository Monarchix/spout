//! Spout: a desktop front-end for spotDL.

pub mod clipboard;
pub mod commands;
pub mod deps;
pub mod library;
pub mod links;
pub mod model;
pub mod parser;
pub mod runner;
pub mod selftest;
pub mod settings;
pub mod state;
pub mod tools;

use std::sync::Arc;

use tauri::Manager;

use state::Shared;

/// Open the window and run until it is closed.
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
            clipboard::spawn(app.handle().clone(), Arc::clone(&shared));
            // Before `--add`: a link given at launch waits for missing tools.
            shared.start_tools_watch(app.handle().clone());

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
