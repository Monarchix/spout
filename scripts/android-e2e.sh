#!/usr/bin/env bash
# End-to-end check of the Android build on a running emulator or phone:
# share a Spotify link to Spout, wait for the MP3 in Music/Spout, check its
# tags and the History entry. Needs adb and ffprobe on PATH (or FFPROBE=...).
#
#   scripts/android-e2e.sh path/to/app.apk [spotify-track-link]
set -euo pipefail
export MSYS_NO_PATHCONV=1

APK=${1:?usage: android-e2e.sh app.apk [spotify-track-link]}
LINK=${2:-https://open.spotify.com/track/3tyPOhuVnt5zd5kGfxbCyL}
PKG=com.spout.spotdl
WANT="/sdcard/Music/Spout/Rihanna/Where Have You Been.mp3"
[ "$#" -ge 2 ] && WANT="" # another link: any new MP3 counts

fail() { echo "FAIL: $*" >&2; exit 1; }
# History lives in app storage: readable only on a debug build.
in_history() {
  adb shell run-as $PKG true 2>/dev/null || return 0
  adb shell run-as $PKG cat files/history.json | grep -q "$(basename "$file" .mp3)"
}

adb install -r "$APK" >/dev/null
adb shell rm -f "'$WANT'" 2>/dev/null || true
before=$(adb shell "find /sdcard/Music/Spout -name '*.mp3' ! -name '.*' 2>/dev/null | wc -l")
adb shell am start -n $PKG/.MainActivity >/dev/null
sleep 3
adb shell am start -a android.intent.action.SEND -t text/plain \
  --es android.intent.extra.TEXT "$LINK" -n $PKG/.MainActivity >/dev/null 2>&1

# First start unpacks the built-in tools (~30 s), then the song downloads.
for _ in $(seq 1 60); do
  if [ -n "$WANT" ]; then
    adb shell "[ -f '$WANT' ]" && break
  else
    now=$(adb shell "find /sdcard/Music/Spout -name '*.mp3' ! -name '.*' | wc -l")
    [ "$now" -gt "$before" ] && break
  fi
  sleep 5
done
file=${WANT:-$(adb shell "ls -t \$(find /sdcard/Music/Spout -name '*.mp3' ! -name '.*') | head -1")}
adb shell "[ -f '$file' ]" || fail "no MP3 after 5 minutes"
# The file appears while it is still written: wait until it stops growing
# and the song is in History.
size=-1
for _ in $(seq 1 60); do
  sleep 5
  now=$(adb shell "stat -c %s '$file'")
  [ "$now" = "$size" ] && in_history && break
  size=$now
done

tmp=$(mktemp -d ./.e2e.XXXXXX) # relative: works for adb on Windows too
trap 'rm -rf "$tmp"' EXIT
adb pull "$file" "$tmp/song.mp3" >/dev/null
tags=$("${FFPROBE:-ffprobe}" -v error -show_entries format_tags=title,artist,album -of default=nw=1 "$tmp/song.mp3")
rm -rf "$tmp"
echo "$tags" | grep -q '^TAG:title=.' || fail "no title tag: $tags"
echo "$tags" | grep -q '^TAG:artist=.' || fail "no artist tag: $tags"

in_history || fail "not in History"
adb shell run-as $PKG true 2>/dev/null || echo "(release build: History not checked)"
echo "PASS: $file"
echo "$tags"
