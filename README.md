<div align="center">

<img src="assets/logo.svg" alt="Spout logo" width="112" height="112">

# Spout

A free, open-source **Spotify link downloader** for Windows, built on [spotDL](https://github.com/spotDL/spotify-downloader).<br>
**Paste Spotify links, get tagged songs in your music folder.**<br>
Songs, albums, playlists and artists. No command line.

[![Latest release](https://img.shields.io/github/v/release/Monarchix/spout?style=flat-square&color=8b5cf6&label=release)](https://github.com/Monarchix/spout/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/Monarchix/spout/total?style=flat-square&color=ff9f0a)](https://github.com/Monarchix/spout/releases)
[![Tests](https://img.shields.io/github/actions/workflow/status/Monarchix/spout/ci.yml?branch=main&style=flat-square&label=tests)](https://github.com/Monarchix/spout/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/github/license/Monarchix/spout?style=flat-square&color=30d158)](LICENSE)
<br>
[![Windows 10 | 11](https://img.shields.io/badge/Windows-10%20%7C%2011-0078D4?style=flat-square&logo=windows&logoColor=white)](docs/INSTALL.md)
[![Built with Tauri](https://img.shields.io/badge/built%20with-Tauri%202-24C8DB?style=flat-square&logo=tauri&logoColor=white)](https://tauri.app)
[![spotDL inside](https://img.shields.io/badge/spotDL-4.6%20inside-1DB954?style=flat-square)](https://github.com/Monarchix/spotdl-spout)
[![No telemetry](https://img.shields.io/badge/telemetry-none-555?style=flat-square)](SECURITY.md)

<br>

[![Download for Windows](https://img.shields.io/badge/Download%20for%20Windows-8b5cf6?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/Monarchix/spout/releases/latest)

[Install guide](docs/INSTALL.md) · [Usage guide](docs/USAGE.md) · [Troubleshooting](docs/USAGE.md#troubleshooting) · [Report a bug](https://github.com/Monarchix/spout/issues/new/choose)

<br>

<img src="screenshots/downloads.png" alt="Spout downloading a playlist: one card per link, one row per song" width="860">

</div>

---

## Why Spout?

[spotDL](https://github.com/spotDL/spotify-downloader) is the best way to turn Spotify
links into music files: it finds each song on YouTube and tags it with Spotify's title,
artist, album and cover. But it is a command-line tool, and when a song fails you have
to read a wall of text to find out why.

Spout puts a window around it. Paste links, watch every song come in, see in plain words
why one failed and retry it, and find what you downloaded later. It installs and updates
its own tools, so there is nothing else to set up.

<p align="center">
  <b>🔗 Paste Spotify links</b> &nbsp;→&nbsp; <b>🎵 Each song found on YouTube</b> &nbsp;→&nbsp; <b>🏷️ Tagged files in your folder</b> &nbsp;→&nbsp; <b>📚 Library &amp; history</b>
</p>

## Features

| | |
|---|---|
| 🔗 **Any Spotify link** | Songs, albums, playlists and artists; paste many at once, or let Spout pick them up from the clipboard |
| 🏷️ **Properly tagged** | Title, artist, album, cover art and track number from Spotify; MP3, M4A, FLAC, Opus, OGG or WAV |
| 👀 **See every song** | One card per link, one row per song: found, downloaded, already on disk or failed |
| 🩺 **Errors in plain words** | The reason under every failed song, **Retry** for just those, and spotDL's own log one click away |
| 📚 **Library** | Every song in your folder: sort, search, play, show in folder, move to the Recycle Bin |
| 🕘 **History** | Everything you downloaded, by day, with its YouTube source and **Download again** |
| 🔄 **Tools that look after themselves** | Installs Python, yt-dlp and ffmpeg on first start and keeps yt-dlp and ffmpeg up to date, with roll back |
| ⚡ **Faster spotDL** | Ships its own spotDL build: one track in about 20 s instead of about 50 s |
| 🌙 **Your way** | Light and dark, file name pattern, songs at once, playlist files, SponsorBlock, optional proxy |

<table>
  <tr>
    <td><img src="screenshots/add.png" alt="Add links"></td>
    <td><img src="screenshots/downloads-finished.png" alt="Finished downloads with failed songs explained"></td>
  </tr>
  <tr>
    <td align="center"><b>Add</b>: paste one link or a hundred</td>
    <td align="center"><b>Downloads</b>: why each failed song failed</td>
  </tr>
  <tr>
    <td><img src="screenshots/library.png" alt="Library"></td>
    <td><img src="screenshots/history.png" alt="History"></td>
  </tr>
  <tr>
    <td align="center"><b>Library</b>: every song in your folder</td>
    <td align="center"><b>History</b>: what came down, and when</td>
  </tr>
  <tr>
    <td><img src="screenshots/tools.png" alt="Tools"></td>
    <td><img src="screenshots/downloads-dark.png" alt="Dark theme"></td>
  </tr>
  <tr>
    <td align="center"><b>Tools</b>: versions, updates, roll back</td>
    <td align="center"><b>Dark theme</b></td>
  </tr>
</table>

## Get started

1. **Install.** Download `Spout_x.y.z_x64-setup.exe` from the [latest release](https://github.com/Monarchix/spout/releases/latest) and run it.
   → [Install guide](docs/INSTALL.md#1-install-the-app)
2. **Let it set up.** On first start Spout downloads its tools once (a few minutes, about 450 MB on disk).
   → [First start](docs/INSTALL.md#2-first-start)
3. **Download.** Copy a link in Spotify (**Share → Copy link**), paste it into **Add**, press **Add to queue**.
   → [Usage guide](docs/USAGE.md)

> [!TIP]
> **"Windows protected your PC"?** The installer isn't code-signed yet. Click
> **More info → Run anyway**, or [build it from source](docs/INSTALL.md#build-from-source).

## Documentation

| Guide | What's inside |
|---|---|
| 📦 [Installation](docs/INSTALL.md) | Install, first start, portable use, uninstall, build from source |
| 📘 [Usage](docs/USAGE.md) | Adding links, downloads, library, history, tools and updates, settings |
| 🩺 [Troubleshooting](docs/USAGE.md#troubleshooting) | Fixes for the common problems |
| 🔒 [Security](SECURITY.md) | How Spout keeps you and your PC safe, and how to report a problem |
| 🤝 [Contributing](CONTRIBUTING.md) | Dev setup, checks and ground rules |

## Good to know

> [!NOTE]
> Spout downloads audio from YouTube, matched to Spotify's song data. Download only
> music you have the right to download.

- **Matching isn't perfect.** spotDL picks the YouTube upload that best fits the song's title, artist and length. Rare songs can be missing or matched to another version; Spout shows the source of every song so you can check.
- **Lyrics are off by default.** The lyrics sites often refuse automated requests and each lookup costs seconds per song. Turn **Add lyrics** on in Settings if you want them.
- **A proxy is used only if you set one.** It is off by default; nothing is sent anywhere except Spotify, YouTube and the tool downloads.
- **spotDL is never swapped for another version.** Spout ships its own build ([Monarchix/spotdl-spout](https://github.com/Monarchix/spotdl-spout)); updates only touch yt-dlp and ffmpeg.

<details>
<summary><b>🛠️ How it's built</b></summary>
<br>

A [Tauri 2](https://tauri.app) desktop app. Rust runs spotDL and does all the disk and
network work; the React interface only shows state and sends commands.

```
src-tauri/src/
├─ links.rs      Spotify link checks and clean-up
├─ runner.rs     runs spotDL (no console window, stops everything it started)
├─ parser.rs     turns spotDL's output into song events
├─ model.rs      queue, link and song state
├─ deps.rs       installs, updates and rolls back uv, Python, spotDL, yt-dlp, ffmpeg
├─ library.rs    scans the songs folder, song lengths via ffprobe
├─ settings.rs   settings, checks, where files live
└─ commands.rs   everything the window can ask for
src/             React screens: Add, Downloads, Library, History, Tools, Settings
src/demo/        made-up data so the UI runs in a browser (not in release builds)
```

spotDL itself comes from [Monarchix/spotdl-spout](https://github.com/Monarchix/spotdl-spout),
a fork of spotDL 4.6.0 that keeps one Spotify session per run, looks for lyrics while the
song downloads and fails fast on private or missing links.

</details>

## Contributing

Bug reports, ideas and pull requests are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md).
For security issues, please use [private reporting](SECURITY.md) instead of a public issue.

## License

[MIT](LICENSE). The downloading is done by [spotDL](https://github.com/spotDL/spotify-downloader)
(MIT, by the spotDL team); yt-dlp, ffmpeg and uv are downloaded at first start under their own
licences. Spout is an independent project, not made by or affiliated with Spotify, YouTube or
the spotDL team.
