/**
 * The music player. On the phone it is Android's own (PlayerBridge.kt:
 * Media3 with the lock-screen and headset controls); this module only sends it
 * commands and polls its state, which it caches as a string.
 */
import { useSyncExternalStore } from "react";
import type { LibrarySong as Song } from "../api";

export type QueueItem = { path: string; title: string; artist: string; album: string };
export type PlayerState = {
  index: number;
  path: string;
  playing: boolean;
  wantsToPlay: boolean;
  buffering: boolean;
  /** Milliseconds. */
  position: number;
  duration: number;
  shuffle: boolean;
  /** 0 off, 1 the song, 2 the queue (Media3's numbers). */
  repeat: 0 | 1 | 2;
  queueVersion: number;
  error: string;
};

/**
 * What a player backend implements. Android: PlayerBridge.kt (window.SpoutPlayer).
 * Desktop: an HTML5-audio backend passed to installPlayerBackend() at start-up.
 * state() and queue() return JSON strings (PlayerState, QueueItem[]) and must be
 * cheap: they are polled four times a second. queueVersion changes whenever the
 * queue does. Commands take effect on the next poll.
 */
export type PlayerBackend = {
  state(): string;
  queue(): string;
  setQueue(json: string, index: number, play: boolean): void;
  playNext(json: string): void;
  append(json: string): void;
  play(): void;
  pause(): void;
  next(): void;
  previous(): void;
  seekTo(ms: number): void;
  skipTo(index: number): void;
  setShuffle(on: boolean): void;
  setRepeat(mode: number): void;
  remove(index: number): void;
  move(from: number, to: number): void;
  share(json: string): void;
};

let bridge: PlayerBackend | undefined = (window as unknown as { SpoutPlayer?: PlayerBackend }).SpoutPlayer;
export let hasPlayer = bridge !== undefined;

/** Desktop: call once before the first render. */
export function installPlayerBackend(b: PlayerBackend) {
  bridge = b;
  hasPlayer = true;
}

const IDLE: PlayerState = {
  index: -1,
  path: "",
  playing: false,
  wantsToPlay: false,
  buffering: false,
  position: 0,
  duration: 0,
  shuffle: false,
  repeat: 0,
  queueVersion: 0,
  error: "",
};

let state = IDLE;
let raw = "";
let queue: QueueItem[] = [];
let queueVersion = -1;
/** performance.now() of the last state that changed: the seek bar runs on from it. */
let polledAt = 0;
export const lastPoll = () => polledAt;
const listeners = new Set<() => void>();

function poll() {
  if (!bridge) return;
  const next = bridge.state();
  if (next === raw) return;
  raw = next;
  try {
    state = { ...IDLE, ...(JSON.parse(next) as Partial<PlayerState>) };
  } catch {
    return;
  }
  polledAt = performance.now();
  if (state.queueVersion !== queueVersion) {
    queueVersion = state.queueVersion;
    try {
      queue = JSON.parse(bridge.queue()) as QueueItem[];
    } catch {
      queue = [];
    }
  }
  listeners.forEach((l) => l());
}

let timer: ReturnType<typeof setInterval> | null = null;
function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!timer && bridge) {
    poll();
    timer = setInterval(poll, 250);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer) {
      clearInterval(timer);
      timer = null;
    }
  };
}

export function usePlayer(): PlayerState {
  return useSyncExternalStore(subscribe, () => state);
}

export function useQueue(): QueueItem[] {
  useSyncExternalStore(subscribe, () => state.queueVersion);
  return queue;
}

const items = (songs: Song[]) =>
  JSON.stringify(songs.map((s) => ({ path: s.path, title: s.title, artist: s.artist, album: s.album })));

/** Commands answer at once; the next poll shows their effect. */
const soon = () => setTimeout(poll, 60);
const send = (f: (b: PlayerBackend) => void) => {
  if (bridge) {
    f(bridge);
    soon();
  }
};

export const player = {
  playAll: (songs: Song[], start = 0, shuffle = false) =>
    send((b) => {
      b.setShuffle(shuffle);
      b.setQueue(items(songs), shuffle ? Math.floor(Math.random() * songs.length) : start, true);
    }),
  playNext: (songs: Song[]) => send((b) => b.playNext(items(songs))),
  append: (songs: Song[]) => send((b) => b.append(items(songs))),
  toggle: () => send((b) => (state.wantsToPlay ? b.pause() : b.play())),
  next: () => send((b) => b.next()),
  previous: () => send((b) => b.previous()),
  seekTo: (ms: number) => send((b) => b.seekTo(Math.round(ms))),
  skipTo: (index: number) => send((b) => b.skipTo(index)),
  setShuffle: (on: boolean) => send((b) => b.setShuffle(on)),
  cycleRepeat: () => send((b) => b.setRepeat((state.repeat + 1) % 3)),
  remove: (index: number) => send((b) => b.remove(index)),
  move: (from: number, to: number) => send((b) => b.move(from, to)),
  share: (paths: string[]) => send((b) => b.share(JSON.stringify(paths))),
};
