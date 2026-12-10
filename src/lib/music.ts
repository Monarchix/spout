/** The phone's music library, shared by Home, Library and the player. */
import { useEffect, useState, useSyncExternalStore } from "react";
import { api, onHistoryChanged, type LibrarySong, type Playlist } from "../api";

type Store = { songs: LibrarySong[]; playlists: Playlist[]; loaded: boolean; error: string | null };
let store: Store = { songs: [], playlists: [], loaded: false, error: null };
const listeners = new Set<() => void>();
const set = (next: Partial<Store>) => {
  store = { ...store, ...next };
  listeners.forEach((l) => l());
};

let loading: Promise<void> | null = null;
export function reloadLibrary(): Promise<void> {
  loading ??= Promise.all([api.musicLibrary(), api.playlists()])
    .then(([songs, playlists]) => set({ songs, playlists, loaded: true, error: null }))
    .catch((e) => set({ loaded: true, error: String(e) }))
    .finally(() => {
      loading = null;
    });
  return loading;
}

export const reloadPlaylists = () =>
  api
    .playlists()
    .then((playlists) => set({ playlists }))
    .catch(() => {});

let watching = false;
function subscribe(l: () => void) {
  listeners.add(l);
  if (!store.loaded && !loading) void reloadLibrary();
  // A finished download adds songs: the history changes at the same moment.
  if (!watching) {
    watching = true;
    void onHistoryChanged(() => void reloadLibrary());
  }
  return () => listeners.delete(l);
}

export function useLibrary(): Store {
  return useSyncExternalStore(subscribe, () => store);
}

// ── Covers ─────────────────────────────────────────────────────────────────

/** Blob URLs by path and size; `null` when the file has no cover. */
const covers = new Map<string, Promise<string | null>>();
/** The same, once known: a cover already loaded draws on the first frame, with no placeholder flash. */
const known = new Map<string, string | null>();
/** Bumped by forgetCover, so a load already under way cannot put the old picture back. */
const generation = new Map<string, number>();

export function coverUrl(path: string, size: number): Promise<string | null> {
  const key = `${size}|${path}`;
  let p = covers.get(key);
  if (!p) {
    const gen = generation.get(path) ?? 0;
    p = api
      .cover(path, size)
      .then((bytes) =>
        URL.createObjectURL(
          // Android hands the bytes over as a plain number list, desktop as an ArrayBuffer.
          new Blob([new Uint8Array(bytes)], { type: "image/jpeg" }),
        ),
      )
      .catch(() => null)
      .then((u) => {
        if ((generation.get(path) ?? 0) === gen) known.set(key, u);
        return u;
      });
    covers.set(key, p);
  }
  return p;
}

/** Edited tags may have changed the picture: forget what was cached for it. */
export function forgetCover(path: string) {
  generation.set(path, (generation.get(path) ?? 0) + 1);
  for (const [key, url] of [...covers]) {
    if (!key.endsWith(`|${path}`)) continue;
    covers.delete(key);
    known.delete(key);
    void url.then((u) => u && URL.revokeObjectURL(u));
  }
}

export function useCover(path: string | null | undefined, size: number, enabled = true): string | null {
  const cached = path ? known.get(`${size}|${path}`) : undefined;
  const [url, setUrl] = useState<string | null>(cached ?? null);
  useEffect(() => {
    // Known already (a tab switch, a re-render): no empty frame in between.
    setUrl(cached ?? null);
    if (!path || !enabled || cached !== undefined) return;
    let live = true;
    void coverUrl(path, size).then((u) => live && setUrl(u));
    return () => {
      live = false;
    };
  }, [path, size, enabled, cached]);
  return url;
}

// ── Grouping ───────────────────────────────────────────────────────────────

export type Album = { key: string; name: string; artist: string; songs: LibrarySong[]; added: number };
export type Artist = { name: string; songs: LibrarySong[]; albums: number };

const byTrack = (a: LibrarySong, b: LibrarySong) =>
  (a.track ?? 999) - (b.track ?? 999) || a.title.localeCompare(b.title);

/** The album a song belongs to, as albumsOf() keys it. */
export const albumKey = (s: LibrarySong) => `${s.album}\u0000${s.album_artist || s.artist}`.toLowerCase();

export function albumsOf(songs: LibrarySong[]): Album[] {
  const map = new Map<string, Album>();
  for (const s of songs) {
    if (!s.album) continue;
    const artist = s.album_artist || s.artist;
    const key = albumKey(s);
    const a = map.get(key) ?? { key, name: s.album, artist, songs: [], added: 0 };
    a.songs.push(s);
    a.added = Math.max(a.added, s.modified);
    map.set(key, a);
  }
  return [...map.values()]
    .map((a) => ({ ...a, songs: a.songs.sort(byTrack) }))
    .sort((x, y) => x.name.localeCompare(y.name));
}

/** "A, B & C" and "A feat. B" count for each artist named. */
/** "A/B/C" (how spotDL tags several artists) shown as "A, B & C". */
export function artistLine(artist: string): string {
  const names = artist.split(/\s*[/;]\s*/).filter(Boolean);
  return names.length < 2 ? artist : `${names.slice(0, -1).join(", ")} & ${names[names.length - 1]}`;
}

export function artistNames(artist: string): string[] {
  return artist
    // spotDL joins artists with "/". "&", "," and "x" stay: "Simon & Garfunkel", "Tyler, The Creator".
    .split(/\s*(?:;|\/|\bfeat\.?\s|\bft\.?\s)\s*/i)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function artistsOf(songs: LibrarySong[]): Artist[] {
  const map = new Map<string, { name: string; songs: LibrarySong[] }>();
  for (const s of songs) {
    for (const name of new Set(artistNames(s.artist || "Unknown artist"))) {
      const key = name.toLowerCase();
      const a = map.get(key) ?? { name, songs: [] };
      a.songs.push(s);
      map.set(key, a);
    }
  }
  return [...map.values()]
    .map((a) => ({ ...a, albums: new Set(a.songs.map((s) => s.album).filter(Boolean)).size }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export type SortKey = "added" | "title" | "artist" | "duration";
export function sortSongs(songs: LibrarySong[], key: SortKey): LibrarySong[] {
  const list = [...songs];
  switch (key) {
    case "added":
      return list.sort((a, b) => b.modified - a.modified);
    case "title":
      return list.sort((a, b) => a.title.localeCompare(b.title));
    case "artist":
      return list.sort((a, b) => a.artist.localeCompare(b.artist) || a.title.localeCompare(b.title));
    case "duration":
      return list.sort((a, b) => (b.duration ?? 0) - (a.duration ?? 0));
  }
}

export function matches(s: LibrarySong, q: string): boolean {
  const t = q.trim().toLowerCase();
  return !t || `${s.title}\n${s.artist}\n${s.album}`.toLowerCase().includes(t);
}

/** Songs in playlist order; files that are gone are left out. */
export function playlistSongs(p: Playlist, songs: LibrarySong[]): LibrarySong[] {
  const byPath = new Map(songs.map((s) => [s.path, s]));
  return p.songs.map((path) => byPath.get(path)).filter((s): s is LibrarySong => s !== undefined);
}
