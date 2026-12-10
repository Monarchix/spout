/**
 * The Windows player: the same `window.SpoutPlayer` bridge Android gets from
 * Kotlin (see player.ts), made here from one HTML5 <audio>. The Media Session
 * API hands it to Windows, so the media keys and the media overlay drive it.
 *
 * Imported for its side effect before anything imports player.ts.
 */
import { convertFileSrc } from "@tauri-apps/api/core";
import { isAndroid } from "./platform.ts";

type Item = { path: string; title: string; artist: string; album: string };

/** Play order: queue indexes, shuffled or not. `current` stays where it is. */
export function makeOrder(n: number, shuffle: boolean, current: number, rand = Math.random): number[] {
  const all = [...Array(n).keys()];
  if (!shuffle) return all;
  const rest = all.filter((i) => i !== current);
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  return current >= 0 && current < n ? [current, ...rest] : rest;
}

/** The entry after (+1) or before (-1) `current` in `order`, or undefined past an end. */
export function neighbour<T>(order: T[], current: T, dir: 1 | -1, wrap: boolean): T | undefined {
  if (order.length === 0) return undefined;
  let at = order.indexOf(current) + dir;
  if (at < 0 || at >= order.length) {
    if (!wrap) return undefined;
    at = (at + order.length) % order.length;
  }
  return order[at];
}

export function createDesktopPlayer(audio: HTMLAudioElement = new Audio(), src = convertFileSrc) {
  let queue: Item[] = [];
  // The songs themselves in play order, so queue edits never reshuffle it.
  let order: Item[] = [];
  let index = -1;
  let shuffle = localStorage.getItem("spout.shuffle") === "1";
  let repeat = (Number(localStorage.getItem("spout.repeat")) || 0) as 0 | 1 | 2;
  let queueVersion = 0;
  let wantsToPlay = false;
  let error = "";
  let failures = 0; // songs in a row that would not play
  const ms = "mediaSession" in navigator ? navigator.mediaSession : null;
  audio.preload = "auto";
  audio.volume = Number(localStorage.getItem("spout.volume") ?? 0.8);

  /** A fresh play order (new queue, shuffle toggled). */
  const reorder = () => {
    queueVersion++;
    order = makeOrder(queue.length, shuffle, index).map((i) => queue[i]);
  };
  /** After a queue edit: unshuffled order is the queue; shuffled order was already patched. */
  const changed = () => {
    queueVersion++;
    if (!shuffle) order = [...queue];
  };

  const load = (i: number, play: boolean) => {
    const item = queue[i];
    if (!item) return;
    index = i;
    wantsToPlay = play;
    audio.src = src(item.path);
    if (ms) {
      ms.metadata = new MediaMetadata({ title: item.title, artist: item.artist.replace(/\s*[/;]\s*/g, ", "), album: item.album });
      // The cover arrives later, if the file has one (player.ts's caller sets it).
      artworkFor?.(item.path).then((url) => {
        if (url && queue[index]?.path === item.path && ms.metadata)
          ms.metadata.artwork = [{ src: url, sizes: "512x512", type: "image/jpeg" }];
      });
    }
    if (play) void audio.play().catch(() => {});
  };

  const stop = () => {
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    index = -1;
    wantsToPlay = false;
    if (ms) {
      ms.metadata = null;
      ms.playbackState = "none";
    }
  };

  /** dir +1 at a song's end obeys repeat; the Next button always moves on. */
  const go = (dir: 1 | -1, atEnd: boolean) => {
    if (atEnd && repeat === 1) return load(index, true);
    // Previous a few seconds in restarts the song, as every player does.
    if (dir === -1 && audio.currentTime > 3) {
      audio.currentTime = 0;
      return;
    }
    const next = queue.indexOf(neighbour(order, queue[index], dir, !atEnd || repeat === 2)!);
    if (next < 0) {
      audio.pause();
      audio.currentTime = 0;
      wantsToPlay = false;
      return;
    }
    load(next, true);
  };

  audio.addEventListener("ended", () => go(1, true));
  audio.addEventListener("error", () => {
    if (!audio.getAttribute("src")) return;
    error = "This song could not be played. The file may be damaged or gone.";
    const failed = index;
    // One full pass of failures stops the skipping, so a dead queue does not loop forever.
    const moveOn = wantsToPlay && repeat !== 1 && ++failures < queue.length;
    wantsToPlay = false;
    // One bad file should not end the evening: say so, then play the next one.
    if (moveOn) setTimeout(() => index === failed && error && go(1, true), 1500);
  });
  const position = () => {
    if (!ms || !Number.isFinite(audio.duration) || audio.duration <= 0) return;
    ms.setPositionState({ duration: audio.duration, position: Math.min(audio.currentTime, audio.duration), playbackRate: 1 });
  };
  audio.addEventListener("loadedmetadata", position);
  audio.addEventListener("loadedmetadata", () => (failures = 0)); // "play" fires even for a file that then fails
  audio.addEventListener("seeked", position);
  audio.addEventListener("play", () => {
    wantsToPlay = true;
    error = "";
    if (ms) ms.playbackState = "playing";
  });
  audio.addEventListener("pause", () => {
    if (!audio.ended) wantsToPlay = false;
    if (ms) ms.playbackState = "paused";
  });

  const bridge = {
    state: () =>
      JSON.stringify({
        index,
        path: queue[index]?.path ?? "",
        playing: !audio.paused && !audio.ended,
        wantsToPlay,
        buffering: wantsToPlay && audio.readyState < 3,
        position: Math.round(audio.currentTime * 1000),
        duration: Number.isFinite(audio.duration) ? Math.round(audio.duration * 1000) : 0,
        shuffle,
        repeat,
        queueVersion,
        error,
      }),
    queue: () => JSON.stringify(queue),
    setQueue(json: string, i: number, play: boolean) {
      queue = JSON.parse(json) as Item[];
      index = i;
      reorder();
      load(i, play);
    },
    playNext(json: string) {
      const items = JSON.parse(json) as Item[];
      queue.splice(index + 1, 0, ...items);
      order.splice(order.indexOf(queue[index]) + 1, 0, ...items);
      changed();
      if (index < 0) load(0, true);
    },
    append(json: string) {
      const items = JSON.parse(json) as Item[];
      queue.push(...items);
      order.push(...items);
      changed();
      if (index < 0) load(0, true);
    },
    play: () => (index < 0 ? undefined : void audio.play().catch(() => {})),
    pause: () => audio.pause(),
    next: () => go(1, false),
    previous: () => go(-1, false),
    seekTo(msec: number) {
      audio.currentTime = msec / 1000;
    },
    skipTo: (i: number) => load(i, true),
    setShuffle(on: boolean) {
      shuffle = on;
      localStorage.setItem("spout.shuffle", on ? "1" : "0");
      reorder();
    },
    setRepeat(mode: number) {
      repeat = (mode % 3) as 0 | 1 | 2;
      localStorage.setItem("spout.repeat", String(repeat));
    },
    remove(i: number) {
      if (i < 0 || i >= queue.length) return;
      const at = order.indexOf(queue[i]);
      if (at >= 0) order.splice(at, 1);
      queue.splice(i, 1);
      if (i === index) {
        // The playing song left the queue: stop rather than jump elsewhere.
        stop();
      } else if (i < index) index--;
      changed();
    },
    move(from: number, to: number) {
      const [item] = queue.splice(from, 1);
      if (!item) return;
      queue.splice(to, 0, item);
      if (index === from) index = to;
      else if (from < index && to >= index) index--;
      else if (from > index && to <= index) index++;
      changed();
    },
    share() {},
    /** Desktop only: 0..1, remembered. */
    volume: () => audio.volume,
    setVolume(v: number) {
      audio.volume = Math.max(0, Math.min(1, v));
      localStorage.setItem("spout.volume", String(audio.volume));
    },
  };

  if (ms) {
    const on = (a: MediaSessionAction, h: MediaSessionActionHandler) => {
      try {
        ms.setActionHandler(a, h);
      } catch {
        /* an action this WebView does not offer */
      }
    };
    on("play", bridge.play);
    on("pause", bridge.pause);
    on("stop", bridge.pause);
    on("nexttrack", bridge.next);
    on("previoustrack", bridge.previous);
    on("seekto", (d) => d.seekTime != null && bridge.seekTo(d.seekTime * 1000));
  }
  return bridge;
}

export type DesktopPlayer = ReturnType<typeof createDesktopPlayer>;

/** Set by the app once covers can be loaded: a URL for the overlay's picture. */
let artworkFor: ((path: string) => Promise<string | null>) | null = null;
export function setArtworkSource(f: (path: string) => Promise<string | null>) {
  artworkFor = f;
}

export const desktopPlayer: DesktopPlayer | null = isAndroid ? null : createDesktopPlayer();
if (desktopPlayer) (window as unknown as { SpoutPlayer: DesktopPlayer }).SpoutPlayer = desktopPlayer;
