/** The phone's first screen: what came in lately, and one tap to play. */
import { useMemo } from "react";
import { Clock, Music2, Play, Shuffle } from "lucide-react";

import { Cover, Tile } from "../components/music";
import { Button, EmptyState } from "../components/ui";
import { isAndroid } from "../lib/platform";
import { Logo } from "../components/extra";
import { plural } from "../lib/format";
import { albumsOf, artistLine, playlistSongs, artistsOf, sortSongs, useLibrary } from "../lib/music";
import { player } from "../lib/player";
import type { MusicPage } from "./Music";

export function Home({
  onAdd,
  onOpen,
  onHistory,
}: {
  onAdd: () => void;
  onOpen: (p: MusicPage) => void;
  onHistory: () => void;
}) {
  const { songs, playlists, loaded } = useLibrary();
  const recent = useMemo(() => sortSongs(songs, "added").slice(0, 12), [songs]);
  const albums = useMemo(
    () =>
      albumsOf(songs)
        .sort((a, b) => b.added - a.added)
        .slice(0, 10),
    [songs],
  );
  const artists = useMemo(
    () =>
      artistsOf(songs)
        .sort((a, b) => b.songs.length - a.songs.length)
        .slice(0, 10),
    [songs],
  );

  return (
    <div className="flex-1 min-h-0 overflow-auto px-4 sm:px-6 pb-8">
      {!isAndroid && (
        // Windows: the same title row as every other screen; the logo and
        // History are in the sidebar already.
        <header className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2 pt-5 pb-1" data-tauri-drag-region>
          <div className="min-w-0">
            <h1 className="t-display">Home</h1>
            <div className="t-caption tnum mt-1">
              {loaded ? [plural(songs.length, "song"), plural(albumsOf(songs).length, "album"), plural(playlists.length, "playlist")].join(" · ") : "Reading your songs…"}
            </div>
          </div>
          {songs.length > 0 && (
            <div className="flex items-center gap-1.5 pb-0.5">
              <Button onClick={() => player.playAll(recent)}>Play newest</Button>
              <Button variant="primary" onClick={() => player.playAll(songs, 0, true)}>
                Shuffle all
              </Button>
            </div>
          )}
        </header>
      )}
      {isAndroid && (
      <header className="flex items-center gap-2.5 pt-4 pb-4">
        <Logo size={28} />
        <h1 className="t-display flex-1">Spout</h1>
        <button
          type="button"
          onClick={onHistory}
          className="pressable grid place-items-center w-11 h-11 rounded-full"
          aria-label="Download history"
          style={{ color: "var(--fg-secondary)" }}
        >
          <Clock size={21} />
        </button>
      </header>
      )}

      {loaded && songs.length === 0 ? (
        <div className="pt-16">
          <EmptyState
            icon={<Music2 size={26} />}
            title="Your music lives here"
            body="Share a Spotify link to Spout, or paste one on Add. Songs you download play right here, even with the screen off."
            action={
              <button type="button" className="pressable btn-primary h-11 px-5 rounded-full t-label" onClick={onAdd}>
                Add a link
              </button>
            }
          />
        </div>
      ) : (
        <>
          {isAndroid && (
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              className="pressable btn-primary flex items-center justify-center gap-2 h-12 rounded-[var(--r-lg)] t-label"
              onClick={() => player.playAll(songs, 0, true)}
            >
              <Shuffle size={18} aria-hidden /> Shuffle all
            </button>
            <button
              type="button"
              className="pressable btn flex items-center justify-center gap-2 h-12 rounded-[var(--r-lg)] t-label"
              onClick={() => player.playAll(recent)}
            >
              <Play size={17} fill="currentColor" aria-hidden /> Play newest
            </button>
          </div>
          )}

          {recent.length > 0 && (
            <Shelf title="Just downloaded">
              {/* Two rows of quick picks: art plus the name, tap to play from there. */}
              <div className="quick-grid">
                {recent.slice(0, 6).map((s, i) => (
                  <button
                    key={s.path}
                    type="button"
                    className="pressable quick flex items-center gap-2.5 rounded-[var(--r-md)] overflow-hidden text-left"
                    onClick={() => player.playAll(recent, i)}
                  >
                    <Cover path={s.path} size={96} className="w-14 h-14" radius="0" />
                    <span className="min-w-0 pr-2">
                      <span className="t-label block truncate bidi">{s.title}</span>
                      <span className="t-caption block truncate bidi">{artistLine(s.artist)}</span>
                    </span>
                  </button>
                ))}
              </div>
            </Shelf>
          )}

          {albums.length > 0 && (
            <Shelf title="New albums">
              <div className="tile-row">
                {albums.map((a) => (
                  <Tile
                    key={a.key}
                    path={a.songs[0]?.path}
                    title={a.name}
                    sub={artistLine(a.artist)}
                    onOpen={() => onOpen({ kind: "album", key: a.key })}
                  />
                ))}
              </div>
            </Shelf>
          )}

          {playlists.length > 0 && (
            <Shelf title="Your playlists">
              <div className="tile-row">
                {playlists.map((p) => (
                  <Tile
                    key={p.name}
                    path={p.songs[0]}
                    title={p.name}
                    sub={plural(playlistSongs(p, songs).length, "song")}
                    onOpen={() => onOpen({ kind: "playlist", name: p.name })}
                  />
                ))}
              </div>
            </Shelf>
          )}

          {artists.length > 0 && (
            <Shelf title="Artists">
              <div className="tile-row">
                {artists.map((a) => (
                  <Tile
                    key={a.name}
                    round
                    path={a.songs[0]?.path}
                    title={a.name}
                    sub={plural(a.songs.length, "song")}
                    onOpen={() => onOpen({ kind: "artist", name: a.name })}
                  />
                ))}
              </div>
            </Shelf>
          )}
        </>
      )}
    </div>
  );
}

function Shelf({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-7">
      <h2 className="t-title mb-3">{title}</h2>
      {children}
    </section>
  );
}
