// Release builds open no console window; debug builds keep one for tracing.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Headless end-to-end check of the download pipeline. Output goes to
    // stdout, so redirect it to a file to read it from a release build.
    if std::env::args().any(|a| a == "--bootstrap") {
        std::process::exit(spout::selftest::bootstrap());
    }
    if std::env::args().any(|a| a == "--selftest") {
        std::process::exit(spout::selftest::run());
    }
    spout::run();
}
