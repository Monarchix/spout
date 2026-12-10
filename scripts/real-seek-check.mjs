// Seek check against the real Windows app (not demo mode).
// Start spout.exe with WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9333,
// then: node scripts/real-seek-check.mjs <out folder>. It plays the first song and seeks.
import { chromium } from "playwright-core";
const out = process.argv[2];
const b = await chromium.connectOverCDP("http://127.0.0.1:9333");
const page = b.contexts()[0].pages()[0];
console.log("viewport", await page.evaluate(() => [innerWidth, innerHeight]));
await page.getByRole("button", { name: "Songs", exact: true }).click();
await page.waitForTimeout(1500);
await page.locator(".song-item:not(.head)").first().dblclick();
await page.waitForTimeout(2500);
const st = () => page.evaluate(() => JSON.parse(window.SpoutPlayer.state()));
console.log("playing", (await st()).position, (await st()).duration, (await st()).playing);
await page.screenshot({ path: `${out}/real-playing.png` });
const box = await page.locator(".player-bar .track").first().boundingBox();
await page.evaluate(() => {
  window.__f = [];
  (function loop() { const t = document.querySelector(".player-bar .track"); const s = JSON.parse(window.SpoutPlayer.state());
    window.__f.push({ t: performance.now(), shown: parseFloat(getComputedStyle(t).getPropertyValue("--at")) / 100, actual: s.duration ? s.position / s.duration : 0, playing: s.playing });
    if (window.__f.length < 150) requestAnimationFrame(loop); })();
});
await page.mouse.click(box.x + box.width * 0.6, box.y + box.height / 2);
await page.waitForTimeout(2600);
const f = await page.evaluate(() => window.__f);
const at = f.findIndex((x) => x.shown > 0.55);
console.log("frames", f.length, "bar at target after frame", at, "jump-backs", f.slice(at).filter((x) => x.shown < 0.55).length,
  "audio at target", f.some((x) => x.actual > 0.55), "still playing", f[f.length - 1].playing,
  "final shown", f[f.length - 1].shown.toFixed(3), "actual", f[f.length - 1].actual.toFixed(3));
// A drag released outside the bar.
await page.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2);
await page.mouse.down();
await page.mouse.move(box.x + box.width * 0.2, box.y - 120, { steps: 5 });
await page.mouse.up();
await page.waitForTimeout(800);
const s2 = await st();
console.log("drag released outside: actual", (s2.position / s2.duration).toFixed(3));
await page.screenshot({ path: `${out}/real-after-seek.png` });
await b.close();
