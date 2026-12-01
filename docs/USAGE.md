# <img src="../assets/logo.svg" width="36" height="36" align="top" alt=""> Usage guide

- [Adding links](#adding-links)
- [Downloads](#downloads)
- [Library](#library)
- [History](#history)
- [Tools and updates](#tools-and-updates)
- [Settings](#settings)
- [Where things live](#where-things-live)
- [Command line](#command-line)
- [Troubleshooting](#troubleshooting)

The sidebar's footer always shows what Spout is doing and the spotDL version with when
the tools were last checked; click either line to jump to the details. **Ctrl+1** to
**Ctrl+6** switch screens.

---

## Adding links

In Spotify, use **Share → Copy link** on a song, album, playlist or artist. Paste into
**Add**: one link or many, one per line or separated by spaces. Tracking bits (`?si=…`)
are removed, and anything that isn't an `open.spotify.com` link is pointed out. Press
**Enter** or **Add to queue**.

**Watch the clipboard**: with this on, every Spotify link you copy, in any app, is queued
by itself (each link once). A copy that is anything other than links is ignored.

The card under the box shows how songs will be saved (format, bitrate, folder) and has
**Open folder** and **Change**.

## Downloads

Links run one after another; the songs of one link download several at once.

- **Now**: the running link, with a progress bar and **Cancel**. Cancel stops spotDL and
  everything it started, and moves any half-written song to the Recycle Bin.
- **Up next**: links waiting their turn.
- **Finished**: newest first. Each card says how many songs came down, were already on
  disk, or failed. **Open folder** shows where they went; **Retry N failed** queues
  only the failed ones again.

Open a card to see every song: a check for downloaded, a dash for already on disk, a
cross for failed with the reason underneath, and the **YouTube** source it came from.
**Only failed** filters the list; **Clear finished** tidies it.

**spotDL log** at the bottom shows spotDL's own output, errors highlighted. **Copy** puts
it on the clipboard for a bug report (passwords in a proxy address are hidden).

When a link finishes, a notice (and a Windows notification, if on) says how it went;
**See why** opens the failures.

## Library

Every audio file in your songs folder, subfolders included: title, artist, length, size,
when it was added. Click a column to sort, type to search. Hover a row for **Play**,
**Show in folder** and **Move to Recycle Bin** (asks first). Double-click plays.

## History

Every song Spout downloaded, grouped by day, with its YouTube source and Spotify link.
**Download again** queues the Spotify link it came from; for a song that came from an
album or playlist, the button says so, because the whole link is queued (songs already on
disk are skipped). **Clear history** forgets the list; your files stay.

## Tools and updates

**Tools** shows each tool's version and state, when Spout last looked for updates,
**Check for updates**, **Roll back** and the tools folder.

With **Keep the tools up to date** on (the default), Spout looks for a newer yt-dlp and
ffmpeg when it starts and then at most once a day, never during a download. A new version
is installed into a new folder and tested before it goes live; if the test fails, the
working version stays. The previous version is kept one generation, so you can roll back.

**spotDL is never updated from the internet.** Spout ships its own build
(`4.6.0+spout.1`, from [Monarchix/spotdl-spout](https://github.com/Monarchix/spotdl-spout)):
an update can only make a spotDL live if it is exactly that build, and roll back only goes
to an earlier Spout build. A new spotDL build arrives with a new Spout.

If you prefer your own spotDL, set its path in **Settings → Tools**; Spout then leaves it
alone except for **Update spotDL**, which you start yourself.

## Settings

| Section | What you can set |
|---|---|
| Output | Songs folder, format (MP3, M4A, FLAC, Opus, OGG, WAV), bitrate, file name pattern (default `{artist}/{title}.{output-ext}`), what to do with songs already on disk, playlist file (`.m3u`), SponsorBlock, lyrics |
| Speed | Songs at once |
| Network | Proxy on/off, address, **Test proxy** |
| Tools | Keep the tools up to date, your own spotdl.exe / ffmpeg.exe |
| Notifications | Windows notifications when a link finishes |
| Appearance | Light, dark or follow Windows |
| About | Version, licence, source code |

**Proxy.** Only needed where YouTube or Spotify is blocked; most people leave it off.
spotDL accepts only `http://` or `https://` addresses with a numeric IP, for example
`http://127.0.0.1:8080` (a user name and password are allowed). **Test proxy** checks that
YouTube Music answers through it. With a proxy on, tool updates try it first and then a
direct connection.

Changes are saved with **Save**; **Discard** undoes them. **Reset to defaults** is at the
bottom.

## Where things live

| What | Where |
|---|---|
| Songs | `Music\Spout` in your profile, or the folder you chose |
| Settings, history, song-length cache | `%APPDATA%\SpotDL_GUI\` (`settings.json`, `history.json`, `durations.json`) |
| Tools | `deps\` next to `Spout.exe` (`%LOCALAPPDATA%\Spout\deps` when installed) |

Delete `%APPDATA%\SpotDL_GUI` to start fresh. A file Spout cannot read is renamed to
`<name>.broken-<time>` and kept, never overwritten. Delete `deps` and Spout installs the
tools again on the next start.

## Command line

| Argument | Does |
|---|---|
| `--add=<spotify link>` | queues a link at start |
| `--screen=add\|downloads\|library\|history\|settings` | opens on that screen |
| `--bootstrap` | installs or updates the tools, prints progress, exits (0 = ready) |
| `--selftest` | downloads one known song into a temp folder, checks it, deletes it (0 = pass) |

Environment: `SPOUT_DEPS_DIR` moves the tools folder, `SPOTDL_GUI_DATA_DIR` the settings folder.

## Troubleshooting

**"Windows protected your PC" when installing.** The installer isn't code-signed. Click
**More info → Run anyway**, or [build from source](INSTALL.md#build-from-source).

**Tools won't install, or stay "Missing".** Spout needs to reach GitHub, PyPI and gyan.dev
once. The error is on **Tools**; press **Install now** to try again. If YouTube or those
sites are blocked where you are, set a proxy in **Settings → Network** first.

**"No YouTube match was found."** The song isn't on YouTube Music under a similar title
and length. Nothing to fix in Spout; try again another day or get that song elsewhere.

**YouTube refused (HTTP 403) or "too many requests" (429).** Usually temporary. Wait a few
minutes and **Retry**. A 403 often clears after the next yt-dlp update (Tools → **Check
for updates**).

**A playlist fails straight away.** Spout says why on the card. Private playlists can't
be read without a login: make the playlist public (or copy it into a public one) and
paste that link.

**Songs have no lyrics.** Lyrics are off by default; turn on **Settings → Output → Add
lyrics**. The lyrics sites still refuse some requests.

**Spout broke after I moved its folder.** The Python environment remembers where it was;
Spout notices at start and rebuilds it. If it doesn't, delete `deps` and restart.

**Something else.** Copy the spotDL log (Downloads → **spotDL log** → **Copy**) and
[open an issue](https://github.com/Monarchix/spout/issues/new/choose). Remove song or
playlist names you don't want public first.
