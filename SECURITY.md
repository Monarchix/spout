# Security policy

## Reporting a vulnerability

Please **do not open a public issue** for security problems. Use GitHub's
[private vulnerability reporting](../../security/advisories/new) instead
(**Security → Report a vulnerability** on the repository page). You'll get a reply as
soon as possible, and credit in the fix's release notes if you want it.

Only the latest release is supported with fixes.

## How Spout protects you

- **No servers in between, no telemetry.** Spout talks to Spotify and YouTube (through
  spotDL) and, for its tools, to GitHub, PyPI and gyan.dev. Nothing else, and no usage
  data is collected. A proxy is used only if you set one.
- **Only Spotify links get through.** Every link is checked to be an `open.spotify.com`
  song, album, playlist or artist link and rebuilt before it reaches spotDL, so pasted
  text can't add options to the command. Links in the window only open for Spotify,
  YouTube and this project's GitHub pages.
- **Never destructive.** Spout deletes only through the Recycle Bin, only files inside
  your songs folder (the path is resolved and checked first), and only after you confirm.
  A cancelled download's half-written file is the one exception, and it also goes to the
  Recycle Bin. Damaged settings or history files are renamed and kept, never overwritten.
- **Programs it runs are checked.** A spotDL path you set must name a `spotdl*.exe`, so
  the live check never starts another program. spotDL runs with no console window, in a
  Windows job object, so nothing it starts outlives Spout.
- **Tools are downloaded over HTTPS and checked.** uv and ffmpeg are verified against
  their SHA-256 file, downloaded to a `.part` file and only then moved into place; zip
  files can't write outside their folder. A new tool version is tested before it goes
  live, and the working version stays if the test fails.
- **spotDL is never swapped.** Updates can't replace Spout's own spotDL build with
  another version, and roll back only goes to an earlier Spout build.
- **Proxy passwords stay out of the log.** Any `user:password@` in an address is shown
  as `***` in the spotDL log and in **Copy**.
- **Locked-down app shell.** A strict Content Security Policy, no shell or file-system
  access from the interface beyond the app's own commands, and the demo data used for
  screenshots is not part of release builds.

## Known trade-offs

- The installer is **not code-signed** yet, so Windows SmartScreen warns on first run.
  You can build it yourself from source instead, and the release lists SHA-256 checksums.
- The SHA-256 files for uv and ffmpeg come from the same servers as the downloads, so
  they catch broken or cut-off downloads, not a compromised server. Tools are only as
  trustworthy as GitHub (uv), gyan.dev (ffmpeg) and PyPI (yt-dlp), all over HTTPS.
- spotDL downloads from YouTube and reads Spotify's public web player data; what those
  services send is outside Spout's control.
