/** The phone's Library: songs, albums, artists and playlists, and their pages. */
import { useEffect, useMemo, useState } from "react";
import { Reorder, useDragControls } from "motion/react";
import {
  ArrowLeft,
  Check,
  GripVertical,
  Library as LibraryIcon,
  MoreVertical,
  Pencil,
  Play,
  Plus,
  Search,
  Shuffle,
  Trash2,
  X,
} from "lucide-react";

import { api, errorMessage, type LibrarySong, type Playlist } from "../api";
import { Cover, DetailsSheet, Sheet, SongActions, SongRow, Tile, type Notify } from "../components/music";
import { EmptyState } from "../components/ui";
import { useBack } from "../lib/back";
import { duration, plural } from "../lib/format";
import {
  albumsOf,
  artistNames,
  artistsOf,
  matches,
  playlistSongs,
  reloadPlaylists,
  sortSongs,
  useLibrary,
  type SortKey,
  artistLine,
} from "../lib/music";
import { Select } from "../components/extra";
import { player } from "../lib/player";

type Tab = "songs" | "albums" | "artists" | "playlists";
export type MusicPage =
  { kind: "album"; key: string } | { kind: "artist"; name: string } | { kind: "playlist"; name: string };

const TABS: { id: Tab; label: string }[] = [
  { id: "songs", label: "Songs" },
  { id: "albums", label: "Albums" },
  { id: "artists", label: "Artists" },
  { id: "playlists", label: "Playlists" },
];
const SORTS: { id: SortKey; label: string }[] = [
  { id: "added", label: "Recently added" },
  { id: "title", label: "Title" },
  { id: "artist", label: "Artist" },
  { id: "duration", label: "Longest" },
];

export function Music({
  notify,
  onAdd,
  page,
  onPage,
}: {
  notify: Notify;
  onAdd: () => void;
  /** Home can open an album, artist or playlist here. */
  page: MusicPage | null;
  onPage: (p: MusicPage | null) => void;
}) {
  const { songs, playlists, loaded, error } = useLibrary();
  const [tab, setTab] = useState<Tab>("songs");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortKey>("added");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [actions, setActions] = useState<LibrarySong[] | null>(null);
  const [details, setDetails] = useState<LibrarySong | null>(null);
  const [creating, setCreating] = useState(false);

  const albums = useMemo(() => albumsOf(songs), [songs]);
  const artists = useMemo(() => artistsOf(songs), [songs]);
  const shown = useMemo(
    () =>
      sortSongs(
        songs.filter((s) => matches(s, query)),
        sort,
      ),
    [songs, query, sort],
  );

  const selecting = selected.size > 0;
  const clearSelection = () => setSelected(new Set());
  useBack(selecting, clearSelection);
  useBack(page !== null, () => onPage(null));
  useEffect(clearSelection, [page, tab]);

  const toggle = (path: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  const list = (items: LibrarySong[], opts: { numbered?: boolean; playlist?: Playlist } = {}) => (
    <div className="grid">
      {items.map((s, i) => (
        <SongRow
          key={s.path}
          song={s}
          selecting={selecting}
          selected={selected.has(s.path)}
          onPlay={() => player.playAll(items, i)}
          onSelect={() => toggle(s.path)}
          onMore={() => setActions([s])}
          lead={
            opts.numbered ? (
              <span className="grid place-items-center w-12 h-12 shrink-0 t-caption tnum">{s.track ?? "–"}</span>
            ) : undefined
          }
        />
      ))}
    </div>
  );

  // What the page or tab lists, for "select all" and the selection's actions.
  let current: LibrarySong[] = shown;
  let body: React.ReactNode;
  let openPlaylist: Playlist | undefined;

  if (page?.kind === "album") {
    const album = albums.find((a) => a.key === page.key);
    current = album?.songs ?? [];
    body = album ? (
      <Detail
        cover={album.songs[0]?.path}
        title={album.name}
        sub={`${artistLine(album.artist)} · ${plural(album.songs.length, "song")} · ${duration(total(album.songs))}`}
        songs={album.songs}
      >
        {list(album.songs, { numbered: album.songs.some((s) => s.track) })}
      </Detail>
    ) : null;
  } else if (page?.kind === "artist") {
    const artist = artists.find((a) => a.name === page.name);
    current = artist ? sortSongs(artist.songs, "title") : [];
    const theirs = albums.filter((a) => artistNames(a.artist).some((n) => n.toLowerCase() === page.name.toLowerCase()));
    body = artist ? (
      <Detail
        cover={artist.songs[0]?.path}
        round
        title={artist.name}
        sub={plural(artist.songs.length, "song")}
        songs={current}
      >
        {theirs.length > 0 && (
          <>
            <h3 className="t-title mt-2 mb-3">Albums</h3>
            <div className="tile-row mb-5">
              {theirs.map((a) => (
                <Tile
                  key={a.key}
                  path={a.songs[0]?.path}
                  title={a.name}
                  sub={plural(a.songs.length, "song")}
                  onOpen={() => onPage({ kind: "album", key: a.key })}
                />
              ))}
            </div>
            <h3 className="t-title mb-2">Songs</h3>
          </>
        )}
        {list(current)}
      </Detail>
    ) : null;
  } else if (page?.kind === "playlist") {
    openPlaylist = playlists.find((p) => p.name === page.name);
    current = openPlaylist ? playlistSongs(openPlaylist, songs) : [];
    body = openPlaylist ? (
      <PlaylistPage
        playlist={openPlaylist}
        songs={current}
        selecting={selecting}
        list={list(current, { playlist: openPlaylist })}
        notify={notify}
        onGone={() => onPage(null)}
        onRenamed={(name) => onPage({ kind: "playlist", name })}
      />
    ) : null;
  } else if (tab === "songs") {
    body =
      shown.length === 0 && query ? (
        <p className="t-body py-10 text-center" style={{ color: "var(--fg-secondary)" }}>
          Nothing matches “{query}”.
        </p>
      ) : (
        <>
          <div className="flex items-center gap-2 mb-1">
            <button
              type="button"
              className="pressable btn-primary flex items-center gap-2 h-10 px-4 rounded-full t-label"
              onClick={() => player.playAll(shown, 0, true)}
            >
              <Shuffle size={16} aria-hidden /> Shuffle
            </button>
            <span className="flex-1" />
            <div className="w-[150px]">
              <Select label="Sort by" value={sort} onChange={(v) => setSort(v as SortKey)} options={SORTS.map((o) => ({ value: o.id, label: o.label }))} />
            </div>
          </div>
          {list(shown)}
        </>
      );
  } else if (tab === "albums") {
    const a = albums.filter((x) => matches({ ...x.songs[0], title: x.name, artist: x.artist }, query));
    body = a.length ? (
      <div className="tile-grid">
        {a.map((x) => (
          <Tile
            key={x.key}
            path={x.songs[0]?.path}
            title={x.name}
            sub={artistLine(x.artist)}
            onOpen={() => onPage({ kind: "album", key: x.key })}
          />
        ))}
      </div>
    ) : (
      <Quiet text={query ? `No album matches “${query}”.` : "Songs with an album tag show up here."} />
    );
  } else if (tab === "artists") {
    const a = artists.filter((x) => x.name.toLowerCase().includes(query.trim().toLowerCase()));
    body = (
      <div className="tile-grid">
        {a.map((x) => (
          <Tile
            key={x.name}
            round
            path={x.songs[0]?.path}
            title={x.name}
            sub={plural(x.songs.length, "song")}
            onOpen={() => onPage({ kind: "artist", name: x.name })}
          />
        ))}
      </div>
    );
  } else {
    const p = playlists.filter((x) => x.name.toLowerCase().includes(query.trim().toLowerCase()));
    body = (
      <div className="grid">
        <button
          type="button"
          onClick={() => setCreating(true)}
          className="pressable nav-item flex items-center gap-3 h-16 px-1 rounded-[var(--r-md)] text-left"
        >
          <span
            className="grid place-items-center w-12 h-12 rounded-[var(--r-md)]"
            style={{ background: "var(--tint-quiet)", color: "var(--tint)" }}
          >
            <Plus size={22} aria-hidden />
          </span>
          <span className="t-label">New playlist</span>
        </button>
        {p.map((x) => (
          <button
            key={x.name}
            type="button"
            onClick={() => onPage({ kind: "playlist", name: x.name })}
            className="pressable nav-item flex items-center gap-3 h-16 px-1 rounded-[var(--r-md)] text-left"
          >
            <Cover path={x.songs[0]} size={96} className="w-12 h-12" />
            <span className="min-w-0">
              <span className="t-label block truncate bidi">{x.name}</span>
              <span className="t-caption block">{plural(playlistSongs(x, songs).length, "song")}</span>
            </span>
          </button>
        ))}
      </div>
    );
  }

  const chosen = current.filter((s) => selected.has(s.path));

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {/* The selection bar lies over the header, so the list never jumps. */}
      <header className="relative shrink-0 px-4 pt-3 pb-2">
        {selecting && (
          <div className="absolute inset-0 z-10 px-4 pt-3" style={{ background: "var(--bg)" }}>
            <div className="flex items-center gap-1 h-11">
              <button
                type="button"
                onClick={clearSelection}
                className="pressable grid place-items-center w-11 h-11 rounded-full"
                aria-label="Cancel the selection"
              >
                <X size={22} />
              </button>
              <span className="t-title flex-1 tnum">{selected.size} selected</span>
              <button
                type="button"
                className="pressable h-10 px-3 rounded-[var(--r-md)] t-label"
                style={{ color: "var(--tint)" }}
                onClick={() => setSelected(new Set(current.map((s) => s.path)))}
              >
                Select all
              </button>
              <button
                type="button"
                className="pressable grid place-items-center w-11 h-11 rounded-full"
                aria-label="Actions for the selection"
                onClick={() => setActions(chosen)}
              >
                <MoreVertical size={22} />
              </button>
            </div>
          </div>
        )}
        {page ? (
          <div className="flex items-center h-11 -ml-2">
            <button
              type="button"
              onClick={() => onPage(null)}
              className="pressable grid place-items-center w-11 h-11 rounded-full"
              aria-label="Back to the library"
            >
              <ArrowLeft size={22} />
            </button>
          </div>
        ) : (
          <>
            <h1 className="t-display">Library</h1>
            <div className="relative mt-3">
              <Search
                size={17}
                className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                style={{ color: "var(--fg-tertiary)" }}
                aria-hidden
              />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search songs, artists, albums"
                aria-label="Search the library"
                className="field w-full h-11 pl-10 pr-3 rounded-full t-body bidi"
              />
            </div>
            <div className="chips flex gap-2 mt-3 -mx-4 px-4 overflow-x-auto" role="tablist">
              {TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.id}
                  onClick={() => setTab(t.id)}
                  className="pressable chip shrink-0 h-11 px-4 rounded-full t-label"
                >
                  {t.label}
                </button>
              ))}
            </div>
          </>
        )}
      </header>

      <div className="flex-1 min-h-0 overflow-auto px-4 pb-6">
        {!loaded ? null : error ? (
          <Quiet text={error} />
        ) : songs.length === 0 ? (
          <EmptyState
            icon={<LibraryIcon size={26} />}
            title="No songs yet"
            body="Songs you download show up here, ready to play."
            action={
              <button type="button" className="pressable btn-primary h-11 px-5 rounded-full t-label" onClick={onAdd}>
                Add a link
              </button>
            }
          />
        ) : (
          body
        )}
      </div>

      <SongActions
        songs={actions}
        onClose={() => {
          setActions(null);
          clearSelection();
        }}
        notify={notify}
        onDetails={setDetails}
        inPlaylist={
          openPlaylist
            ? {
                name: openPlaylist.name,
                remove: (paths) => {
                  const p = openPlaylist;
                  if (p)
                    void save(
                      p.name,
                      p.songs.filter((s) => !paths.includes(s)),
                      notify,
                    );
                },
              }
            : undefined
        }
      />
      <DetailsSheet song={details} onClose={() => setDetails(null)} notify={notify} />
      <NameSheet
        open={creating}
        title="New playlist"
        action="Create"
        onClose={() => setCreating(false)}
        onSave={async (name) => {
          if (playlists.some((p) => p.name.toLowerCase() === name.trim().toLowerCase()))
            throw new Error(`There is already a playlist called ${name.trim()}.`);
          await api.savePlaylist(name, []);
          await reloadPlaylists();
          onPage({ kind: "playlist", name: name.trim() });
        }}
      />
    </div>
  );
}

const total = (songs: LibrarySong[]) => songs.reduce((n, s) => n + (s.duration ?? 0), 0);

async function save(name: string, paths: string[], notify: Notify) {
  try {
    await api.savePlaylist(name, paths);
  } catch (e) {
    notify("Playlist not saved", errorMessage(e), "red");
  }
  await reloadPlaylists();
}

function Quiet({ text }: { text: string }) {
  return (
    <p className="t-body py-10 text-center" style={{ color: "var(--fg-secondary)" }}>
      {text}
    </p>
  );
}

/** An album, artist or playlist: big cover, Play and Shuffle, then the songs. */
function Detail({
  cover,
  title,
  sub,
  songs,
  round,
  extra,
  children,
}: {
  cover: string | undefined;
  title: string;
  sub: string;
  songs: LibrarySong[];
  round?: boolean;
  extra?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="detail">
      <div className="detail-head flex flex-col items-center text-center gap-3 pb-4">
        <Cover
          path={cover}
          size={512}
          className="detail-cover w-[min(62vw,240px)] aspect-square"
          radius={round ? "50%" : "var(--r-xl)"}
          eager
        />
        <div className="min-w-0 w-full">
          <h2 className="t-display truncate bidi">{title}</h2>
          <p className="t-caption mt-1 tnum bidi">{sub}</p>
        </div>
        <div className="flex gap-3">
          <button
            type="button"
            disabled={!songs.length}
            className="pressable btn-primary flex items-center gap-2 h-11 px-6 rounded-full t-label"
            onClick={() => player.playAll(songs)}
          >
            <Play size={17} fill="currentColor" aria-hidden /> Play
          </button>
          <button
            type="button"
            disabled={!songs.length}
            className="pressable btn flex items-center gap-2 h-11 px-6 rounded-full t-label"
            onClick={() => player.playAll(songs, 0, true)}
          >
            <Shuffle size={17} aria-hidden /> Shuffle
          </button>
          {extra}
        </div>
      </div>
      {children}
    </div>
  );
}

function PlaylistPage({
  playlist,
  songs,
  list,
  selecting,
  notify,
  onGone,
  onRenamed,
}: {
  playlist: Playlist;
  songs: LibrarySong[];
  list: React.ReactNode;
  selecting: boolean;
  notify: Notify;
  onGone: () => void;
  onRenamed: (name: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [order, setOrder] = useState<string[]>([]);
  useEffect(() => setOrder(songs.map((s) => s.path)), [songs]);
  useBack(editing, () => setEditing(false));
  const byPath = new Map(songs.map((s) => [s.path, s]));

  return (
    <Detail
      cover={songs[0]?.path}
      title={playlist.name}
      sub={`${plural(songs.length, "song")} · ${duration(total(songs))}`}
      songs={songs}
      extra={
        !selecting && (
          <button
            type="button"
            aria-label={editing ? "Done editing" : "Edit the playlist"}
            className="pressable btn grid place-items-center w-11 h-11 rounded-full"
            onClick={() => setEditing(!editing)}
            style={editing ? { color: "var(--tint)" } : undefined}
          >
            {editing ? <Check size={18} /> : <Pencil size={17} />}
          </button>
        )
      }
    >
      {editing ? (
        <>
          <div className="flex gap-2 mb-2">
            <button
              type="button"
              className="pressable btn flex-1 h-10 rounded-[var(--r-md)] t-label"
              onClick={() => setRenaming(true)}
            >
              Rename
            </button>
            <button
              type="button"
              className="pressable btn flex-1 h-10 rounded-[var(--r-md)] t-label"
              style={{ color: "var(--red)" }}
              onClick={() => setDeleting(true)}
            >
              Delete playlist
            </button>
          </div>
          <p className="t-caption mb-2">
            Drag the handles to change the order. It is saved as {playlist.name}.m3u in the Playlists folder, so other
            music apps see it too.
          </p>
          <Reorder.Group axis="y" values={order} onReorder={setOrder} className="grid">
            {order.map((path) => {
              const s = byPath.get(path);
              return s ? (
                <EditRow
                  key={path}
                  song={s}
                  onDrop={() => void save(playlist.name, order, notify)}
                  onRemove={() =>
                    void save(
                      playlist.name,
                      order.filter((p) => p !== path),
                      notify,
                    )
                  }
                />
              ) : null;
            })}
          </Reorder.Group>
        </>
      ) : songs.length ? (
        list
      ) : (
        <Quiet text="Empty for now. Long-press songs in the library and choose Add to playlist." />
      )}

      <NameSheet
        open={renaming}
        title="Rename playlist"
        action="Rename"
        initial={playlist.name}
        onClose={() => setRenaming(false)}
        onSave={async (name) => {
          await api.renamePlaylist(playlist.name, name);
          await reloadPlaylists();
          onRenamed(name.trim());
        }}
      />
      <Sheet
        open={deleting}
        onClose={() => setDeleting(false)}
        title={<div className="t-title">Delete {playlist.name}?</div>}
      >
        <p className="t-body px-2">The songs stay in your library; only the list goes.</p>
        <div className="flex gap-2 mt-4 px-2">
          <button
            type="button"
            className="pressable btn flex-1 h-11 rounded-[var(--r-md)] t-label"
            onClick={() => setDeleting(false)}
          >
            Keep
          </button>
          <button
            type="button"
            className="pressable flex-1 h-11 rounded-[var(--r-md)] t-label flex items-center justify-center gap-2"
            style={{ background: "var(--red)", color: "#fff" }}
            onClick={() =>
              void api
                .deletePlaylist(playlist.name)
                .then(reloadPlaylists)
                .then(() => {
                  setDeleting(false);
                  onGone();
                })
                .catch((e) => notify("Playlist not deleted", errorMessage(e), "red"))
            }
          >
            <Trash2 size={16} aria-hidden /> Delete
          </button>
        </div>
      </Sheet>
    </Detail>
  );
}

function EditRow({ song, onDrop, onRemove }: { song: LibrarySong; onDrop: () => void; onRemove: () => void }) {
  const drag = useDragControls();
  return (
    <Reorder.Item
      value={song.path}
      dragListener={false}
      dragControls={drag}
      onDragEnd={onDrop}
      className="flex items-center gap-2 py-1"
      style={{ background: "var(--bg)" }}
    >
      <span
        className="grid place-items-center w-10 h-12 shrink-0 touch-none"
        onPointerDown={(e) => drag.start(e)}
        aria-label="Drag to reorder"
        style={{ color: "var(--fg-tertiary)" }}
      >
        <GripVertical size={18} />
      </span>
      <Cover path={song.path} size={96} className="w-10 h-10" radius="var(--r-sm)" />
      <span className="min-w-0 flex-1">
        <span className="t-label block truncate bidi">{song.title}</span>
        <span className="t-caption block truncate bidi">{artistLine(song.artist)}</span>
      </span>
      <button
        type="button"
        onClick={onRemove}
        className="pressable grid place-items-center w-11 h-11 shrink-0 rounded-full"
        aria-label={`Remove ${song.title}`}
        style={{ color: "var(--red)" }}
      >
        <X size={18} />
      </button>
    </Reorder.Item>
  );
}

function NameSheet({
  open,
  title,
  action,
  initial = "",
  onClose,
  onSave,
}: {
  open: boolean;
  title: string;
  action: string;
  initial?: string;
  onClose: () => void;
  onSave: (name: string) => Promise<void>;
}) {
  const [name, setName] = useState(initial);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (open) {
      setName(initial);
      setErr(null);
    }
  }, [open, initial]);
  return (
    <Sheet open={open} onClose={onClose} title={<div className="t-title">{title}</div>}>
      <form
        className="grid gap-3 px-2"
        onSubmit={(e) => {
          e.preventDefault();
          onSave(name)
            .then(onClose)
            .catch((x) => setErr(errorMessage(x)));
        }}
      >
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoFocus
          aria-label="Playlist name"
          placeholder="Playlist name"
          className="field h-11 px-3 rounded-[var(--r-md)] t-body bidi"
        />
        {err && (
          <p className="t-caption" style={{ color: "var(--red)" }}>
            {err}
          </p>
        )}
        <button
          type="submit"
          disabled={!name.trim()}
          className="pressable btn-primary h-11 rounded-[var(--r-md)] t-label"
        >
          {action}
        </button>
      </form>
    </Sheet>
  );
}
