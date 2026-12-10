/** Typed bridge to the Rust backend. Field names match the Rust structs. */
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export type Settings = {
  output_dir: string;
  format: string;
  bitrate: string;
  threads: number;
  proxy_enabled: boolean;
  proxy_url: string;
  output_template: string;
  overwrite: string;
  m3u: boolean;
  sponsor_block: boolean;
  spotdl_path: string;
  ffmpeg_path: string;
  clipboard_watch: boolean;
  notifications: boolean;
  /** Check for newer spotDL, yt-dlp and ffmpeg once a day and install them. */
  auto_update: boolean;
  /** Look up lyrics (slower; the lyrics sites refuse requests from here). */
  lyrics: boolean;
};

export type SongStatus = "processing" | "downloaded" | "skipped" | "failed";
export type JobStatus = "waiting" | "processing" | "done" | "failed" | "cancelled";

export type Song = {
  name: string;
  status: SongStatus;
  stage: string;
  url: string | null;
  error: string | null;
};

export type Job = {
  id: number;
  link: string;
  kind: "track" | "album" | "playlist" | "artist";
  title: string | null;
  status: JobStatus;
  songs: Song[];
  total: number | null;
  done: number;
  /** Songs skipped because this same link had already downloaded them. */
  duplicates: number;
  error: string | null;
  added_at: string;
  finished_at: string | null;
};

export type Counts = { downloaded: number; skipped: number; failed: number };
export type JobFinished = { job_id: number; title: string; status: JobStatus; counts: Counts; removed: number };
export type UpdateStatus = { running: boolean; lines: string[]; ok: boolean | null };
export type ParsedLinks = { valid: string[]; invalid: string[] };
export type AddResult = { added: string[]; duplicates: string[]; invalid: string[] };
export type LogLine = { seq: number; job_id: number | null; text: string; level: "info" | "error" | "ok" | "cmd" };
export type HistoryEntry = {
  name: string;
  youtube_url: string | null;
  spotify_link: string;
  date: string;
  format: string;
};
export type Track = {
  path: string;
  artist: string;
  title: string;
  ext: string;
  size: number;
  modified: number;
  duration: number | null;
};
/** A library file with its tags (the phone's music library). */
export type LibrarySong = {
  path: string;
  title: string;
  artist: string;
  album: string;
  album_artist: string;
  track: number | null;
  duration: number | null;
  /** kbit/s. */
  bitrate: number | null;
  has_cover: boolean;
  ext: string;
  size: number;
  modified: number;
};
export type Playlist = { name: string; songs: string[] };
export type ToolStatus = {
  spotdl_exists: boolean;
  spotdl_version: string | null;
  ffmpeg_exists: boolean;
  ffprobe_found: boolean;
  output_dir_exists: boolean;
};
export type ProxyTest = { ok: boolean; detail: string; millis: number };
export type DepsItem = {
  id: "uv" | "spotdl" | "ytdlp" | "ffmpeg" | "deno";
  name: string;
  version: string | null;
  installed: boolean;
  /** The user pointed Settings at their own copy. */
  custom: boolean;
  path: string;
};
export type DepsProgress = { item: "uv" | "spotdl" | "ffmpeg" | "deno"; stage: string; done: number; total: number | null };
export type DepsStatus = {
  folder: string;
  ready: boolean;
  items: DepsItem[];
  last_check: string | null;
  last_error: string | null;
  /** The spotDL version "Roll back" switches to, when the last update kept one. */
  rollback_to: string | null;
  running: boolean;
  progress: DepsProgress[];
};

export const api = {
  getSettings: () => invoke<Settings>("get_settings"),
  defaultSettings: () => invoke<Settings>("default_settings"),
  saveSettings: (settings: Settings) => invoke<Settings>("save_settings", { settings }),
  dataFolder: () => invoke<string>("data_folder"),
  checkTools: (settings: Settings) => invoke<ToolStatus>("check_tools", { settings }),
  testProxy: (url: string) => invoke<ProxyTest>("test_proxy", { url }),

  parseLinks: (text: string) => invoke<ParsedLinks>("parse_links", { text }),
  addLinks: (text: string) => invoke<AddResult>("add_links", { text }),
  getQueue: () => invoke<Job[]>("get_queue"),
  cancelJob: (id: number) => invoke<void>("cancel_job", { id }),
  retryJob: (id: number) => invoke<void>("retry_job", { id }),
  removeJob: (id: number) => invoke<void>("remove_job", { id }),
  clearFinished: () => invoke<void>("clear_finished"),

  getLog: () => invoke<LogLine[]>("get_log"),
  clearLog: () => invoke<void>("clear_log"),

  getHistory: () => invoke<HistoryEntry[]>("get_history"),
  clearHistory: () => invoke<void>("clear_history"),

  scanLibrary: () => invoke<Track[]>("scan_library"),
  playFile: (path: string) => invoke<void>("play_file", { path }),
  revealFile: (path: string) => invoke<void>("reveal_file", { path }),
  trashFile: (path: string) => invoke<void>("trash_file", { path }),
  musicLibrary: () => invoke<LibrarySong[]>("music_library"),
  /** JPEG bytes; `size` 0 for the full picture. */
  cover: (path: string, size: number) => invoke<ArrayBuffer>("cover", { path, size }),
  editTags: (path: string, title: string, artist: string, album: string) =>
    invoke<void>("edit_tags", { path, title, artist, album }),
  playlists: () => invoke<Playlist[]>("playlists"),
  savePlaylist: (name: string, songs: string[]) => invoke<void>("save_playlist", { name, songs }),
  renamePlaylist: (from: string, to: string) => invoke<void>("rename_playlist", { from, to }),
  deletePlaylist: (name: string) => invoke<void>("delete_playlist", { name }),
  openOutputFolder: () => invoke<void>("open_output_folder"),
  openLink: (url: string) => invoke<void>("open_link", { url }),

  updateSpotdl: () => invoke<void>("update_spotdl"),
  updateStatus: () => invoke<UpdateStatus>("update_status"),
  takeNotices: () => invoke<string[]>("take_notices"),
  readClipboard: () => invoke<string>("read_clipboard"),
  depsStatus: () => invoke<DepsStatus>("deps_status"),
  depsCheckNow: () => invoke<void>("deps_check_now"),
  depsRollback: () => invoke<void>("deps_rollback"),
  initialScreen: () => invoke<string | null>("initial_screen"),
};

export function errorMessage(e: unknown): string {
  if (typeof e === "string") return e;
  if (e instanceof Error) return e.message;
  return String(e);
}

const on =
  <T>(event: string) =>
  (handler: (payload: T) => void): Promise<UnlistenFn> =>
    listen<T>(event, (e) => handler(e.payload));

export const onQueueChanged = on<null>("queue-changed");
export const onLogLine = on<LogLine>("log-line");
export const onJobFinished = on<JobFinished>("job-finished");
export const onHistoryChanged = on<null>("history-changed");
export const onClipboardAdded = on<{ added: string[] }>("clipboard-added");
export const onLibraryDuration = on<{ path: string; duration: number | null }>("library-duration");
export const onUpdateLine = on<string>("update-line");
export const onUpdateDone = on<boolean>("update-done");
export const onDepsProgress = on<DepsProgress>("deps-progress");
export const onDepsChanged = on<null>("deps-changed");

/** Subscribe for the life of a component. */
export function subscribe(p: Promise<UnlistenFn>): () => void {
  return () => {
    p.then((f) => f());
  };
}
