// Frame-by-frame proof that tab switches, clicks and seeking are smooth.
//   npm run demo            (in another terminal; serves http://localhost:1430)
//   node scripts/motion-check.mjs <out folder>
// For each scenario it logs every animation frame inside the page (what is on
// screen, where it is) and records a filmstrip of the screen from Edge's own
// screencast. Writes <out>/motion.json and <out>/<scenario>.png filmstrips.
import { chromium } from "playwright-core";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const out = process.argv[2] ?? "screenshots/redesign/motion/after";
const BASE = process.env.DEMO_URL ?? "http://localhost:1430/";
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ channel: "msedge" });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: "dark", deviceScaleFactor: 1 });
const page = await ctx.newPage();
const cdp = await ctx.newCDPSession(page);

// Per-frame sampler, injected into the page. `probe` returns what one scenario watches.
const SAMPLER = `
window.__frames = [];
window.__probe = null;
(function loop() {
  if (window.__probe) window.__frames.push({ t: performance.now(), ...window.__probe() });
  requestAnimationFrame(loop);
})();`;

let frames = [];
cdp.on("Page.screencastFrame", async (f) => {
  frames.push({ t: f.metadata.timestamp, data: f.data });
  await cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
});

async function record(name, probe, act, ms = 700) {
  frames = [];
  await page.evaluate(`window.__frames = []; window.__probe = ${probe};`);
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 70, maxWidth: 640, everyNthFrame: 1 });
  await page.waitForTimeout(120);
  await act();
  await page.waitForTimeout(ms);
  await cdp.send("Page.stopScreencast");
  const log = await page.evaluate("(() => { window.__probe = null; return window.__frames; })()");
  await filmstrip(name, frames);
  return log;
}

/** Up to 12 screencast frames, evenly spread, in a 4 × 3 sheet. */
async function filmstrip(name, all) {
  if (all.length === 0) return;
  const pick = all.length <= 12 ? all : Array.from({ length: 12 }, (_, i) => all[Math.round((i * (all.length - 1)) / 11)]);
  const t0 = all[0].t;
  const sheet = await ctx.newPage();
  await sheet.setViewportSize({ width: 4 * 330 + 10, height: 3 * 236 + 10 });
  await sheet.setContent(`<body style="margin:0;background:#111;display:grid;grid-template-columns:repeat(4,320px);gap:10px;padding:10px;font:12px Segoe UI;color:#bbb">
    ${pick.map((f) => `<div><img src="data:image/jpeg;base64,${f.data}" style="width:320px;display:block;border-radius:4px"><div>+${Math.round((f.t - t0) * 1000)} ms</div></div>`).join("")}</body>`);
  await sheet.waitForTimeout(200);
  await sheet.screenshot({ path: join(out, `${name}.png`) });
  await sheet.close();
}

const results = {};
const go = async (q) => {
  await page.goto(`${BASE}?demo=full&theme=dark&${q}`);
  await page.addScriptTag({ content: SAMPLER });
  await page.waitForTimeout(1200);
};

// ── A. Tab switches: blank frames, pictures that flash, a title that moves ──
const TAB_PROBE = `() => {
  const main = document.querySelector("main");
  const covers = [...main.querySelectorAll(".cover")];
  const h1 = main.querySelector("h1");
  let o = 1;
  for (let e = h1; e && e !== main; e = e.parentElement) o *= Number(getComputedStyle(e).opacity);
  return { covers: covers.length, imgs: covers.filter((c) => c.querySelector("img")).length, title: h1?.textContent ?? null, x: h1 ? Math.round(h1.getBoundingClientRect().left) : null, opacity: h1 ? Math.round(o * 100) / 100 : 0 };
}`;
function tabStats(log) {
  const last = log[log.length - 1] ?? {};
  return {
    frames: log.length,
    blankFrames: log.filter((f) => f.title === null || f.opacity < 0.2).length,
    pictureFlashFrames: log.filter((f) => f.title === last.title && f.covers > 0 && f.imgs < last.imgs).length,
    titleXPositions: [...new Set(log.filter((f) => f.x !== null).map((f) => f.x))],
    lowestOpacity: Math.min(...log.map((f) => f.opacity)),
  };
}
const nav = (name) => () => page.getByRole("button", { name, exact: true }).first().click();
await go("screen=library");
for (const [from, to] of [["Songs", "Albums"], ["Albums", "Artists"], ["Artists", "Playlists"], ["Playlists", "Home"], ["Home", "Downloads"], ["Downloads", "Songs"]]) {
  results[`tab ${from} → ${to}`] = tabStats(await record(`tab-${from}-${to}`.toLowerCase(), TAB_PROBE, nav(to)));
}

// ── B. Clicking a song: nothing may grow, shrink or move ──
const RECT_PROBE = (sel) => `() => {
  const r = document.querySelectorAll(${JSON.stringify(sel)});
  const a = r[1]?.getBoundingClientRect(), b = r[0]?.getBoundingClientRect();
  return a && b ? { ax: a.x, aw: a.width, bx: b.x, bw: b.width } : {};
}`;
function rectStats(log) {
  const span = (k) => {
    const v = log.map((f) => f[k]).filter((x) => x !== undefined);
    return v.length ? Math.round((Math.max(...v) - Math.min(...v)) * 10) / 10 : null;
  };
  return { frames: log.length, clickedMovedPx: span("ax"), clickedResizedPx: span("aw"), neighbourMovedPx: span("bx"), neighbourResizedPx: span("bw") };
}
await go("screen=library");
await page.evaluate(() => localStorage.setItem("spout.libraryView", "grid"));
await go("screen=library");
results["click a song tile (Songs)"] = rectStats(
  await record("click-song-tile", RECT_PROBE(".song-item:not(.head)"), () => page.locator(".song-item:not(.head)").nth(1).click(), 900),
);
await nav("Albums")();
await page.waitForTimeout(500);
await page.locator(".group-item").first().click();
await page.waitForTimeout(600);
results["click a song on an album page"] = rectStats(
  await record("click-album-song", RECT_PROBE(".song-item:not(.head)"), () => page.locator(".song-item:not(.head)").nth(1).click(), 900),
);
results["press an album tile"] = rectStats(
  await record(
    "press-album-tile",
    RECT_PROBE(".group-item"),
    async () => {
      await nav("Albums")();
      await page.waitForTimeout(400);
      const box = await page.locator(".group-item").nth(1).boundingBox();
      await page.mouse.move(box.x + 40, box.y + 40);
      await page.mouse.down();
      await page.waitForTimeout(250);
    },
    300,
  ),
);
await page.mouse.up();

// ── C. Seeking: the bar must go to the click and stay there ──
await go("screen=library");
await page.locator(".song-item:not(.head)").nth(1).dblclick();
await page.waitForTimeout(1500);
const SEEK_PROBE = `() => {
  const bar = document.querySelector(".player-bar");
  const t = bar.querySelector(".track") ?? bar.querySelector("input.seek");
  const shown = parseFloat(getComputedStyle(t).getPropertyValue(t.matches(".track") ? "--at" : "--fill-to")) / 100;
  const s = JSON.parse(window.SpoutPlayer.state());
  return { shown, actual: s.duration ? s.position / s.duration : 0 };
}`;
const seekBox = await page.locator(".player-bar .track, .player-bar input.seek").first().boundingBox();
const seekLog = await record(
  "seek",
  SEEK_PROBE,
  () => page.mouse.click(seekBox.x + seekBox.width * 0.75, seekBox.y + seekBox.height / 2),
  1500,
);
const afterClick = seekLog.filter((f) => f.shown > 0.5);
const firstAt = seekLog.findIndex((f) => f.shown > 0.7);
results["seek to 75 %"] = {
  frames: seekLog.length,
  framesUntilBarAtTarget: firstAt,
  jumpBackFramesAfterReachingTarget: firstAt < 0 ? null : seekLog.slice(firstAt).filter((f) => f.shown < 0.7).length,
  playbackReachedTarget: seekLog.some((f) => f.actual > 0.7),
  barSteps: new Set(afterClick.map((f) => f.shown.toFixed(5))).size,
};
// Smoothness while simply playing: how many different places the bar is drawn in one second.
const playLog = await record("playing", SEEK_PROBE, async () => {}, 1000);
results["playing for 1 s"] = { frames: playLog.length, distinctBarPositions: new Set(playLog.map((f) => f.shown.toFixed(5))).size };

writeFileSync(join(out, "motion.json"), JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, null, 2));
await browser.close();
