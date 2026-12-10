/**
 * Demo mode: the UI running in a plain browser with made-up data, for
 * screenshots and design work. Only loaded when Vite runs with VITE_DEMO=1
 * (`npm run demo`); a normal build never includes this file.
 *
 * Pick a state with the address: ?demo=<scenario>&screen=<screen>&theme=<light|dark>
 *   scenario: fresh | running | finished | full | installing
 */
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";

import type { DepsStatus, HistoryEntry, Job, LibrarySong, LogLine, Playlist, Settings, Song, Track } from "../api";

const q = new URLSearchParams(location.search);
const scenario = q.get("demo") || "running";
const theme = q.get("theme");
if (theme === "light" || theme === "dark") localStorage.setItem("spout.theme", theme);
else localStorage.removeItem("spout.theme");

const OUT = "C:\\Users\\you\\Music\\Spout";

let settings: Settings = {
  output_dir: OUT,
  format: "mp3",
  bitrate: "320k",
  threads: 16,
  proxy_enabled: false,
  proxy_url: "",
  output_template: "{artist}/{title}.{output-ext}",
  overwrite: "skip",
  m3u: false,
  sponsor_block: false,
  spotdl_path: "",
  ffmpeg_path: "",
  clipboard_watch: true,
  notifications: true,
  auto_update: true,
  lyrics: false,
};

const yt = (id: string) => `https://music.youtube.com/watch?v=${id}`;
const song = (name: string, status: Song["status"], stage = "", error: string | null = null): Song => ({
  name,
  status,
  stage,
  url: status === "downloaded" || status === "skipped" ? yt(Math.random().toString(36).slice(2, 13)) : null,
  error,
});

const ALBUM = [
  "Northbound Lights - Paper Harbour",
  "Northbound Lights - Slow Static",
  "Northbound Lights - Glass Orchard",
  "Northbound Lights - Every Window",
  "Northbound Lights - Low Tide Radio",
  "Northbound Lights - Weathervane",
  "Northbound Lights - The Long Way Home",
  "Northbound Lights - Satellites",
  "Northbound Lights - Afterglow",
  "Northbound Lights - Small Hours",
];

function jobs(): Job[] {
  const now = "2026-12-01T10:12:00";
  const running: Job = {
    id: 3,
    link: "https://open.spotify.com/album/Spout0Demo0Album000001",
    kind: "album",
    title: "Northbound Lights - Paper Harbour",
    status: "processing",
    songs: [
      song(ALBUM[0], "downloaded"),
      song(ALBUM[1], "downloaded"),
      song(ALBUM[2], "skipped"),
      song(ALBUM[3], "downloaded"),
      song(ALBUM[4], "processing", "Downloading"),
      song(ALBUM[5], "processing", "Converting"),
      song(ALBUM[6], "processing", "Embedding metadata"),
    ],
    total: 10,
    done: 4,
    duplicates: 0,
    error: null,
    added_at: now,
    finished_at: null,
  };
  const waiting: Job = {
    id: 4,
    link: "https://open.spotify.com/playlist/Spout0Demo0Playlist001",
    kind: "playlist",
    title: null,
    status: "waiting",
    songs: [],
    total: null,
    done: 0,
    duplicates: 0,
    error: null,
    added_at: now,
    finished_at: null,
  };
  const done: Job = {
    id: 1,
    link: "https://open.spotify.com/track/Spout0Demo0Track000001",
    kind: "track",
    title: "Mira Sol - Lanterns",
    status: "done",
    songs: [song("Mira Sol - Lanterns", "downloaded")],
    total: 1,
    done: 1,
    duplicates: 0,
    error: null,
    added_at: now,
    finished_at: now,
  };
  const failed: Job = {
    id: 2,
    link: "https://open.spotify.com/playlist/Spout0Demo0Playlist002",
    kind: "playlist",
    title: "Late Night Drive",
    status: "done",
    songs: [
      song("The Quiet Hours - Neon Rain", "downloaded"),
      song("کاوه آفتاب - شب‌های تهران", "downloaded"),
      song(
        "Harbour & Pine - Kite String",
        "failed",
        "",
        "No YouTube match was found for this song. It may be missing from YouTube Music, or have a very different title there.",
      ),
      song("Velvet Static - Ferris Wheel", "skipped"),
      song(
        "Juniper Day - Outside the Lines",
        "failed",
        "",
        "YouTube refused the download (HTTP 403). This usually clears up after the tools update; try again later.",
      ),
    ],
    total: 5,
    done: 5,
    duplicates: 0,
    error: null,
    added_at: now,
    finished_at: now,
  };
  const cancelled: Job = {
    id: 5,
    link: "https://open.spotify.com/artist/Spout0Demo0Artist00001",
    kind: "artist",
    title: "Coastal Atlas",
    status: "cancelled",
    songs: [song("Coastal Atlas - First Light", "downloaded"), song("Coastal Atlas - Undertow", "downloaded")],
    total: 34,
    done: 2,
    duplicates: 0,
    error: null,
    added_at: now,
    finished_at: now,
  };
  const linkFailed: Job = {
    id: 6,
    link: "https://open.spotify.com/playlist/0000000000000000000000",
    kind: "playlist",
    title: null,
    status: "failed",
    songs: [],
    total: null,
    done: 0,
    duplicates: 0,
    error: "Spotify says this playlist is private or does not exist. Check the link, or make the playlist public.",
    added_at: now,
    finished_at: now,
  };
  switch (scenario) {
    case "running":
      return [done, failed, running, waiting];
    case "finished":
    case "full":
      return [done, failed, cancelled, linkFailed];
    default:
      return [];
  }
}
let queue = jobs();

const LOG: LogLine[] =
  scenario === "fresh" || scenario === "installing"
    ? []
    : [
        { seq: 1, job_id: 3, level: "cmd", text: "spotdl download https://open.spotify.com/album/Spout0Demo0Album000001 --format mp3 --bitrate 320k --threads 16" },
        { seq: 2, job_id: 3, level: "info", text: "Found 10 songs in Paper Harbour (Album)" },
        { seq: 3, job_id: 3, level: "ok", text: 'Downloaded "Northbound Lights - Paper Harbour": https://music.youtube.com/watch?v=demoVideo01' },
        { seq: 4, job_id: 3, level: "ok", text: 'Downloaded "Northbound Lights - Slow Static": https://music.youtube.com/watch?v=demoVideo02' },
        { seq: 5, job_id: 3, level: "info", text: 'Skipping "Northbound Lights - Glass Orchard" (file already exists)' },
        { seq: 6, job_id: 2, level: "error", text: "LookupError: No results found for song: Harbour & Pine - Kite String" },
        { seq: 7, job_id: 2, level: "error", text: "AudioProviderError: YT-DLP download error - HTTP Error 403: Forbidden" },
        { seq: 8, job_id: 3, level: "ok", text: 'Downloaded "Northbound Lights - Every Window": https://music.youtube.com/watch?v=demoVideo03' },
      ];

const ARTISTS = ["Northbound Lights", "Mira Sol", "The Quiet Hours", "Coastal Atlas", "Velvet Static", "کاوه آفتاب", "Juniper Day", "Harbour & Pine"];
const TITLES = ["Paper Harbour", "Slow Static", "Lanterns", "Neon Rain", "First Light", "Undertow", "Ferris Wheel", "شب‌های تهران", "Outside the Lines", "Glass Orchard", "Every Window", "Low Tide Radio", "Weathervane", "Satellites", "Afterglow", "Small Hours", "Kite String", "Morning Freight", "Copper Sky", "Blue Hour"];
const TRACKS: Track[] =
  scenario === "full" || scenario === "running" || scenario === "finished"
    ? TITLES.map((title, i) => {
        const artist = ARTISTS[i % ARTISTS.length];
        return {
          path: `${OUT}\\${artist}\\${title}.mp3`,
          artist,
          title,
          ext: "mp3",
          size: 6_200_000 + ((i * 917_331) % 5_100_000),
          modified: 1_764_500_000 - i * 3600,
          duration: i % 7 === 6 ? null : 158 + ((i * 37) % 140),
        };
      })
    : [];

// ── Music library (player screens) ──
const ALBUMS = ["Night Ferry", "Low Sun", "Paper Rooms", "Salt Roads"];
const SONGS: LibrarySong[] = TRACKS.map((t, i) => ({
  path: t.path,
  title: t.title,
  artist: t.artist,
  album: i % 5 === 4 ? "" : ALBUMS[i % ALBUMS.length],
  album_artist: t.artist,
  track: (i % 9) + 1,
  duration: t.duration ?? 201,
  bitrate: 320,
  has_cover: i % 6 !== 5,
  ext: "mp3",
  size: t.size,
  modified: t.modified,
}));
let PLAYLISTS: Playlist[] = SONGS.length
  ? [
      { name: "Late Night Drive", songs: SONGS.filter((_, i) => i % 3 === 0).map((s) => s.path) },
      { name: "Sunday Morning", songs: SONGS.slice(4, 12).map((s) => s.path) },
    ]
  : [];

/** A made-up cover: two colours from the album name, as JPEG bytes. */
async function demoCover(path: string, size: number): Promise<ArrayBuffer> {
  const song = SONGS.find((s) => s.path === path);
  if (!song?.has_cover) throw new Error("no cover");
  const seed = [...(song.album || song.title)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  const px = Math.min(size || 512, 512);
  const c = new OffscreenCanvas(px, px);
  const g = c.getContext("2d")!;
  const grad = g.createLinearGradient(0, 0, px, px);
  grad.addColorStop(0, `hsl(${seed % 360} 62% 52%)`);
  grad.addColorStop(1, `hsl(${(seed >> 8) % 360} 58% 22%)`);
  g.fillStyle = grad;
  g.fillRect(0, 0, px, px);
  g.fillStyle = "rgba(255,255,255,0.18)";
  g.beginPath();
  g.arc(px * 0.68, px * 0.34, px * (0.18 + (seed % 7) / 40), 0, Math.PI * 2);
  g.fill();
  return (await c.convertToBlob({ type: "image/jpeg", quality: 0.9 })).arrayBuffer();
}

/** Three minutes of a soft tone, so the player (and its seek bar) has something to play. */
function demoTone(): string {
  const rate = 8000;
  const n = rate * 180;
  const buf = new DataView(new ArrayBuffer(44 + n * 2));
  const w = (o: number, t: string) => [...t].forEach((ch, i) => buf.setUint8(o + i, ch.charCodeAt(0)));
  w(0, "RIFF"); buf.setUint32(4, 36 + n * 2, true); w(8, "WAVEfmt ");
  buf.setUint32(16, 16, true); buf.setUint16(20, 1, true); buf.setUint16(22, 1, true);
  buf.setUint32(24, rate, true); buf.setUint32(28, rate * 2, true); buf.setUint16(32, 2, true); buf.setUint16(34, 16, true);
  w(36, "data"); buf.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) buf.setInt16(44 + i * 2, Math.sin((i / rate) * 2 * Math.PI * 220) * 300, true);
  return URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
}

/** Local "YYYY-MM-DDTHH:MM:SS", the way Spout writes history dates. */
function daysAgo(days: number, hour: number, minute: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  d.setHours(hour, minute, 0, 0);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:00`;
}

const HISTORY: HistoryEntry[] =
  scenario === "fresh" || scenario === "installing"
    ? []
    : TITLES.slice(0, 14).map((title, i) => ({
        name: `${ARTISTS[i % ARTISTS.length]} - ${title}`,
        youtube_url: i % 5 === 4 ? null : yt(`demo${i}xYz12`),
        spotify_link:
          i % 3 === 0
            ? `https://open.spotify.com/track/demo${i}`
            : i % 3 === 1
              ? "https://open.spotify.com/album/Spout0Demo0Album000001"
              : "https://open.spotify.com/playlist/Spout0Demo0Playlist002",
        date: daysAgo(Math.floor(i / 4), 21 - (i % 4) * 3, (i * 7) % 60),
        format: "mp3",
      }))
      // The real file is oldest first.
      .reverse();

function deps(): DepsStatus {
  const installing = scenario === "installing";
  return {
    folder: "C:\\Users\\you\\AppData\\Local\\Spout\\deps",
    ready: !installing,
    items: [
      { id: "uv", name: "uv", version: "0.9.11", installed: true, custom: false, path: "" },
      { id: "spotdl", name: "spotDL", version: installing ? null : "4.6.0+spout.1", installed: !installing, custom: false, path: "" },
      { id: "ytdlp", name: "yt-dlp", version: installing ? null : "2026.11.24", installed: !installing, custom: false, path: "" },
      { id: "ffmpeg", name: "ffmpeg + ffprobe", version: installing ? null : "8.0.1", installed: !installing, custom: false, path: "" },
      { id: "deno", name: "Deno", version: installing ? null : "2.9.9", installed: !installing, custom: false, path: "" },
    ],
    last_check: installing ? null : daysAgo(0, 9, 40),
    last_error: null,
    rollback_to: null,
    running: installing,
    progress: installing
      ? [
          { item: "uv", stage: "Installed", done: 0, total: null },
          { item: "spotdl", stage: "Installing Python 3.12", done: 0, total: null },
          { item: "ffmpeg", stage: "Downloading ffmpeg", done: 38_400_000, total: 101_200_000 },
        ]
      : [],
  };
}

export function installDemo(): void {
  mockWindows("main");
  mockIPC(
    (cmd, args) => {
      const a = (args ?? {}) as Record<string, unknown>;
      switch (cmd) {
        case "get_settings":
          return settings;
        case "default_settings":
          return { ...settings, output_dir: OUT, threads: 16, format: "mp3", bitrate: "320k" };
        case "save_settings":
          settings = a.settings as Settings;
          return settings;
        case "data_folder":
          return "C:\\Users\\you\\AppData\\Roaming\\SpotDL_GUI";
        case "check_tools":
          return { spotdl_exists: true, spotdl_version: "4.6.0+spout.1", ffmpeg_exists: true, ffprobe_found: true, output_dir_exists: true };
        case "test_proxy":
          return { ok: true, detail: "music.youtube.com answered", millis: 840 };
        case "parse_links": {
          const words = String(a.text ?? "").split(/\s+/).filter(Boolean);
          return {
            valid: words.filter((w) => w.startsWith("https://open.spotify.com/")),
            invalid: words.filter((w) => !w.startsWith("https://open.spotify.com/")),
          };
        }
        case "add_links":
          return { added: [String(a.text)], duplicates: [], invalid: [] };
        case "get_queue":
          return queue;
        case "remove_job":
          queue = queue.filter((j) => j.id !== a.id);
          void emit("queue-changed", null);
          return null;
        case "clear_finished":
          queue = queue.filter((j) => j.status === "waiting" || j.status === "processing");
          void emit("queue-changed", null);
          return null;
        case "get_log":
          return LOG;
        case "get_history":
          return HISTORY;
        case "scan_library":
          return TRACKS;
        case "music_library":
          return SONGS;
        case "cover":
          return demoCover(String(a.path), Number(a.size));
        case "playlists":
          return PLAYLISTS;
        case "save_playlist": {
          const name = String(a.name).trim();
          PLAYLISTS = [...PLAYLISTS.filter((p) => p.name !== name), { name, songs: a.songs as string[] }];
          return null;
        }
        case "delete_playlist":
          PLAYLISTS = PLAYLISTS.filter((p) => p.name !== a.name);
          return null;
        case "update_status":
          return { running: false, lines: [], ok: null };
        case "take_notices":
          return [];
        case "read_clipboard":
          return "https://open.spotify.com/album/Spout0Demo0Album000001";
        case "deps_status":
          return deps();
        case "initial_screen":
          return q.get("screen");
        case "app_info":
          return { version: "0.2.0", spotdl: "4.6.0+spout.1" };
        default:
          return null;
      }
    },
    { shouldMockEvents: true },
  );
  const tone = demoTone();
  (window as unknown as { __TAURI_INTERNALS__: { convertFileSrc: () => string } }).__TAURI_INTERNALS__.convertFileSrc = () => tone;

  // ?toast=1 shows the "link finished" notice a moment after start.
  if (q.get("toast") === "1") {
    setTimeout(
      () =>
        void emit("job-finished", {
          job_id: 2,
          title: "Late Night Drive",
          status: "done",
          counts: { downloaded: 2, skipped: 1, failed: 2 },
          removed: 0,
        }),
      600,
    );
  }
}
