// Screenshots of every screen and state, from demo mode (made-up data).
//   npm run demo            (in another terminal; serves http://localhost:1430)
//   npm run shots -- <out folder> [name filter]
// Every state is taken at a narrow (940 × 620) and a wide (1600 × 960) window.
// Uses the Edge that ships with Windows, through playwright-core.
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const out = process.argv[2] ?? "screenshots/redesign/after";
const only = process.argv[3];
const BASE = process.env.DEMO_URL ?? "http://localhost:1430/";
const THEME = process.env.THEME ?? "dark";
mkdirSync(out, { recursive: true });

const SIZES = { narrow: { width: 940, height: 620 }, wide: { width: 1600, height: 960 } };

const nav = (name) => (page) => page.getByRole("button", { name, exact: true }).first().click();
const song = (page) => page.locator(".song-item:not(.head)").nth(1);
const play = async (page) => {
  await song(page).dblclick();
  await page.waitForTimeout(700);
};
const seq = (...fs) => async (page) => {
  for (const f of fs) {
    await f(page);
    await page.waitForTimeout(350);
  }
};

const SHOTS = [
  ["01-home", "full", "home"],
  ["02-add-empty", "fresh", "add"],
  ["03-add-pasted", "running", "add", async (page) => {
    await page.locator("textarea").fill(
      "https://open.spotify.com/album/4aawyAB9vmqN3uQ7FjRGTy\nhttps://open.spotify.com/track/0VjIjW4GlUZAMYd2vXMi3b?si=abc\nnot-a-link",
    );
  }],
  ["04-downloads-empty", "fresh", "downloads"],
  ["05-downloads-running", "running", "downloads"],
  ["06-downloads-finished", "finished", "downloads"],
  ["07-library-empty", "fresh", "library"],
  ["08-songs", "full", "library"],
  ["09-songs-list", "full", "library", (page) => page.getByRole("button", { name: "List", exact: true }).click()],
  ["10-songs-selected", "full", "library", (page) => song(page).click()],
  ["11-songs-playing", "full", "library", play],
  ["12-sort-open", "full", "library", (page) => page.getByLabel("Sort songs").click()],
  ["13-context-menu", "full", "library", (page) => song(page).click({ button: "right" })],
  ["14-delete-dialog", "full", "library", seq((p) => song(p).click({ button: "right" }), (p) => p.getByRole("menuitem", { name: /Move to the/ }).click())],
  ["15-albums", "full", "library", nav("Albums")],
  ["16-album-page", "full", "library", seq(nav("Albums"), (p) => p.locator(".group-item").first().click())],
  ["17-album-page-playing", "full", "library", seq(nav("Albums"), (p) => p.locator(".group-item").first().click(), play)],
  ["18-artists", "full", "library", nav("Artists")],
  ["19-artist-page", "full", "library", seq(nav("Artists"), (p) => p.locator(".group-item").first().click())],
  ["20-playlists", "full", "library", nav("Playlists")],
  ["21-now-playing", "full", "library", seq(play, (p) => p.getByRole("button", { name: "Open the player" }).click())],
  ["22-queue", "full", "library", seq(play, (p) => p.getByRole("button", { name: "Queue" }).click())],
  ["23-history", "full", "history"],
  ["24-history-empty", "fresh", "history"],
  ["25-tools", "full", "setup"],
  ["26-tools-installing", "installing", "setup"],
  ["27-settings", "full", "settings"],
  ["28-settings-format-open", "full", "settings", (page) => page.getByLabel(/format/i).first().click()],
  ["29-toast", "finished", "downloads", (page) => page.waitForTimeout(1200), "&toast=1"],
];

const browser = await chromium.launch({ channel: "msedge" });
for (const [name, demo, screen, act, extra = ""] of SHOTS) {
  for (const [sizeName, size] of Object.entries(SIZES)) {
    const file = `${name}-${sizeName}`;
    if (only && !file.includes(only)) continue;
    const ctx = await browser.newContext({ viewport: size, colorScheme: THEME, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    await page.goto(`${BASE}?demo=${demo}&screen=${screen}&theme=${THEME}${extra}`);
    await page.waitForTimeout(900);
    try {
      if (act) await act(page);
      await page.waitForTimeout(700);
    } catch (e) {
      console.warn(`${file}: action skipped (${e.message.split("\n")[0]})`);
    }
    await page.screenshot({ path: join(out, `${file}.png`) });
    console.log(`saved ${file}`);
    await ctx.close();
  }
}
await browser.close();
