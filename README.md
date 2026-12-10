<div align="center">

<img src="assets/logo.svg" alt="Spout logo" width="112" height="112">

# Spout

A free, open-source **Spotify link downloader and music player** for Windows, macOS and Android, built on [spotDL](https://github.com/spotDL/spotify-downloader).<br>
**Paste Spotify links, get tagged songs in your music folder, play them right there.**<br>
Songs, albums, playlists and artists. No command line.

[![Latest release](https://img.shields.io/github/v/release/Monarchix/spout?style=flat-square&color=8b5cf6&label=release)](https://github.com/Monarchix/spout/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/Monarchix/spout/total?style=flat-square&color=ff9f0a)](https://github.com/Monarchix/spout/releases)
[![Tests](https://img.shields.io/github/actions/workflow/status/Monarchix/spout/ci.yml?branch=main&style=flat-square&label=tests)](https://github.com/Monarchix/spout/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/github/license/Monarchix/spout?style=flat-square&color=30d158)](LICENSE)
<br>
[![Windows 10 | 11](https://img.shields.io/badge/Windows-10%20%7C%2011-0078D4?style=flat-square&logo=windows&logoColor=white)](docs/INSTALL.md)
[![macOS 10.15+](https://img.shields.io/badge/macOS-10.15%2B-555?style=flat-square&logo=apple&logoColor=white)](#on-a-mac)
[![Android 11+](https://img.shields.io/badge/Android-11%2B-3DDC84?style=flat-square&logo=android&logoColor=white)](#on-android)
[![Built with Tauri](https://img.shields.io/badge/built%20with-Tauri%202-24C8DB?style=flat-square&logo=tauri&logoColor=white)](https://tauri.app)
[![spotDL inside](https://img.shields.io/badge/spotDL-4.6%20inside-1DB954?style=flat-square)](https://github.com/Monarchix/spotdl-spout)
[![No telemetry](https://img.shields.io/badge/telemetry-none-555?style=flat-square)](SECURITY.md)

<br>

[![Download for Windows](https://img.shields.io/badge/Download%20for%20Windows-8b5cf6?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/Monarchix/spout/releases/latest)
[![macOS: coming soon](https://img.shields.io/badge/macOS-coming%20soon-555?style=for-the-badge&logo=apple&logoColor=white)](#on-a-mac)
[![Download for Android](https://img.shields.io/badge/Download%20for%20Android-8b5cf6?style=for-the-badge&logo=android&logoColor=white)](https://github.com/Monarchix/spout/releases/latest)

[Install guide](docs/INSTALL.md) · [Usage guide](docs/USAGE.md) · [Troubleshooting](docs/USAGE.md#troubleshooting) · [Report a bug](https://github.com/Monarchix/spout/issues/new/choose)

<br>

<img src="screenshots/windows/downloads.png" alt="Spout downloading an album: one card per link, one row per song" width="860">

</div>

---

## Why Spout?

[spotDL](https://github.com/spotDL/spotify-downloader) is the best way to turn Spotify
links into music files: it finds each song on YouTube and tags it with Spotify's title,
artist, album and cover. But it is a command-line tool, and when a song fails you have
to read a wall of text to find out why.

Spout puts a window around it. Paste links, watch every song come in, see in plain words
why one failed and retry it, then play what you downloaded in its own player, by song,
album, artist or playlist. It installs and updates its own tools, so there is nothing
else to set up. On a PC, a Mac or an Android phone.

<p align="center">
  <b>🔗 Paste Spotify links</b> &nbsp;→&nbsp; <b>🎵 Found on YouTube</b> &nbsp;→&nbsp; <b>🏷️ Tagged files</b> &nbsp;→&nbsp; <b>▶️ Play &amp; browse</b>
</p>

## Features

| | |
|---|---|
| 🔗 **Any Spotify link** | Songs, albums, playlists and artists; paste many at once, or let Spout pick them up from the clipboard |
| 🏷️ **Properly tagged** | Title, artist, album, cover art and track number from Spotify; MP3, M4A, FLAC, Opus, OGG or WAV |
| 👀 **See every song** | One card per link, one row per song: found, downloaded, already on disk or failed |
| 🩺 **Errors in plain words** | The reason under every failed song, **Retry** for just those, and spotDL's own log one click away |
| ▶️ **Music player** | Play, shuffle, repeat and a queue; a full-screen now-playing view; media keys and the system's media controls |
| 📚 **Library** | Every song in your folder as a cover grid or a list, by song, album, artist or playlist; search, sort, show in folder, move to the Recycle Bin |
| 📝 **Playlists** | Make your own and add songs from anywhere; saved as ordinary `.m3u` files other players read too |
| 🕘 **History** | Everything you downloaded, by day, with its YouTube source and **Download again** |
| 🔄 **Tools that look after themselves** | Installs Python, yt-dlp, ffmpeg and Deno on first start and keeps them up to date, each download checked against its published SHA-256, with roll back |
| 💻 **Windows, Mac and Android** | The same app on all three: one universal Mac app for Apple silicon and Intel, and a phone app with Share-to-Spout |
| ⚡ **Faster spotDL** | Ships its own spotDL build: one track in about 20 s instead of about 50 s |
| 🌙 **Your way** | Light and dark, file name pattern, songs at once, playlist files, SponsorBlock, optional proxy (its password never shows in logs) |

<table>
  <tr>
    <td><img src="screenshots/windows/songs.png" alt="Library: songs as a cover grid"></td>
    <td><img src="screenshots/windows/album-playing.png" alt="An album page while a song plays"></td>
  </tr>
  <tr>
    <td align="center"><b>Library</b>: every song, as covers or a list</td>
    <td align="center"><b>Albums and artists</b>: play straight from the page</td>
  </tr>
  <tr>
    <td><img src="screenshots/windows/now-playing.png" alt="Full-screen now playing"></td>
    <td><img src="screenshots/windows/playlists.png" alt="Playlists"></td>
  </tr>
  <tr>
    <td align="center"><b>Now playing</b></td>
    <td align="center"><b>Playlists</b>: your own, as <code>.m3u</code> files</td>
  </tr>
  <tr>
    <td><img src="screenshots/windows/add.png" alt="Add links"></td>
    <td><img src="screenshots/windows/downloads-finished.png" alt="Finished downloads with failed songs explained"></td>
  </tr>
  <tr>
    <td align="center"><b>Add</b>: paste one link or a hundred</td>
    <td align="center"><b>Downloads</b>: why each failed song failed</td>
  </tr>
  <tr>
    <td><img src="screenshots/windows/history.png" alt="History"></td>
    <td><img src="screenshots/windows/tools.png" alt="Tools"></td>
  </tr>
  <tr>
    <td align="center"><b>History</b>: what came down, and when</td>
    <td align="center"><b>Tools</b>: versions, updates, roll back</td>
  </tr>
</table>

<table>
  <tr>
    <td><img src="screenshots/phone/01-home.png" alt="Spout on Android: home" width="200"></td>
    <td><img src="screenshots/phone/02-songs.png" alt="Spout on Android: songs" width="200"></td>
    <td><img src="screenshots/phone/09-now-playing.png" alt="Spout on Android: now playing" width="200"></td>
    <td><img src="screenshots/phone/11-downloads.png" alt="Spout on Android: downloads" width="200"></td>
  </tr>
  <tr><td align="center" colspan="4"><b>On Android</b>: the same library and player, links come in by Share</td></tr>
</table>

<table>
  <tr>
    <td><img src="screenshots/macos/tools-ready.png" alt="Spout on macOS: tools installed"></td>
    <td><img src="screenshots/macos/playing.png" alt="Spout on macOS: playing a song"></td>
  </tr>
  <tr><td align="center" colspan="2"><b>On a Mac</b>: one universal app for Apple silicon and Intel</td></tr>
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

<a id="on-a-mac"></a>
### On a Mac

> [!NOTE]
> **The Mac app is not in this release yet.** It is built and tested, and will be added to the release as soon as its last automated checks finish. The steps below are for then.

Spout also runs on macOS 10.15 or newer, Apple silicon and Intel (one universal app).

1. Open `Spout_x.y.z_universal.dmg` and drag **Spout** onto **Applications**.
2. **First launch only:** the app is not signed with an Apple Developer ID, so macOS
   refuses the first double-click. Click **Done**, open **System Settings → Privacy &
   Security**, scroll down to the message about Spout and click **Open Anyway**, then
   confirm. (On macOS 14 or older, **right-click Spout → Open** does the same.) If macOS
   says the app "is damaged", run this once in Terminal and open it again:
   ```sh
   xattr -dr com.apple.quarantine /Applications/Spout.app
   ```
3. Spout sets up its tools the same way as on Windows. They live in
   `~/Library/Application Support/Spout`, and songs go to `~/Music/Spout`.

> [!IMPORTANT]
> **Not yet checked on a real Mac:** a full song download, and the media keys /
> Now Playing controls. Automated tests on GitHub's Macs (Apple silicon and Intel)
> cover the tool setup, finding the song on Spotify and YouTube Music, playback,
> Show in Finder, the Trash and the automatic update. YouTube refuses GitHub's
> servers ("confirm you're not a bot"), so the audio download itself has only been
> checked on Windows so far. If you try it on a Mac, please
> [tell us how it went](https://github.com/Monarchix/spout/issues/new/choose).

<a id="on-android"></a>
### On Android

Spout runs on Android 11 or newer.

1. On the phone, download `Spout_x.y.z_arm64.apk` from the [latest release](https://github.com/Monarchix/spout/releases/latest) and open it.
2. Android asks to **allow installs from this source** (your browser or Files app) the
   first time: allow it, go back, and tap **Install**. Play Protect may warn that the app
   is unknown; tap **More details → Install anyway**.
3. In Spotify, tap **Share → Spout** on any song, album or playlist. Songs go to
   **Music/Spout** on the phone.

## Documentation

| Guide | What's inside |
|---|---|
| 📦 [Installation](docs/INSTALL.md) | Install, first start, uninstall, build from source |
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
- **spotDL is never swapped for another version.** Spout ships its own build ([Monarchix/spotdl-spout](https://github.com/Monarchix/spotdl-spout)); updates only touch yt-dlp, ffmpeg and Deno.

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
├─ deps.rs       installs, updates and rolls back uv, Python, spotDL, yt-dlp, ffmpeg, Deno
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
(MIT, by the spotDL team); yt-dlp, ffmpeg, Deno and uv are downloaded at first start under their own
licences. Spout is an independent project, not made by or affiliated with Spotify, YouTube or
the spotDL team.
