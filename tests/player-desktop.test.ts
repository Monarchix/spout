// Run: npm test (Node's own runner; no test framework to install).
import { test, mock } from "node:test";
import assert from "node:assert/strict";

// Just enough browser for the player module to load in Node.
class FakeAudio extends EventTarget {
  src = "";
  paused = true;
  ended = false;
  currentTime = 0;
  duration = 200;
  readyState = 4;
  volume = 1;
  preload = "";
  getAttribute = (n: string) => (n === "src" ? this.src || null : null);
  removeAttribute = () => void (this.src = "");
  load() {}
  async play() {
    this.paused = false;
    this.dispatchEvent(new Event("play"));
  }
  pause() {
    this.paused = true;
    this.dispatchEvent(new Event("pause"));
  }
}
const store = new Map<string, string>();
Object.assign(globalThis, {
  window: globalThis,
  Audio: FakeAudio,
  localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) },
});

const { createDesktopPlayer, makeOrder, neighbour } = await import("../src/lib/player-desktop.ts");

const songs = ["a", "b", "c", "d"].map((p) => ({ path: p, title: p.toUpperCase(), artist: "X", album: "" }));
const make = () => {
  const audio = new FakeAudio();
  const p = createDesktopPlayer(audio as unknown as HTMLAudioElement, (path) => `asset://${path}`);
  const state = () => JSON.parse(p.state());
  return { audio, p, state };
};

test("shuffle keeps the current song first and plays every song once", () => {
  const order = makeOrder(5, true, 2, () => 0.3);
  assert.equal(order[0], 2);
  assert.deepEqual([...order].sort(), [0, 1, 2, 3, 4]);
  assert.deepEqual(makeOrder(3, false, 1), [0, 1, 2]);
});

test("neighbour stops at the ends unless it wraps", () => {
  assert.equal(neighbour([0, 1, 2], 2, 1, false), undefined);
  assert.equal(neighbour([0, 1, 2], 2, 1, true), 0);
  assert.equal(neighbour([0, 1, 2], 0, -1, true), 2);
  assert.equal(neighbour([], 0, 1, true), undefined);
});

test("plays the chosen song and moves on at its end", () => {
  const { audio, p, state } = make();
  p.setQueue(JSON.stringify(songs), 1, true);
  assert.equal(audio.src, "asset://b");
  assert.equal(state().playing, true);
  audio.dispatchEvent(new Event("ended"));
  assert.equal(state().path, "c");
});

test("the last song ends the queue unless repeat is on", () => {
  const { audio, p, state } = make();
  p.setRepeat(0);
  p.setQueue(JSON.stringify(songs), 3, true);
  audio.dispatchEvent(new Event("ended"));
  assert.equal(state().path, "d");
  assert.equal(state().wantsToPlay, false);
  p.setRepeat(2);
  audio.dispatchEvent(new Event("ended"));
  assert.equal(state().path, "a");
  p.setRepeat(1);
  audio.dispatchEvent(new Event("ended"));
  assert.equal(state().path, "a");
  p.setRepeat(0);
});

test("Next always moves on; Previous restarts a song past 3 seconds", () => {
  const { audio, p, state } = make();
  p.setShuffle(false);
  p.setQueue(JSON.stringify(songs), 3, true);
  p.next();
  assert.equal(state().path, "a");
  audio.currentTime = 10;
  p.previous();
  assert.equal(state().path, "a");
  assert.equal(audio.currentTime, 0);
  p.previous();
  assert.equal(state().path, "d");
});

test("queue edits keep the playing song", () => {
  const { p, state } = make();
  p.setShuffle(false);
  p.setQueue(JSON.stringify(songs), 1, true);
  p.remove(0);
  assert.equal(state().path, "b");
  assert.equal(state().index, 0);
  p.move(0, 2);
  assert.equal(state().index, 2);
  p.playNext(JSON.stringify([{ path: "z", title: "Z", artist: "", album: "" }]));
  assert.equal(JSON.parse(p.queue())[3].path, "z");
  p.remove(2);
  assert.equal(state().index, -1);
  assert.equal(state().path, "");
});

test("with shuffle on, Play next and queue edits keep the shuffled order", () => {
  const { p, state } = make();
  const many = [..."abcdefgh"].map((x) => ({ path: x, title: x, artist: "", album: "" }));
  p.setShuffle(true);
  p.setQueue(JSON.stringify(many), 0, true);
  const heard = [state().path];
  p.next();
  heard.push(state().path);
  p.playNext(JSON.stringify([{ path: "z", title: "Z", artist: "", album: "" }]));
  p.append(JSON.stringify([{ path: "y", title: "Y", artist: "", album: "" }]));
  p.next();
  assert.equal(state().path, "z", "Play next comes next, even shuffled");
  heard.push("z");
  for (let i = 0; i < 7; i++) {
    p.next();
    heard.push(state().path);
  }
  assert.equal(heard.at(-1), "y", "Add to queue goes last");
  assert.equal(new Set(heard).size, heard.length, "no song comes back before the end");
  p.setShuffle(false);
});

test("a file that will not play is skipped after a moment", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  const { audio, p, state } = make();
  p.setShuffle(false);
  p.setRepeat(0);
  p.setQueue(JSON.stringify(songs), 0, true);
  audio.dispatchEvent(new Event("error"));
  assert.match(state().error, /could not be played/);
  mock.timers.tick(1500);
  assert.equal(state().path, "b");
  assert.equal(state().error, "");
  mock.timers.reset();
});

test("with repeat on, a queue where nothing plays stops after one pass", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  const { audio, p, state } = make();
  p.setShuffle(false);
  p.setRepeat(2);
  p.setQueue(JSON.stringify(songs), 0, true);
  const seen: string[] = [];
  for (let i = 0; i < songs.length * 2; i++) {
    seen.push(state().path);
    audio.dispatchEvent(new Event("error"));
    mock.timers.tick(1500);
  }
  // Every song is tried once, then it stays put instead of going round again.
  const moves = seen.filter((x, i) => i > 0 && x !== seen[i - 1]).length;
  assert.equal(moves, songs.length - 1);
  assert.match(state().error, /could not be played/);
  mock.timers.reset();
});

test("volume is clamped and remembered", () => {
  const { p } = make();
  p.setVolume(1.7);
  assert.equal(p.volume(), 1);
  p.setVolume(0.25);
  assert.equal(store.get("spout.volume"), "0.25");
});
