# <img src="../assets/logo.svg" width="36" height="36" align="top" alt=""> Installation guide

This takes about 5 minutes: 1 minute to install, the rest while Spout downloads its
tools on first start. You only do it once.

- [1. Install the app](#1-install-the-app)
- [2. First start](#2-first-start)
- [3. Optional: the portable exe](#3-optional-the-portable-exe)
- [Uninstall](#uninstall)
- [Build from source](#build-from-source)

---

## 1. Install the app

**You need:** Windows 10 or 11, 64-bit, and about 500 MB free.

1. Open the [latest release](../../../releases/latest).
2. Under **Assets**, download `Spout_x.y.z_x64-setup.exe`.
3. Run it. It installs for your user only (to `%LOCALAPPDATA%\Spout`), so it does not
   ask for admin rights.
4. **"Windows protected your PC"?** The installer is not code-signed yet (a signing
   certificate costs money every year). Click **More info → Run anyway**. If you would
   rather not, [build it yourself](#build-from-source) from the source code. The
   release also lists SHA-256 checksums in `SHA256SUMS.txt`.
5. Start **Spout** from the Start menu.

Spout uses Microsoft Edge WebView2 to draw its window. It is already part of Windows 11
and most Windows 10 PCs; if it is missing, the installer downloads it.

## 2. First start

Spout opens on **Tools** and installs what it needs into a `deps` folder next to the app.
Nothing else on your PC is changed.

| What | Why | From |
|---|---|---|
| uv | installs and runs Python for Spout | GitHub (Astral) |
| Python 3.12 | runs spotDL | via uv |
| spotDL (Spout's build) | finds and downloads the songs | inside Spout |
| yt-dlp | downloads the audio from YouTube | PyPI |
| ffmpeg + ffprobe | converts the audio, reads song lengths | gyan.dev |

It takes a few minutes and about 450 MB on disk. A progress bar shows each step. When the
sidebar footer says **Ready**, paste your first link on **Add**.

Songs go to `Music\Spout` in your profile; change it in **Settings → Output**.

## 3. Optional: the portable exe

`Spout_x.y.z_x64_portable.exe` runs without installing. Put it in a folder you can write
to (not `Program Files`): it keeps its tools in a `deps` folder next to itself. Settings
and history are shared with the installed app.

## Uninstall

**Settings → Apps → Installed apps → Spout → Uninstall.** Your songs, settings and
history are kept. Tick **Delete the application data** to also remove the downloaded
tools. To remove settings and history too, delete `%APPDATA%\SpotDL_GUI`.

## Build from source

**You need:** Windows 10/11, [Node.js](https://nodejs.org) 20 or newer, and
[Rust](https://rustup.rs) (stable, MSVC toolchain, with the Visual Studio C++ build tools).

```powershell
git clone https://github.com/Monarchix/spout.git
```

```powershell
cd spout
```

```powershell
npm install
```

```powershell
npm run tauri build
```

The installer lands in `src-tauri\target\release\bundle\nsis\`. For just the exe, use
`npm run tauri build -- --no-bundle` (`src-tauri\target\release\spout.exe`).

The spotDL build Spout installs is compiled in from
`src-tauri/resources/spotdl-4.6.0+spout.1-py3-none-any.whl`. Its source is
[Monarchix/spotdl-spout](https://github.com/Monarchix/spotdl-spout) at tag
`v4.6.0+spout.1`; `uv build --wheel` there produces the same package.
