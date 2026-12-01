// Screenshots of every screen and state, from demo mode (made-up data).
//   npm run demo            (in another terminal; serves http://localhost:1430)
//   npm run shots -- <out folder> [name filter]
// Uses the Edge that ships with Windows, through playwright-core.
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const out = process.argv[2] ?? "screenshots/after";
const only = process.argv[3];
const BASE = process.env.DEMO_URL ?? "http://localhost:1430/";
mkdirSync(out, { recursive: true });

const N = { width: 1280, height: 820 };
const NARROW = { width: 940, height: 600 };
const WIDE = { width: 1680, height: 1000 };

const click = (re) => async (page) => page.getByRole("button", { name: re }).first().click();
const SHOTS = [
  ["01-add-empty", "fresh", "add"],
  ["02-add-pasted", "running", "add", N, "light", async (page) => {
    await page.locator("textarea").fill(
      "https://open.spotify.com/album/4aawyAB9vmqN3uQ7FjRGTy\nhttps://open.spotify.com/track/0VjIjW4GlUZAMYd2vXMi3b?si=abc\nhttps://open.spotify.com/playlist/37i9dQZF1DX0XUsuxWHRQd\nnot-a-link",
    );
  }],
  ["03-downloads-empty", "fresh", "downloads"],
  ["04-downloads-running", "running", "downloads"],
  ["05-downloads-running-log", "running", "downloads", N, "light", click(/log/i)],
  ["06-downloads-finished", "finished", "downloads"],
  ["07-downloads-toast", "finished", "downloads", N, "light", async (page) => page.waitForTimeout(1200), "&toast=1"],
  ["08-library-empty", "fresh", "library"],
  ["09-library-full", "full", "library"],
  ["10-library-confirm-delete", "full", "library", N, "light", async (page) => {
    await page.getByTitle(/^Delete|Move to the Recycle Bin/).first().click();
  }],
  ["11-history-empty", "fresh", "history"],
  ["12-history-full", "full", "history"],
  ["13-history-confirm-clear", "full", "history", N, "light", click(/^Clear history/)],
  ["14-setup-installing", "installing", "setup"],
  ["15-setup-ready", "full", "setup"],
  ["16-settings-top", "full", "settings"],
  ["17-settings-all", "full", "settings", { width: 1280, height: 2300 }],
  ["18-settings-unsaved", "full", "settings", N, "light", async (page) => {
    await page.locator("select").first().selectOption("flac");
  }],
  ["20-dark-add", "running", "add", N, "dark"],
  ["21-dark-downloads-running", "running", "downloads", N, "dark"],
  ["22-dark-library", "full", "library", N, "dark"],
  ["23-dark-settings", "full", "settings", N, "dark"],
  ["24-dark-setup-installing", "installing", "setup", N, "dark"],
  ["30-narrow-downloads", "running", "downloads", NARROW],
  ["31-narrow-library", "full", "library", NARROW],
  ["32-narrow-history", "full", "history", NARROW],
  ["33-wide-downloads", "running", "downloads", WIDE],
  ["34-wide-library", "full", "library", WIDE],
];

const browser = await chromium.launch({ channel: "msedge" });
for (const [name, demo, screen, size = N, theme = "light", act, extra = ""] of SHOTS) {
  if (only && !name.includes(only)) continue;
  const ctx = await browser.newContext({ viewport: size, colorScheme: theme, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.goto(`${BASE}?demo=${demo}&screen=${screen}&theme=${theme}${extra}`);
  await page.waitForTimeout(900);
  try {
    if (act) await act(page);
    await page.waitForTimeout(600);
  } catch (e) {
    console.warn(`${name}: action skipped (${e.message.split("\n")[0]})`);
  }
  await page.screenshot({ path: join(out, `${name}.png`) });
  console.log(`saved ${name}`);
  await ctx.close();
}
await browser.close();
