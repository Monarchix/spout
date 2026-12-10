/**
 * The right-hand song panel on Windows: what is playing, large, and the few
 * things you do with it. It follows the player, not the selection, so clicking
 * around a list never opens, closes or resizes anything.
 */
import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";

import { api, errorMessage, type LibrarySong } from "../api";
import { Cover, PlaylistPicker, type Notify } from "../components/music";
import { Button } from "../components/ui";
import { albumKey, artistLine, artistNames, useLibrary } from "../lib/music";
import { player, usePlayer, useQueue } from "../lib/player";
import { settle } from "../lib/motion";
import { Dialog } from "./Library";

const UP_NEXT = 4;

export function SongPanel({
  on,
  notify,
  onAlbum,
  onArtist,
}: {
  on: boolean;
  notify: Notify;
  onAlbum: (key: string) => void;
  onArtist: (name: string) => void;
}) {
  const s = usePlayer();
  const queue = useQueue();
  const { songs } = useLibrary();
  const byPath = useMemo(() => new Map(songs.map((x) => [x.path, x])), [songs]);
  // The song the dialog was opened for, so a track change meanwhile cannot redirect it.
  const [adding, setAdding] = useState<LibrarySong | null>(null);
  const item = queue[s.index];
  const song = item ? byPath.get(item.path) : undefined;
  // In shuffle the next song is not the next row, so the list would mislead.
  const next = s.shuffle ? [] : queue.slice(s.index + 1, s.index + 1 + UP_NEXT);
  // The library has the tags as they are now; the queue keeps them as they were when it was made.
  const title = song?.title ?? item?.title ?? "";
  const artists = song?.artist ?? item?.artist ?? "";
  const album = song?.album ?? item?.album ?? "";
  const artist = artists ? artistNames(artists)[0] : undefined;

  return (
    <>
    <AnimatePresence initial={false}>
      {on && item && (
        <motion.aside
          key="song-panel"
          className="song-panel shrink-0 overflow-y-auto"
          aria-label="Now playing"
          initial={{ opacity: 0, x: 16 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, transition: { duration: 0.1 } }}
          transition={settle}
        >
          <div className="p-5 flex flex-col gap-5">
            <Cover path={item.path} size={640} className="song-panel-art w-full aspect-square" radius="var(--r-lg)" eager />

            <div className="min-w-0 grid gap-1">
              <h2 className="song-panel-title bidi">{title}</h2>
              {artist ? (
                <button type="button" className="text-link t-body truncate bidi justify-self-start max-w-full" onClick={() => onArtist(artist)}>
                  {artistLine(artists)}
                </button>
              ) : (
                <span className="t-body" style={{ color: "var(--fg-secondary)" }}>Unknown artist</span>
              )}
              {album && song && (
                <button type="button" className="text-link t-caption truncate bidi justify-self-start max-w-full" onClick={() => onAlbum(albumKey(song))}>
                  {album}
                </button>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              <Button disabled={!song} onClick={() => setAdding(song ?? null)}>
                Add to playlist
              </Button>
              <Button
                variant="plain"
                onClick={() => api.revealFile(item.path).catch((e) => notify("Could not show it", errorMessage(e), "red"))}
              >
                Show in folder
              </Button>
            </div>

            {next.length > 0 && (
              <section className="grid gap-1">
                <h3 className="group-label px-1 pb-1">Up next</h3>
                {next.map((q, i) => (
                  <button
                    key={`${q.path}|${i}`}
                    type="button"
                    className="nav-item flex items-center gap-3 h-12 px-1.5 -mx-0.5 rounded-[var(--r-md)] text-left min-w-0"
                    onClick={() => player.skipTo(s.index + 1 + i)}
                    title="Play this one"
                  >
                    <Cover path={q.path} size={96} className="w-9 h-9" radius="var(--r-sm)" />
                    <span className="min-w-0">
                      <span className="t-body block truncate bidi">{q.title}</span>
                      <span className="t-caption block truncate bidi">{artistLine(q.artist) || "—"}</span>
                    </span>
                  </button>
                ))}
              </section>
            )}
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
          <AnimatePresence>
            {adding && (
              <Dialog title="Add to a playlist" onClose={() => setAdding(null)}>
                <PlaylistPicker
                  songs={[adding]}
                  notify={notify}
                  onDone={(name) => {
                    notify(`Added to ${name}`, adding.title);
                    setAdding(null);
                  }}
                />
              </Dialog>
            )}
          </AnimatePresence>
    </>
  );
}
