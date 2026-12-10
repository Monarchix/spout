//! The few things that differ between Windows, macOS and Android.

use std::path::Path;

/// Where deleted songs go, for messages.
pub const TRASH: &str = if cfg!(target_os = "android") {
    "trash"
} else if cfg!(target_os = "macos") {
    "Trash"
} else {
    "Recycle Bin"
};

/// Move a file to the Recycle Bin (Windows), the Trash (macOS) or Android's
/// trash, never a permanent delete.
pub fn trash(path: &Path) -> Result<(), String> {
    #[cfg(target_os = "android")]
    return crate::android::trash(path);
    #[cfg(target_os = "macos")]
    let ctx = {
        // NSFileManager, not the crate's default of scripting Finder, which
        // makes macOS ask "Spout wants to control Finder" first.
        use trash::macos::{DeleteMethod, TrashContextExtMacos};
        let mut ctx = trash::TrashContext::default();
        ctx.set_delete_method(DeleteMethod::NsFileManager);
        ctx
    };
    #[cfg(not(any(target_os = "android", target_os = "macos")))]
    let ctx = trash::TrashContext::default();
    #[cfg(not(target_os = "android"))]
    ctx.delete(path)
        .map_err(|e| format!("Could not move it to the {TRASH}: {e}"))
}

#[cfg_attr(not(windows), allow(dead_code))]
/// Explorer's argument that opens the file's own folder with the file
/// selected. Explorer wants backslashes and the path quoted (names may hold
/// commas); `"` cannot occur in a Windows file name, so one is refused.
pub fn explorer_select_arg(path: &Path) -> Result<String, String> {
    let p = path.to_string_lossy().replace('/', "\\");
    if p.contains('"') {
        return Err("That file name cannot be shown in Explorer.".into());
    }
    Ok(format!("/select,\"{p}\""))
}

/// Open Explorer on the file's folder with the file selected.
#[cfg(windows)]
pub fn reveal(path: &Path) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    // raw_arg: Rust's own quoting would wrap the whole `/select,…` in quotes,
    // which Explorer does not understand and answers by opening Documents.
    std::process::Command::new("explorer.exe")
        .raw_arg(explorer_select_arg(path)?)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("Could not open the folder: {e}"))
}

#[cfg(test)]
mod tests {
    use super::explorer_select_arg;
    use std::path::Path;

    #[test]
    fn select_arg_quotes_and_uses_backslashes() {
        let arg = |p: &str| explorer_select_arg(Path::new(p)).unwrap();
        assert_eq!(
            arg(r"D:\Music\A\song.mp3"),
            r#"/select,"D:\Music\A\song.mp3""#
        );
        assert_eq!(
            arg("D:/Music/A/song.mp3"),
            r#"/select,"D:\Music\A\song.mp3""#
        );
        assert_eq!(
            arg(r"D:\Music\Simon, Garfunkel\Mrs. Robinson, Pt. 2.mp3"),
            r#"/select,"D:\Music\Simon, Garfunkel\Mrs. Robinson, Pt. 2.mp3""#
        );
        assert_eq!(
            arg(r"D:\Music\محسن چاوشی\امیر بی‌گزند.mp3"),
            r#"/select,"D:\Music\محسن چاوشی\امیر بی‌گزند.mp3""#
        );
        assert_eq!(
            arg(r"D:\Music\It's me (Live).mp3"),
            r#"/select,"D:\Music\It's me (Live).mp3""#
        );
        assert!(explorer_select_arg(Path::new(r#"D:\Music\"quoted".mp3"#)).is_err());
    }
}
