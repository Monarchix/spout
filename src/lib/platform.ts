/** The phone build: no folders to open, no clipboard watcher, links come by Share. */
export const isAndroid = /Android/i.test(navigator.userAgent);
/** The Mac build: Cmd instead of Ctrl, the Trash, no `.exe`. */
export const isMac = !isAndroid && /Mac OS X|Macintosh/.test(navigator.userAgent);
/** What deleted files go to, in the words the platform uses. */
export const TRASH = isAndroid ? "trash" : isMac ? "Trash" : "Recycle Bin";
/** The shortcut key: Cmd on a Mac, Ctrl elsewhere. */
export const MOD = isMac ? "⌘" : "Ctrl+";
export const modKey = (e: KeyboardEvent | React.KeyboardEvent) => (isMac ? e.metaKey : e.ctrlKey);
/** The system's name, for "follows …" wording. */
export const OS_NAME = isAndroid ? "the phone" : isMac ? "macOS" : "Windows";
/** A program's file name: `spotdl.exe` on Windows, `spotdl` on a Mac. */
export const exe = (name: string) => (isMac ? name : `${name}.exe`);
