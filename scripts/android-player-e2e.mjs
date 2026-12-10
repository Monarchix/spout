// End-to-end check of the phone's player and library on a debug build:
// play, background, screen off + media keys (what the lock screen and a
// headset send), playlist create / reorder / .m3u, and Move to the trash.
// Drives the page through the WebView's DevTools socket.
//
//   ANDROID_SERIAL=emulator-5554 node scripts/android-player-e2e.mjs
// Needs at least three songs in Music/Spout, one of them downloaded by this
// install (scripts/android-e2e.sh), so the trash step may delete it.
import { execFileSync } from "node:child_process";

const PKG = "com.spout.spotdl";
const PORT = 9333;
const LIST = "E2E Mix";
const adb = (...a) =>
  execFileSync("adb", a, { encoding: "utf8", env: { ...process.env, MSYS_NO_PATHCONV: "1" } }).trim();
const sh = (cmd) => adb("shell", cmd);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
};

// ── DevTools ───────────────────────────────────────────────────────────────
sh(`am start -n ${PKG}/.MainActivity`);
await sleep(3000);
const pid = sh(`pidof ${PKG}`);
adb("forward", `tcp:${PORT}`, `localabstract:webview_devtools_remote_${pid}`);
const pages = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
const ws = new WebSocket(pages.find((p) => p.type === "page").webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let seq = 0;
const pending = new Map();
ws.addEventListener("message", (m) => {
  const msg = JSON.parse(m.data);
  pending.get(msg.id)?.(msg);
  pending.delete(msg.id);
});
const cdp = (method, params = {}) =>
  new Promise((resolve) => {
    const id = ++seq;
    pending.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params }));
  });
async function js(expr) {
  const r = await cdp("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? expr);
  return r.result?.result?.value;
}

// Page helpers: find a control by its accessible name or its words.
// A cold start takes a few seconds (and a reload) before the first screen.
for (let t = 0; t < 80; t++) {
  const ready = await js(`document.querySelectorAll("nav button").length > 3`).catch(() => false);
  if (ready) break;
  await sleep(250);
}
// The newest open sheet or the player covers the rest: look there first.
await js(`window.__find = (t) => [...([...document.querySelectorAll('.sheet,.now-playing')].pop() ?? document).querySelectorAll('button,[role=button],[role=tab]')]
  .filter((e) => e.offsetParent !== null)
  .reduce((best, e) => best ?? (e.getAttribute('aria-label') === t || e.textContent.trim() === t ? e : null), null)
  ?? [...([...document.querySelectorAll('.sheet,.now-playing')].pop() ?? document).querySelectorAll('button,[role=button]')]
    .filter((e) => e.offsetParent !== null && !e.getAttribute('aria-label')?.startsWith('More for'))
    .find((e) => e.textContent.includes(t));
  window.__state = () => JSON.parse(window.SpoutPlayer.state()); true`);
// Real taps (trusted input), at the control's centre.
const centre = (t) =>
  js(`(() => { const e = window.__find(${JSON.stringify(t)}); if (!e) return null; e.scrollIntoView({ block: "center" });
    const r = e.getBoundingClientRect(); return [r.x + Math.min(r.width / 2, 40), r.y + r.height / 2] })()`);
const tap = async (t, holdMs = 60) => {
  const at = await centre(t);
  if (!at) throw new Error(`nothing called "${t}" on screen`);
  const [x, y] = at;
  await cdp("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  await sleep(holdMs);
  await cdp("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await sleep(900); // sheets slide in; a second tap too soon reads as a double tap
};
const click = (t) => tap(t);
const hold = (t) => tap(t, 700);
const state = () => js("window.__state()");
const until = async (what, f, ms = 10000) => {
  for (let t = 0; t < ms; t += 250) {
    if (await f()) return true;
    await sleep(250);
  }
  return false;
};
const session = () => sh("dumpsys media_session");
// Where Android's session says the song is now (Spout's own state rests while it is in the background).
const sessionPosition = () => {
  const m = /state=PlaybackState \{state=[^,]+, position=(\d+),[^}]*?speed=([\d.]+), updated=(\d+)/.exec(session());
  if (!m) return -1;
  const now = parseFloat(sh("cat /proc/uptime").split(" ")[0]) * 1000;
  return Number(m[1]) + (now - Number(m[3])) * Number(m[2]);
};
const sessionPlaying = () => /state=PLAYING|state=3[,)]/.test(session());

// ── Library and play ───────────────────────────────────────────────────────
await click("Library");
await click("Songs");
const titles = await js(`[...document.querySelectorAll('.song-row .t-label')].map((e) => e.textContent)`);
check(titles.length >= 3, `library lists the songs (${titles.length})`);
check(
  await until("cover", () => js(`!!document.querySelector('.song-row .cover img[src^="blob:"]')`)),
  "cover art shows in the rows",
);

await click(titles[0]);
check(await until("playing", async () => (await state()).playing), `tapping a song plays it (${titles[0]})`);
check(await until("session", async () => sessionPlaying()), "Android's media session says playing");
check(sh("dumpsys notification --noredact").includes(PKG), "the media notification is up");

// ── Background and screen off ──────────────────────────────────────────────
const p0 = sessionPosition();
sh("input keyevent KEYCODE_HOME");
await sleep(4000);
check(sessionPlaying(), "keeps playing in the background");
sh("input keyevent KEYCODE_SLEEP");
await sleep(4000);
check(sessionPlaying(), "keeps playing with the screen off");
check(sessionPosition() > p0 + 3000, "position moved on while away");

// What the lock screen and a headset send: media buttons, to the active session.
sh("cmd media_session dispatch pause");
check(await until("paused", async () => !(await state()).playing), "media key pauses (screen off)");
sh("cmd media_session dispatch play");
check(await until("play", async () => (await state()).playing), "media key plays again");
const i0 = (await state()).index;
sh("cmd media_session dispatch next");
check(await until("next", async () => (await state()).index !== i0), "media key skips to the next song");
sh("input keyevent KEYCODE_WAKEUP");
sh("wm dismiss-keyguard");
sh(`am start -n ${PKG}/.MainActivity`);
await sleep(1500);

// ── Mini player and now playing ────────────────────────────────────────────
await click("Open the player");
check(await js(`!!document.querySelector('.now-playing')`), "the now-playing screen opens");
await click("Pause");
check(await until("paused", async () => !(await state()).playing), "Pause on the now-playing screen");
sh("input keyevent KEYCODE_BACK");
await sleep(800);
check(await js(`!document.querySelector('.now-playing')`), "Back closes the player, not the app");
check(
  sh(`dumpsys activity activities | grep -E "topResumedActivity|mResumedActivity"`).includes(PKG),
  "Spout is still in front",
);

// ── Playlist: create, reorder, .m3u ────────────────────────────────────────
sh(`rm -f '/sdcard/Music/Spout/Playlists/${LIST}.m3u'`);
const selectedNow = () =>
  js(`[...document.querySelectorAll('.song-row[aria-pressed=true] .t-label')].map((e) => e.textContent)`);
await hold(titles[0]);
await click(titles[1]);
await click(titles[2]);
check(
  (await js(`document.querySelectorAll('.song-row[aria-pressed=true]').length`)) === 3,
  "hold, then taps, select three songs",
);
await click("Actions for the selection");
await click("Add to playlist");
await js(`(() => { const i = document.querySelector('input[aria-label="New playlist name"]');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(LIST)});
  i.dispatchEvent(new Event('input', { bubbles: true })) })()`);
await click("Create");
await sleep(800);
const m3u = () =>
  sh(`cat '/sdcard/Music/Spout/Playlists/${LIST}.m3u' 2>/dev/null || true`)
    .split(/\r?\n/)
    .filter((l) => l && !l.startsWith("#"));
const before = m3u();
check(
  before.length === 3 && before.every((l) => l.startsWith("../")),
  `playlist saved as ${LIST}.m3u with 3 relative paths`,
);

await click("Playlists");
await click(LIST);
await click("Edit the playlist");
const grips = await js(
  `[...document.querySelectorAll('[aria-label="Drag to reorder"]')].map((e) => { const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] })`,
);
const [[x, y0], , [, y2]] = grips;
await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x, y: y0, button: "left", clickCount: 1 });
for (let k = 1; k <= 12; k++) {
  await cdp("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x,
    y: y0 + ((y2 + 20 - y0) * k) / 12,
    button: "left",
    buttons: 1,
  });
  await sleep(30);
}
await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x, y: y2 + 20, button: "left", clickCount: 1 });
await sleep(1200);
const after = m3u();
check(
  after.length === 3 && after[2] === before[0] && after[0] === before[1],
  "dragging the first song to the end is saved in the .m3u",
);
await click("Done editing");
sh("input keyevent KEYCODE_BACK");
await sleep(500);

// ── Move to the trash (a song this install downloaded) ─────────────────────
const own = "Where Have You Been";
await click("Songs");
if (await js(`!!window.__find(${JSON.stringify(own)})`)) {
  await click(`More for ${own}`);
  await click("Move to the trash");
  await js(
    `[...document.querySelectorAll('.sheet button')].find((b) => b.textContent.trim() === 'Move to the trash').click()`,
  );
  await sleep(1500);
  const left = sh(`ls -a /sdcard/Music/Spout/Rihanna/`);
  check(
    !left.split(/\r?\n/).includes(`${own}.mp3`) && left.includes(".trashed-"),
    "Move to the trash renames the file into Android's trash",
  );
  check(!(await js(`!!window.__find(${JSON.stringify(own)})`)), "the song leaves the library list");
} else {
  check(false, `"${own}" not in the library: run scripts/android-e2e.sh first`);
}

ws.close();
adb("forward", "--remove", `tcp:${PORT}`);
console.log(failures ? `${failures} FAILED` : "PASS");
process.exit(failures ? 1 : 0);
