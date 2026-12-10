#!/bin/bash
# End-to-end check of a built Spout.app on a Mac (the macOS CI runner): first
# launch installs the tools, one real Spotify track is downloaded, its tags and
# cover are checked, it plays, Show in folder opens Finder; then the app is
# closed, its ffmpeg made to look old, and reopened: the tools must be ready at
# once, the daily update must run, and the song goes to the Trash.
# Drives the window through the SPOUT_E2E hook (scripts/mac-e2e.js).
#
#   scripts/mac-e2e.sh path/to/Spout.app out-dir
# Uses the real ~/Library/Application Support/Spout and ~/Music/Spout, so run
# it only on a throw-away machine.
set -euo pipefail

APP=${1:?usage: mac-e2e.sh Spout.app out-dir}
OUT=${2:?usage: mac-e2e.sh Spout.app out-dir}
HERE=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd)
BIN=$(find "$APP/Contents/MacOS" -type f -perm -u+x | head -1)
DATA="$HOME/Library/Application Support/Spout"
SONGS="$HOME/Music/Spout"
# A copy for the tag checks, kept out of the uploaded artifacts.
SONG="${TMPDIR:-/tmp}/spout-e2e-song.mp3"

fail() {
  echo "::error::$*"
  exit 1
}

# YouTube blocks GitHub's runners, so the real download cannot finish there.
# A stand-in MP3 (a tone with tags and a cover) lets the rest of the run go on;
# the tag check is then skipped and the run says so.
STANDIN=0
make_stand_in() {
  STANDIN=1
  echo "::warning::YouTube refused this runner, so a stand-in MP3 replaces the real download (spotDL did reach the YouTube Music match)"
  local ff
  ff=$(ls "$DATA"/deps/ffmpeg-*/bin/ffmpeg | head -1)
  mkdir -p "$SONGS/Rihanna"
  "$ff" -v error -y -f lavfi -i sine=frequency=440:duration=40 -i "$HERE/../src-tauri/icons/128x128.png"     -map 0:a -map 1:v -c:a libmp3lame -b:a 192k -c:v mjpeg -disposition:v attached_pic -id3v2_version 3     -metadata title="Where Have You Been" -metadata artist="Rihanna" -metadata album="Talk That Talk (stand-in)"     "$SONGS/Rihanna/Where Have You Been.mp3"
}

# Start the app on one phase of mac-e2e.js and act on what it reports.
run_phase() {
  local phase=$1 secs=$2
  local script="$OUT/e2e-$phase.js" log="$OUT/e2e-$phase.log"
  { echo "const PHASE = \"$phase\";"; cat "$HERE/mac-e2e.js"; } >"$script"
  : >"$log"
  SPOUT_E2E="$script" SPOUT_E2E_LOG="$log" "$BIN" >"$OUT/app-$phase.log" 2>&1 &
  local pid=$! seen=0 end=$((SECONDS + secs)) new line
  while :; do
    new=$(sed -n "$((seen + 1)),\$p" "$log")
    if [ -n "$new" ]; then
      while IFS= read -r line; do
        seen=$((seen + 1))
        echo "e2e[$phase]: $line"
        case $line in
        "SHOT "*) screencapture -x "$OUT/${line#SHOT }.png" ;;
        "DOWNLOADED "*) cp "${line#DOWNLOADED }" "$SONG" ;;
        STANDIN) make_stand_in ;;
        REVEALED)
          sleep 2
          front=$(lsappinfo info -only name "$(lsappinfo front)")
          echo "front app after Show in folder: $front"
          [[ $front == *Finder* ]] || { kill "$pid"; fail "Show in folder did not bring Finder up ($front)"; }
          ;;
        FAIL*)
          screencapture -x "$OUT/fail-$phase.png" || true
          kill "$pid" || true
          fail "$line"
          ;;
        DONE)
          # Close the app (as Quit does, the process ends) and wait for it.
          kill -TERM "$pid"
          wait "$pid" || true
          return 0
          ;;
        esac
      done <<<"$new"
    fi
    kill -0 "$pid" 2>/dev/null || fail "Spout quit during the $phase phase (see app-$phase.log)"
    if [ $SECONDS -ge $end ]; then
      screencapture -x "$OUT/timeout-$phase.png" || true
      kill "$pid" || true
      fail "the $phase phase took longer than ${secs}s"
    fi
    sleep 0.25
  done
}

rm -rf "$DATA" "$SONGS"
run_phase first 2400

# ── The song: a real MP3 in ~/Music/Spout with tags and a cover ───────────────
if [ $STANDIN = 1 ]; then
  echo "(stand-in song: the checks below only confirm the stand-in, not a real download's tags)"
fi
FFPROBE=$(ls "$DATA"/deps/ffmpeg-*/bin/ffprobe | head -1)
FFMPEG=$(ls "$DATA"/deps/ffmpeg-*/bin/ffmpeg | head -1)
find "$SONGS" -name '*.mp3' | grep -q . || fail "no MP3 in $SONGS"
tags=$("$FFPROBE" -v error -show_entries format_tags=title,artist,album -of default=nw=1 "$SONG")
echo "$tags"
grep -q '^TAG:title=.' <<<"$tags" || fail "the MP3 has no title tag"
grep -q '^TAG:artist=.' <<<"$tags" || fail "the MP3 has no artist tag"
grep -q '^TAG:album=.' <<<"$tags" || fail "the MP3 has no album tag"
"$FFPROBE" -v error -show_entries stream=codec_type:stream_disposition=attached_pic -of csv=p=0 "$SONG" |
  grep -q '^video,1' || fail "the MP3 has no cover picture"
"$FFMPEG" -v error -y -i "$SONG" -an -frames:v 1 "$OUT/cover.png"
duration=$("$FFPROBE" -v error -show_entries format=duration -of csv=p=0 "$SONG")
echo "duration: $duration s"
awk "BEGIN { exit !($duration > 30) }" || fail "the MP3 is only $duration s long"

# ── Reopen with an ffmpeg and a Deno that look a day old and outdated ────────
old_ffmpeg=$(basename "$(dirname "$(dirname "$FFMPEG")")")
state() { python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get(sys.argv[2]) or "")' "$DATA/deps/state.json" "$1"; }
old_deno=$(state deno)
[ -n "$old_deno" ] && [ -x "$DATA/deps/$old_deno/deno" ] || fail "the first launch did not install Deno"
python3 - "$DATA/deps/state.json" <<'PY'
import json, sys
p = sys.argv[1]
st = json.load(open(p))
st["ffmpeg_version"] = "1.0"
st["deno_version"] = "1.0"
st.pop("deno_seen", None)  # 1.0 installed, nothing newer tried yet
st["last_check"] = "2000-01-01T00:00:00"
json.dump(st, open(p, "w"))
PY
run_phase second 1800

new_ffmpeg=$(state ffmpeg)
echo "ffmpeg folder: $old_ffmpeg -> $new_ffmpeg"
[ "$new_ffmpeg" != "$old_ffmpeg" ] || fail "the update did not install a new ffmpeg"
[ ! -e "$DATA/deps/$old_ffmpeg" ] || fail "the replaced ffmpeg folder was not removed"
"$DATA/deps/$new_ffmpeg/bin/ffmpeg" -version | head -1
new_deno=$(state deno)
echo "Deno folder: $old_deno -> $new_deno"
[ "$new_deno" != "$old_deno" ] || fail "the update did not install a new Deno"
[ ! -e "$DATA/deps/$old_deno" ] || fail "the replaced Deno folder was not removed"
"$DATA/deps/$new_deno/deno" --version | head -1

# ── The Trash ─────────────────────────────────────────────────────────────────
if find "$SONGS" -name '*.mp3' | grep -q .; then
  fail "the song is still in $SONGS after Move to the Trash"
fi
if ls "$HOME/.Trash" >/dev/null 2>&1; then
  ls "$HOME/.Trash" | grep -q '\.mp3$' || fail "the song is not in the Trash"
  echo "in the Trash: $(ls "$HOME/.Trash" | grep '\.mp3$')"
else
  echo "(~/.Trash is not readable here; the song left the songs folder)"
fi
if [ $STANDIN = 1 ]; then echo "mac-e2e: PASS, with a stand-in song (YouTube refused the runner)"; else echo "mac-e2e: PASS"; fi
