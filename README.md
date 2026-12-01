# Spout

A Windows desktop app for [spotDL](https://github.com/spotDL/spotify-downloader):
paste Spotify links (songs, albums, playlists, artists) and Spout downloads
them as tagged audio files. Built with Tauri 2, React, TypeScript and Vite.

![Downloads](screenshots/downloads.png)

Spout does the downloading with spotDL, which finds each song on YouTube and
tags it with Spotify's metadata. All credit for that goes to the spotDL
project. Spout adds a window around it: a queue, per-song status and errors
in plain words, a library of what you downloaded, a history, and tools that
install and update themselves.

> Download only music you have the right to download. Spout is not affiliated
> with Spotify, YouTube or the spotDL project.

## Screens

| | |
| --- | --- |
| ![Add](screenshots/add.png) | ![Finished downloads](screenshots/downloads-finished.png) |
| **Add**: paste one or many links; optionally watch the clipboard. | **Downloads**: one card per link, one row per song, the reason under every failed song, **Retry**, **Open folder**, spotDL's own log. |
| ![Library](screenshots/library.png) | ![History](screenshots/history.png) |
| **Library**: every audio file in your songs folder, sortable, play, show in folder, move to the Recycle Bin. | **History**: every song by day, with its YouTube source and Spotify link, and **Download again**. |
| ![Tools](screenshots/tools.png) | ![Settings](screenshots/settings.png) |
| **Tools**: the versions of spotDL, yt-dlp and ffmpeg, when they were last checked, and roll back. | **Settings**: folder, format, bitrate, file names, speed, proxy, updates, theme, about. |

Light and dark follow Windows, or pick one in Settings.

![Dark theme](screenshots/downloads-dark.png)

## Install

Download `Spout_<version>_x64-setup.exe` from
[Releases](https://github.com/Monarchix/spout/releases) and run it.

- It installs for the current user only (no admin prompt), to
  `%LOCALAPPDATA%\Spout`.
- It is not code-signed, so Windows SmartScreen may say "Windows protected
  your PC": choose **More info**, then **Run anyway**.
- On first start Spout downloads its tools (about 450 MB on disk, once):
  uv, Python 3.12, spotDL, yt-dlp, ffmpeg and ffprobe. Nothing else is needed.

Songs go to `Music\Spout` in your profile unless you pick another folder.

## Proxy

Spout uses a proxy **only if you set one** in Settings > Network. It is off
by default, and nothing is sent anywhere else. spotDL accepts only
`http://` or `https://` addresses with a numeric IP (for example
`http://127.0.0.1:8080`); **Test proxy** checks that YouTube Music answers
through it. When a proxy is on, tool updates try it first and then a direct
connection.

## Where things live

- Settings, history and the song-length cache: `%APPDATA%\SpotDL_GUI\`
  (`settings.json`, `history.json`, `durations.json`). Delete the folder to
  start fresh. A file that cannot be read is renamed to
  `<name>.broken-<time>`, never overwritten.
- Tools: `deps\` next to the exe. Delete it and Spout installs everything
  again on the next start. `SPOUT_DEPS_DIR` moves it.
- Uninstalling keeps your songs, settings and history. Ticking **Delete the
  application data** also removes `deps\`.

## Spout's own tools and updates

| Folder in `deps\` | What | From |
| --- | --- | --- |
| `uv\` | uv, Astral's Python manager | GitHub release zip, SHA-256 checked* |
| `python\`, `cache\` | the managed Python 3.12 and uv's download cache | uv |
| `venv-<time>\` | Python + Spout's spotDL build + yt-dlp | the spotDL wheel inside Spout; yt-dlp and the rest from PyPI |
| `ffmpeg-<version>-<time>\bin\` | ffmpeg + ffprobe | gyan.dev release essentials zip, SHA-256 checked* |
| `state.json` | which venv and ffmpeg folder are live, versions, last check | |

\* The hash file comes from the same server as the zip, so the check catches
a broken or cut-off download, not a tampered server: the downloads are only
as trustworthy as GitHub (uv, latest release), gyan.dev (ffmpeg) and PyPI
(yt-dlp), all over HTTPS.

With **Keep the tools up to date** on (the default), Spout looks for a newer
yt-dlp and ffmpeg at start and then at most once a day, never while
something is downloading. A newer version is built in a new folder and
checked (`spotdl --version`, `spotdl download --help`, `yt-dlp --version`,
`ffmpeg -version`, `ffprobe -version`) before it goes live; the previous one
stays one generation so **Tools** can roll back.

**spotDL itself is never updated from PyPI.** Spout ships its own build of
spotDL 4.6 (`4.6.0+spout.1`, source:
[Monarchix/spotdl-spout](https://github.com/Monarchix/spotdl-spout), a fork of
spotDL under its MIT licence). An update can only make a venv live if its
spotDL reports exactly that build, and roll back only goes to an earlier
Spout build. A new spotDL build arrives only with a new Spout. The build keeps
one Spotify session per run, looks for lyrics while the song downloads, and
fails fast on private or missing links: one track takes about 16-22 s instead
of 50-57 s with stock spotDL 4.6.0.

You can point Settings > Tools at a spotDL of your own instead; Spout then
leaves it alone except for **Update spotDL**, which you start yourself.

## How it runs spotDL

One process per link, with no console window, inside a Windows job object so
spotDL, ffmpeg and yt-dlp stop too if Spout is closed:

```
deps\venv-…\Scripts\spotdl.exe download <link> --format mp3 --bitrate 320k --threads 16
  --output "{artist}/{title}.{output-ext}" --overwrite skip --simple-tui
  --print-errors --lyrics --ffmpeg deps\ffmpeg-…\bin\ffmpeg.exe
```

`--simple-tui` prints one plain line per change, which
`src-tauri/src/parser.rs` turns into events. With **Add lyrics** off (the
default) a bare `--lyrics` skips the lyrics sites, which often refuse
automated requests. `--proxy` is added only when a proxy is set.

## Build from source

Needs Windows 10/11, [Node.js](https://nodejs.org) 20+, and
[Rust](https://rustup.rs) (stable, MSVC toolchain).

```
npm install
npm run tauri build                     # installer in src-tauri\target\release\bundle\nsis\
npm run tauri build -- --no-bundle      # just src-tauri\target\release\spout.exe
npm run tauri dev                       # run with live reload
```

Checks:

```
cd src-tauri
cargo test
cargo clippy --all-targets
cargo test -- --ignored     # live: tools found, proxy in SPOUT_TEST_PROXY reaches YouTube Music
```

`spout.exe --selftest` downloads one known track into a temp folder, checks a
valid MP3 came out and deletes it (exit code 0 = pass). `spout.exe
--bootstrap` installs or updates the tools and prints the progress. Other
arguments: `--screen=add|downloads|library|history|settings`, `--add=<link>`.
`SPOTDL_GUI_DATA_DIR` moves the settings folder.

The UI also runs in a browser with made-up data, for design work and
screenshots: `npm run demo` (port 1430, `?demo=fresh|running|finished|full|installing`
and `&screen=`, `&theme=dark`), and `npm run shots <folder>` saves every
screen with Edge via Playwright. Demo code is not in the release build.

To ship a newer spotDL build: `uv build --wheel` in the fork, copy the wheel
to `src-tauri/resources/`, and change the `SPOTDL_WHEEL*` lines in
`src-tauri/src/deps.rs`.

## Layout

```
assets/logo.svg            logo master; npm run logo renders the PNGs
scripts/                   logo render, screenshots (demo and real exe)
screenshots/               the pictures in this README
src/                       React UI (screens, components, demo data)
src-tauri/src/
  links.rs     link validation          parser.rs   spotDL output -> events
  model.rs     queue / job / song state runner.rs   process spawning, kill tree
  state.rs     shared state + worker    commands.rs everything the window can call
  library.rs   folder scan, ffprobe     tools.rs    tool checks, proxy test
  clipboard.rs clipboard watcher        settings.rs settings + data folder
  deps.rs      own tools: install, update, swap, roll back
  selftest.rs  headless end-to-end check
src-tauri/resources/spotdl-*.whl       Spout's spotDL build (MIT, from the fork)
src-tauri/windows/hooks.nsh            installer: uninstall clean-up
```

## Licence

[MIT](LICENSE). spotDL is MIT-licensed by the spotDL team; its licence travels
inside the bundled wheel. yt-dlp, ffmpeg and uv are downloaded at first start
under their own licences and are not part of this repository.
