// Drives the real Spout.app on the macOS CI runner. mac-e2e.sh puts
// `const PHASE = "first" | "second";` in front of this file and starts the app
// with SPOUT_E2E pointing at it; the app evaluates it in its window. Every
// step is reported through the e2e_log command: "SHOT <name>" asks the shell
// for a screenshot, "FAIL <why>" ends the run, "DONE" closes the app.
(async () => {
  const LINK = "https://open.spotify.com/track/3tyPOhuVnt5zd5kGfxbCyL";
  const call = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
  const log = (line) => call("e2e_log", { line: String(line) }).catch(() => {});
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // The spotDL log goes into the CI log first, so a failure explains itself.
  const dumpLog = async () => {
    for (const l of await call("get_log").catch(() => [])) await log(`LOG ${l.level}: ${l.text}`);
  };
  const fail = async (why) => {
    await dumpLog();
    await log(`FAIL ${why}`);
    throw Object.assign(new Error(why), { reported: true });
  };
  const until = async (what, fn, secs) => {
    const end = Date.now() + secs * 1000;
    for (;;) {
      try {
        const v = await fn();
        if (v) return v;
      } catch (e) {
        if (e?.reported) throw e; // a real failure, not "not there yet"
      }
      if (Date.now() > end) return fail(`timed out after ${secs}s waiting for ${what}`);
      await sleep(1000);
    }
  };
  const shot = async (name) => {
    await sleep(800);
    await log(`SHOT ${name}`);
    await sleep(2500);
  };
  const visible = (e) => e.getClientRects().length > 0;
  const button = (text) =>
    [...document.querySelectorAll("button,[role=menuitem]")]
      .filter(visible)
      // Sidebar buttons may carry a count; their tooltip is "Label (⌘1)".
      // Menu items also hold their shortcut hint ("⌘⌫") in a span of its own.
      .find(
        (b) =>
          b.textContent.trim() === text ||
          b.getAttribute("aria-label") === text ||
          b.title.startsWith(`${text} (`) ||
          [...b.querySelectorAll("span")].some((sp) => sp.textContent.trim() === text),
      );
  const click = async (text) => {
    (await until(`a "${text}" button`, () => button(text), 30)).click();
    await sleep(800);
  };
  const row = () => until("a song in the Library", () => document.querySelector("[role=option][data-key]"), 30);
  const menu = async (item) => {
    const r = await row();
    const box = r.getBoundingClientRect();
    r.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: box.x + 40, clientY: box.y + 10 }));
    await sleep(500);
    await click(item);
  };
  const songs = () => call("music_library");
  let standIn = false;
  const deps = () => call("deps_status");

  try {
    await until("the app to start", () => document.querySelectorAll("nav button").length > 3, 60);
    await log(`START ${PHASE} ${navigator.userAgent}`);

    if (PHASE === "first") {
      await shot("01-first-launch");
      // A first launch installs uv, Python + spotDL and ffmpeg on its own.
      const ready = await until("the tools to install", async () => {
        // Deno does not hold "ready", but the first launch must install it too.
        const d = await deps();
        return d.ready && !d.running && d.items.find((i) => i.id === "deno")?.installed ? d : null;
      }, 1500);
      await log(`TOOLS ${ready.items.map((i) => `${i.id}=${i.version}`).join(" ")} in ${ready.folder}`);
      await click("Tools");
      await shot("02-tools-ready");

      await click("Add");
      const box = await until("the link box", () => document.querySelector("textarea"), 10);
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(box, LINK);
      box.dispatchEvent(new Event("input", { bubbles: true }));
      await shot("03-add-link");
      await click("Add to queue");
      await click("Downloads");
      const song = await until(
        "the MP3 in the songs folder",
        async () => {
          const failed = (await call("get_queue")).find((j) => /failed/i.test(String(j.status)));
          if (failed && !standIn) {
            // YouTube refuses GitHub's runners ("Sign in to confirm you're not a
            // bot"). If spotDL got as far as the YouTube Music match, the shell
            // puts a labelled stand-in MP3 in place so the rest is still tested.
            const lines = (await call("get_log")).map((l) => l.text);
            if (!lines.some((t) => t.includes("Getting audio meta"))) await fail(`the download failed: ${failed.error ?? ""}`);
            await dumpLog();
            await log("STANDIN");
            standIn = true;
          }
          return (await songs()).find((s) => s.path.endsWith(".mp3"));
        },
        900,
      );
      await log(`DOWNLOADED ${song.path}`);
      // The Library reloads when a download lands; a stand-in came from outside.
      if (standIn) await call("plugin:event|emit", { event: "history-changed", payload: null });
      await shot("04-downloads");

      await click("Library");
      const r = await row();
      await shot("05-library");
      r.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      const st = await until(
        "the song to play for 3 s",
        () => {
          const s = JSON.parse(window.SpoutPlayer.state());
          return s.playing && s.position > 3000 ? s : null;
        },
        60,
      );
      await log(`PLAYED ${st.position} ms of ${st.duration} ms`);
      const ms = navigator.mediaSession;
      await log(
        `MEDIASESSION ${ms ? "yes" : "no"} title=${ms?.metadata?.title ?? ""} artist=${ms?.metadata?.artist ?? ""} state=${ms?.playbackState ?? ""} artwork=${ms?.metadata?.artwork?.length ?? 0}`,
      );
      await shot("06-playing");
      window.SpoutPlayer.pause();

      await menu("Show in folder");
      await log("REVEALED");
      await shot("07-show-in-folder");
    } else {
      const first = await deps();
      await log(`READY_AT_START ${first.ready}`);
      if (!first.ready) await fail("the tools were not ready after a restart");
      // mac-e2e.sh made the installed ffmpeg and Deno look old: the daily check must update them.
      const updated = await until(
        "the automatic update",
        async () => {
          const d = await deps();
          const ok = (id) => {
            const v = d.items.find((i) => i.id === id)?.version;
            return v && v !== "1.0";
          };
          return ok("ffmpeg") && ok("deno") && d.last_check && !d.last_check.startsWith("2000") ? d : null;
        },
        900,
      );
      await log(`UPDATED ${updated.items.map((i) => `${i.id}=${i.version}`).join(" ")} error=${updated.last_error ?? ""}`);
      await click("Library");
      await row();
      await shot("08-reopened-library");
      const before = (await songs()).length;
      await menu("Move to the Trash");
      await shot("09-trash-dialog");
      await click("Move to the Trash");
      await until("the song to leave the Library", async () => (await songs()).length < before, 30);
      await log("TRASHED");
      await shot("10-after-trash");
    }
    await log("DONE");
  } catch (e) {
    if (!e?.reported) await log(`FAIL ${e?.message ?? e}`);
  }
})();
