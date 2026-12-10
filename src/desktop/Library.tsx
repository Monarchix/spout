/**
 * The Windows library: the phone's songs, albums, artists and playlists
 * (lib/music.ts), laid out for a mouse and keyboard. Click selects (Ctrl and
 * Shift as in Explorer), double-click plays, right-click opens the menu,
 * Delete sends to the Recycle Bin, and a side panel shows details and tags.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowLeft,
  FolderOpen,
  LayoutGrid,
  Library as LibraryIcon,
  List,
  ListEnd,
  ListPlus,
  Plus,
  ListStart,
  MinusCircle,
  Pencil,
  Play,
  Shuffle,
  Trash2,
  X,
} from "lucide-react";

import { api, errorMessage, type LibrarySong, type Playlist } from "../api";
import { Cover, PlaylistPicker, SongDetails, trashSongs, type Notify } from "../components/music";
import { Button, EmptyState, SearchField } from "../components/ui";
import { Select } from "../components/extra";
import { duration, plural } from "../lib/format";
import {
  albumsOf,
  artistLine,
  artistNames,
  artistsOf,
  matches,
  playlistSongs,
  reloadPlaylists,
  sortSongs,
  useLibrary,
  type SortKey,
} from "../lib/music";
import { player, usePlayer } from "../lib/player";
import { isMac, modKey, TRASH } from "../lib/platform";
import { settle, exit as exitT } from "../lib/motion";
import { click, contextTarget, empty, move, prune, type Selection } from "./selection";

export type LibraryTab = "songs" | "albums" | "artists" | "playlists";
export type LibraryPage = { kind: "album"; key: string } | { kind: "artist"; name: string } | { kind: "playlist"; name: string };
type View = "grid" | "list";

const PARENT: Record<LibraryPage["kind"], string> = { album: "Albums", artist: "Artists", playlist: "Playlists" };
const TAB_LABEL: Record<LibraryTab, string> = { songs: "Songs", albums: "Albums", artists: "Artists", playlists: "Playlists" };
const SORTS: { id: SortKey; label: string }[] = [
  { id: "added", label: "Recently added" },
  { id: "title", label: "Title" },
  { id: "artist", label: "Artist" },
  { id: "duration", label: "Longest" },
];
const VIEW_KEY = "spout.libraryView";
const total = (songs: LibrarySong[]) => songs.reduce((t, s) => t + (s.duration ?? 0), 0);

// ── Context menu ───────────────────────────────────────────────────────────

type MenuItem = { label: string; icon: typeof Play; run: () => void; danger?: boolean; hint?: string } | "-";

function ContextMenu({ at, items, onClose }: { at: { x: number; y: number }; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState(at);
  useEffect(() => {
    // Keep the menu inside the window.
    const r = ref.current?.getBoundingClientRect();
    if (r) setPos({ x: Math.min(at.x, innerWidth - r.width - 8), y: Math.min(at.y, innerHeight - r.height - 8) });
    ref.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const away = (e: Event) => !ref.current?.contains(e.target as Node) && onClose();
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("blur", onClose);
    window.addEventListener("resize", onClose);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("blur", onClose);
      window.removeEventListener("resize", onClose);
    };
  }, [at, onClose]);
  const buttons = () => [...(ref.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
  return (
    <div
      ref={ref}
      role="menu"
      className="context-menu fixed z-50 min-w-[220px] p-1 rounded-[var(--r-md)]"
      style={{ left: pos.x, top: pos.y }}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        const all = buttons();
        const i = all.indexOf(document.activeElement as HTMLButtonElement);
        if (e.key === "Escape") onClose();
        else if (e.key === "ArrowDown") all[(i + 1) % all.length]?.focus();
        else if (e.key === "ArrowUp") all[(i - 1 + all.length) % all.length]?.focus();
        else return;
        e.preventDefault();
      }}
    >
      {items.map((it, i) =>
        it === "-" ? (
          <div key={i} className="my-1 h-px" style={{ background: "var(--hairline)" }} />
        ) : (
          <button
            key={it.label}
            type="button"
            role="menuitem"
            className="menu-item w-full flex items-center gap-2.5 h-8 px-2.5 rounded-[var(--r-sm)] t-body text-left"
            style={{ color: it.danger ? "var(--red)" : undefined }}
            onClick={() => {
              onClose();
              it.run();
            }}
          >
            <it.icon size={14} aria-hidden style={{ color: it.danger ? "var(--red)" : "var(--fg-secondary)" }} />
            <span className="flex-1">{it.label}</span>
            {it.hint && <span className="t-caption">{it.hint}</span>}
          </button>
        ),
      )}
    </div>
  );
}

// ── Dialog ─────────────────────────────────────────────────────────────────

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center" role="dialog" aria-modal="true" aria-label={title}>
      <motion.div
        className="absolute inset-0"
        style={{ background: "rgba(0,0,0,0.35)" }}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0, transition: exitT }}
        onClick={onClose}
      />
      <motion.div
        className="relative w-[420px] max-w-[calc(100vw-32px)] max-h-[70vh] flex flex-col rounded-[var(--r-lg)]"
        style={{ background: "var(--raised)", boxShadow: "var(--shadow-lg)" }}
        initial={{ opacity: 0, scale: 0.97 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.98, transition: exitT }}
        transition={settle}
        onKeyDown={(e) => e.key === "Escape" && onClose()}
      >
        <div className="flex items-center justify-between pl-4 pr-2 h-12 shrink-0">
          <span className="t-title">{title}</span>
          <Button variant="plain" size="sm" label="Close" onClick={onClose}>
            <X size={14} aria-hidden />
          </Button>
        </div>
        <div className="overflow-auto px-3 pb-3">{children}</div>
      </motion.div>
    </div>
  );
}

// ── Songs: grid or list ────────────────────────────────────────────────────

function useView(): [View, (v: View) => void] {
  const [view, setView] = useState<View>(() => (localStorage.getItem(VIEW_KEY) === "list" ? "list" : "grid"));
  return [
    view,
    (v) => {
      localStorage.setItem(VIEW_KEY, v);
      setView(v);
    },
  ];
}

function Equalizer() {
  return (
    <span className="eq inline-flex items-end gap-[2px] h-3 mr-1.5 align-[-1px]" aria-label="Playing">
      <i />
      <i />
      <i />
    </span>
  );
}

/** One list of songs with selection, keyboard and the right-click menu. */
function SongCollection({
  songs,
  view,
  sel,
  setSel,
  onMenu,
  onDelete,
  numbered,
  noAlbum,
}: {
  songs: LibrarySong[];
  view: View;
  sel: Selection;
  setSel: (s: Selection) => void;
  onMenu: (e: React.MouseEvent, song: LibrarySong) => void;
  onDelete: () => void;
  numbered?: boolean;
  /** On an album's own page every row would repeat its name. */
  noAlbum?: boolean;
}) {
  const p = usePlayer();
  const ref = useRef<HTMLDivElement>(null);
  const order = useMemo(() => songs.map((s) => s.path), [songs]);

  useEffect(() => {
    if (sel.cursor) ref.current?.querySelector(`[data-key="${CSS.escape(sel.cursor)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [sel.cursor]);

  const columns = () => {
    if (view === "list" || !ref.current) return 1;
    return getComputedStyle(ref.current).gridTemplateColumns.split(" ").length;
  };

  const onKey = (e: React.KeyboardEvent) => {
    const k = e.key;
    if (k === "ArrowDown" || k === "ArrowUp" || (view === "grid" && (k === "ArrowLeft" || k === "ArrowRight"))) {
      const step = k === "ArrowRight" ? 1 : k === "ArrowLeft" ? -1 : (k === "ArrowDown" ? 1 : -1) * columns();
      setSel(move(sel, order, step, e.shiftKey));
    } else if (k === "Home" || k === "End") {
      setSel(move(sel, order, k === "Home" ? -order.length : order.length, e.shiftKey));
    } else if (k === "Enter" && sel.cursor) {
      player.playAll(songs, Math.max(0, order.indexOf(sel.cursor)));
    } else if (k === "a" && modKey(e)) {
      setSel({ keys: new Set(order), anchor: order[0] ?? null, cursor: sel.cursor ?? order[0] ?? null });
    } else if ((k === "Delete" || (isMac && k === "Backspace" && e.metaKey)) && sel.keys.size > 0) {
      onDelete();
    } else if (k === "Escape" && sel.keys.size > 0) {
      setSel(empty);
    } else return;
    e.preventDefault();
  };

  const item = (s: LibrarySong, i: number) => {
    const selected = sel.keys.has(s.path);
    const current = p.path === s.path;
    const common = {
      "data-key": s.path,
      role: "option",
      "aria-selected": selected,
      className: `song-item ${view}`,
      onMouseDown: (e: React.MouseEvent) => {
        if (e.button !== 0) return;
        if (e.shiftKey) e.preventDefault(); // no text selection on Shift+click
        setSel(click(sel, order, s.path, { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey }));
      },
      onDoubleClick: () => player.playAll(songs, i),
      onContextMenu: (e: React.MouseEvent) => {
        e.preventDefault();
        setSel(contextTarget(sel, s.path));
        onMenu(e, s);
      },
      title: `${s.title} — ${artistLine(s.artist)}`,
    };
    const name = (
      <span className="t-label truncate bidi block" style={{ color: current ? "var(--tint-text)" : undefined }}>
        {current && p.playing && <Equalizer />}
        {s.title}
      </span>
    );
    if (view === "grid")
      return (
        <div key={s.path} {...common}>
          <Cover path={s.path} size={320} className="w-full aspect-square" radius="var(--r-lg)" />
          <div className="mt-2 min-w-0 px-0.5">
            {name}
            <span className="t-caption truncate bidi block">{artistLine(s.artist) || "—"}</span>
          </div>
        </div>
      );
    return (
      <div key={s.path} {...common}>
        {numbered ? (
          <span className="t-caption tnum text-center">{s.track ?? "–"}</span>
        ) : (
          <Cover path={s.path} size={96} className="w-8 h-8" radius="var(--r-sm)" />
        )}
        {name}
        <span className="t-body truncate bidi" style={{ color: "var(--fg-secondary)" }}>
          {s.artist || "—"}
        </span>
        <span className="t-body truncate bidi" style={{ color: "var(--fg-secondary)" }}>
          {s.album || "—"}
        </span>
        <span className="t-body tnum text-right" style={{ color: "var(--fg-secondary)" }}>
          {duration(s.duration)}
        </span>
      </div>
    );
  };

  return (
    <div
      ref={ref}
      role="listbox"
      aria-multiselectable="true"
      aria-label="Songs"
      tabIndex={0}
      onKeyDown={onKey}
      className={`song-collection ${view}${noAlbum ? " no-album" : ""}`}
      onMouseDown={(e) => e.target === e.currentTarget && setSel(empty)}
    >
      {view === "list" && (
        <div className="song-item list head t-caption" aria-hidden>
          <span>{numbered ? "#" : ""}</span>
          <span>Title</span>
          <span>Artist</span>
          <span>Album</span>
          <span className="text-right">Length</span>
        </div>
      )}
      {songs.map(item)}
    </div>
  );
}

// ── Albums, artists, playlists ─────────────────────────────────────────────

type GroupSort = "name" | "songs" | "added";
type Group = { id: string; title: string; sub: string; cover: string | undefined; songs: LibrarySong[] };

function GroupCollection({
  groups,
  view,
  onOpen,
  onMenu,
}: {
  groups: Group[];
  view: View;
  onOpen: (g: Group) => void;
  onMenu: (e: React.MouseEvent, g: Group) => void;
}) {
  return (
    <div className={`group-collection ${view}`}>
      {groups.map((g) => (
        <button
          key={g.id}
          type="button"
          className={`group-item ${view} pressable text-left min-w-0`}
          onClick={() => onOpen(g)}
          onContextMenu={(e) => {
            e.preventDefault();
            onMenu(e, g);
          }}
          title={g.title}
        >
          <Cover
            path={g.cover}
            size={view === "grid" ? 320 : 96}
            className={view === "grid" ? "w-full aspect-square" : "w-10 h-10"}
            radius={view === "grid" ? "var(--r-lg)" : "var(--r-sm)"}
          />
          <span className={`min-w-0 block ${view === "grid" ? "mt-2" : ""}`}>
            <span className="t-label block truncate bidi">{g.title}</span>
            <span className="t-caption block truncate bidi">{g.sub}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

// ── The screen ─────────────────────────────────────────────────────────────

export function DesktopLibrary({
  tab,
  page,
  onPage,
  notify,
  onAdd,
}: {
  tab: LibraryTab;
  page: LibraryPage | null;
  onPage: (p: LibraryPage | null) => void;
  notify: Notify;
  onAdd: () => void;
}) {
  const { songs, playlists, loaded, error } = useLibrary();
  const [view, setView] = useView();
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortKey>("added");
  const [sel, setSel] = useState<Selection>(empty);
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; items: MenuItem[] } | null>(null);
  const [dialog, setDialog] = useState<
    | { kind: "delete"; songs: LibrarySong[] }
    | { kind: "playlist"; songs: LibrarySong[] }
    | { kind: "rename"; name: string }
    | { kind: "create" }
    | { kind: "drop"; name: string }
    | { kind: "tags"; song: LibrarySong }
    | null
  >(null);
  const [busy, setBusy] = useState(false);
  const [groupSort, setGroupSort] = useState<GroupSort>("name");

  const albums = useMemo(() => albumsOf(songs), [songs]);
  const artists = useMemo(() => artistsOf(songs), [songs]);

  useEffect(() => setSel(empty), [tab, page]);

  // What is listed now.
  let title = TAB_LABEL[tab];
  let sub = "";
  let header: { cover?: string; songs: LibrarySong[] } | null = null;
  let listed: LibrarySong[] = [];
  let groups: Group[] | null = null;
  let numbered = false;
  let openPlaylist: Playlist | undefined;

  if (page?.kind === "album") {
    const a = albums.find((x) => x.key === page.key);
    title = a?.name ?? "Album";
    listed = a?.songs ?? [];
    numbered = listed.some((s) => s.track);
    sub = a ? `${artistLine(a.artist)} · ${plural(listed.length, "song")} · ${duration(total(listed))}` : "";
    header = { cover: listed[0]?.path, songs: listed };
  } else if (page?.kind === "artist") {
    const a = artists.find((x) => x.name === page.name);
    title = page.name;
    listed = a ? sortSongs(a.songs, "title") : [];
    const theirs = albums.filter((al) => artistNames(al.artist).some((n) => n.toLowerCase() === page.name.toLowerCase()));
    sub = [plural(listed.length, "song"), theirs.length ? plural(theirs.length, "album") : ""].filter(Boolean).join(" · ");
    header = { cover: listed[0]?.path, songs: listed };
  } else if (page?.kind === "playlist") {
    openPlaylist = playlists.find((p) => p.name === page.name);
    title = page.name;
    listed = openPlaylist ? playlistSongs(openPlaylist, songs) : [];
    sub = `${plural(listed.length, "song")} · ${duration(total(listed))}`;
    header = { cover: listed[0]?.path, songs: listed };
  } else if (tab === "songs") {
    listed = sortSongs(songs.filter((s) => matches(s, query)), sort);
    sub = `${plural(songs.length, "song")} · ${duration(total(songs))}`;
  } else {
    const q = query.trim().toLowerCase();
    const all: Group[] =
      tab === "albums"
        ? albums.map((a) => ({ id: a.key, title: a.name, sub: artistLine(a.artist), cover: a.songs[0]?.path, songs: a.songs }))
        : tab === "artists"
          ? artists.map((a) => ({ id: a.name, title: a.name, sub: plural(a.songs.length, "song"), cover: a.songs[0]?.path, songs: a.songs }))
          : playlists.map((p) => {
              const s = playlistSongs(p, songs);
              return { id: p.name, title: p.name, sub: plural(s.length, "song"), cover: s[0]?.path, songs: s };
            });
    const newest = (g: Group) => Math.max(0, ...g.songs.map((s) => s.modified));
    groups = all
      .filter((g) => !q || `${g.title}\n${g.sub}`.toLowerCase().includes(q))
      .sort((a, b) =>
        groupSort === "songs"
          ? b.songs.length - a.songs.length
          : groupSort === "added"
            ? newest(b) - newest(a)
            : a.title.localeCompare(b.title),
      );
    sub = plural(all.length, tab.slice(0, -1));
  }

  // An empty Playlists tab has nothing to search or lay out, only something to make.
  const nothingYet = !page && tab === "playlists" && playlists.length === 0;
  const order = listed.map((s) => s.path);
  useEffect(() => setSel((s) => prune(s, order)), [order.join("\n")]); // eslint-disable-line react-hooks/exhaustive-deps
  const chosen = listed.filter((s) => sel.keys.has(s.path));

  const reveal = (s: LibrarySong) => api.revealFile(s.path).catch((e) => notify("Could not show it", errorMessage(e), "red"));
  const removeFromPlaylist = async (paths: string[]) => {
    if (!openPlaylist) return;
    const gone = new Set(paths);
    try {
      await api.savePlaylist(openPlaylist.name, openPlaylist.songs.filter((p) => !gone.has(p)));
      await reloadPlaylists();
      notify(`Removed from ${openPlaylist.name}`, plural(paths.length, "song"));
    } catch (e) {
      notify("Playlist not saved", errorMessage(e), "red");
    }
  };

  const songMenu = (e: React.MouseEvent, s: LibrarySong) => {
    const list = sel.keys.has(s.path) && chosen.length > 0 ? chosen : [s];
    const one = list.length === 1;
    const n = one ? "" : ` ${list.length} songs`;
    setMenu({
      at: { x: e.clientX, y: e.clientY },
      items: [
        { label: `Play${n}`, icon: Play, run: () => (one ? player.playAll(listed, listed.indexOf(s)) : player.playAll(list)), hint: one ? "Double-click" : undefined },
        { label: "Play next", icon: ListStart, run: () => (player.playNext(list), notify("Playing next", one ? s.title : plural(list.length, "song"))) },
        { label: "Add to queue", icon: ListEnd, run: () => (player.append(list), notify("Added to the queue", one ? s.title : plural(list.length, "song"))) },
        { label: "Add to playlist…", icon: ListPlus, run: () => setDialog({ kind: "playlist", songs: list }) },
        "-",
        ...(one
          ? ([
              { label: "Edit tags…", icon: Pencil, run: () => setDialog({ kind: "tags", song: s }) },
              { label: "Show in folder", icon: FolderOpen, run: () => void reveal(s) },
            ] as MenuItem[])
          : []),
        ...(openPlaylist
          ? ([{ label: `Remove from ${openPlaylist.name}`, icon: MinusCircle, run: () => void removeFromPlaylist(list.map((x) => x.path)) }] as MenuItem[])
          : []),
        { label: `Move to the ${TRASH}`, icon: Trash2, danger: true, hint: isMac ? "⌘⌫" : "Del", run: () => setDialog({ kind: "delete", songs: list }) },
      ],
    });
  };

  const groupMenu = (e: React.MouseEvent, g: Group) =>
    setMenu({
      at: { x: e.clientX, y: e.clientY },
      items: [
        { label: "Play", icon: Play, run: () => player.playAll(g.songs) },
        { label: "Shuffle", icon: Shuffle, run: () => player.playAll(g.songs, 0, true) },
        { label: "Play next", icon: ListStart, run: () => (player.playNext(g.songs), notify("Playing next", g.title)) },
        { label: "Add to queue", icon: ListEnd, run: () => (player.append(g.songs), notify("Added to the queue", g.title)) },
        ...(tab === "playlists"
          ? ([
              "-",
              { label: "Rename…", icon: Pencil, run: () => setDialog({ kind: "rename", name: g.id }) },
              { label: "Delete playlist…", icon: Trash2, danger: true, run: () => setDialog({ kind: "drop", name: g.id }) },
            ] as MenuItem[])
          : []),
      ],
    });

  const openGroup = (g: Group) =>
    onPage(tab === "albums" ? { kind: "album", key: g.id } : tab === "artists" ? { kind: "artist", name: g.id } : { kind: "playlist", name: g.id });

  const trash = async (list: LibrarySong[]) => {
    setBusy(true);
    await trashSongs(list, notify);
    setBusy(false);
    setDialog(null);
  };

  // ── Empty library ──
  if (loaded && songs.length === 0) {
    return (
      <div className="flex-1 min-h-0 flex flex-col">
        <div className="shrink-0 px-6 pt-5 pb-3" data-tauri-drag-region>
          <h1 className="t-display">{TAB_LABEL[tab]}</h1>
        </div>
        <div className="flex-1 grid place-items-center p-8 pb-24">
        <EmptyState
          icon={<LibraryIcon size={24} />}
          title={error ? "The songs folder could not be read" : "No songs yet"}
          body={error ?? "Songs you download appear here with their covers, ready to play."}
          action={
            <Button variant="primary" onClick={onAdd}>
              Add links
            </Button>
          }
        />
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 flex">
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Title row: stays put while the body scrolls. */}
        <div className="library-head shrink-0 flex flex-wrap items-center gap-x-3 gap-y-2 px-6 pt-5 pb-3" data-tauri-drag-region>
          {page && (
            <Button variant="plain" label="Back" onClick={() => onPage(null)}>
              <ArrowLeft size={16} aria-hidden />
            </Button>
          )}
          {page ? (
            // On an album, artist or playlist page the title is in the page's own head below.
            <div className="flex-1 t-label" style={{ color: "var(--fg-secondary)" }} data-tauri-drag-region>
              {PARENT[page.kind]}
            </div>
          ) : (
            // The title keeps its room; in a narrow window the controls wrap below it.
            <div className="min-w-[160px] flex-1" data-tauri-drag-region>
              <h1 className="t-display truncate bidi">{title}</h1>
              <div className="t-caption tnum truncate mt-1">{loaded ? sub : "Reading your songs…"}</div>
            </div>
          )}
          {!page && !nothingYet && (
            // Search gives up width (240 down to 140 px) before anything wraps.
            <div className="min-w-[140px] max-w-[240px] flex-1 [&>div]:!w-full">
              <SearchField
                value={query}
                onChange={setQuery}
                placeholder={`Search ${TAB_LABEL[tab].toLowerCase()}`}
                label={`Search ${TAB_LABEL[tab].toLowerCase()}`}
              />
            </div>
          )}
          {!page && tab === "songs" && (
            <Select variant="quiet" label="Sort songs" value={sort} onChange={(v) => setSort(v as SortKey)} options={SORTS.map((o) => ({ value: o.id, label: o.label }))} />
          )}
          {!page && (tab === "albums" || tab === "artists") && (
            <Select
              variant="quiet"
              label={`Sort ${TAB_LABEL[tab].toLowerCase()}`}
              value={groupSort}
              onChange={(v) => setGroupSort(v as GroupSort)}
              options={[
                { value: "name", label: "Name" },
                { value: "songs", label: "Most songs" },
                { value: "added", label: "Recently added" },
              ]}
            />
          )}
          {!page && tab === "playlists" && (
            <Button variant={nothingYet ? "primary" : "secondary"} onClick={() => setDialog({ kind: "create" })}>
              <Plus size={13} aria-hidden />
              New playlist
            </Button>
          )}
          {!nothingYet && !page && (
          <div className="segmented flex p-0.5 rounded-[var(--r-md)]" role="group" aria-label="View">
            {(["grid", "list"] as View[]).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={view === v}
                title={v === "grid" ? "Grid" : "List"}
                aria-label={v === "grid" ? "Grid" : "List"}
                onClick={() => setView(v)}
                className="pressable grid place-items-center h-7 w-8 rounded-[var(--r-sm)]"
              >
                {v === "grid" ? <LayoutGrid size={14} aria-hidden /> : <List size={14} aria-hidden />}
              </button>
            ))}
          </div>
          )}
          <Button variant="plain" label="Open songs folder" onClick={() => api.openOutputFolder().catch((e) => notify("Could not open it", errorMessage(e), "red"))}>
            <FolderOpen size={15} aria-hidden />
          </Button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto px-6 pt-1 pb-8">
          {header && (
            <div className="page-hero flex items-end gap-6 pt-1 pb-6">
              <Cover path={header.cover} size={320} className="page-hero-art w-40 h-40" radius="var(--r-lg)" eager />
              <div className="min-w-0 pb-0.5">
                <h1 className="page-hero-title bidi">{title}</h1>
                <div className="t-body tnum truncate mt-1.5" style={{ color: "var(--fg-secondary)" }}>
                  {sub}
                </div>
                <div className="flex flex-wrap gap-2 mt-4">
                  <Button variant="primary" disabled={header.songs.length === 0} onClick={() => player.playAll(header.songs)}>
                    Play
                  </Button>
                  <Button disabled={header.songs.length === 0} onClick={() => player.playAll(header.songs, 0, true)}>
                    Shuffle
                  </Button>
                  {openPlaylist && (
                    <>
                      <Button variant="plain" onClick={() => setDialog({ kind: "rename", name: openPlaylist!.name })}>
                        Rename
                      </Button>
                      <Button variant="plain" onClick={() => setDialog({ kind: "drop", name: openPlaylist!.name })}>
                        Delete
                      </Button>
                    </>
                  )}
                </div>
              </div>
            </div>
          )}
          {page?.kind === "artist" && (
            <ArtistAlbums name={page.name} albums={albums} view="grid" onOpen={(key) => onPage({ kind: "album", key })} />
          )}

          {groups !== null ? (
            groups.length > 0 ? (
              <GroupCollection groups={groups} view={view} onOpen={openGroup} onMenu={groupMenu} />
            ) : (
              <div className="t-body py-16 text-center" style={{ color: "var(--fg-secondary)" }}>
                {query
                  ? `Nothing matches “${query}”.`
                  : tab === "playlists"
                    ? "No playlists yet. Make one with New playlist, or right-click songs and choose Add to playlist."
                    : tab === "albums"
                      ? "No albums yet. Songs without an album tag are under Songs."
                      : "Nothing here yet."}
              </div>
            )
          ) : listed.length > 0 ? (
            <SongCollection
              songs={listed}
              view={page ? "list" : view}
              sel={sel}
              setSel={setSel}
              onMenu={songMenu}
              onDelete={() => setDialog({ kind: "delete", songs: chosen })}
              numbered={numbered}
              noAlbum={page?.kind === "album"}
            />
          ) : (
            <div className="t-body py-16 text-center" style={{ color: "var(--fg-secondary)" }}>
              {query ? `No songs match “${query}”.` : page?.kind === "playlist" ? "This playlist is empty. Right-click songs and choose Add to playlist." : "Nothing here."}
            </div>
          )}
        </div>
      </div>

      {menu && <ContextMenu at={menu.at} items={menu.items} onClose={() => setMenu(null)} />}

      <AnimatePresence>
        {dialog?.kind === "delete" && (
          <Dialog title={`Move to the ${TRASH}?`} onClose={() => setDialog(null)}>
            <p className="t-body px-1">
              {dialog.songs.length === 1 ? (
                <>
                  <strong className="bidi">{dialog.songs[0].title}</strong> goes
                </>
              ) : (
                <>{plural(dialog.songs.length, "song")} go</>
              )}{" "}
              to the {TRASH}. You can restore {dialog.songs.length === 1 ? "it" : "them"} from there.
            </p>
            <div className="flex justify-end gap-2 mt-4">
              <Button onClick={() => setDialog(null)}>Keep</Button>
              <AutoFocus>
                <Button variant="danger" loading={busy} onClick={() => void trash(dialog.songs)}>
                  Move to the {TRASH}
                </Button>
              </AutoFocus>
            </div>
          </Dialog>
        )}
        {dialog?.kind === "tags" && (
          <Dialog title="Edit tags" onClose={() => setDialog(null)}>
            <div className="px-1 pb-1">
              <SongDetails song={dialog.song} notify={notify} onSaved={() => setDialog(null)} />
            </div>
          </Dialog>
        )}
        {dialog?.kind === "playlist" && (
          <Dialog title={`Add ${dialog.songs.length === 1 ? "to" : `${dialog.songs.length} songs to`} a playlist`} onClose={() => setDialog(null)}>
            <PlaylistPicker
              songs={dialog.songs}
              notify={notify}
              onDone={(name) => {
                notify(`Added to ${name}`, dialog.songs.length === 1 ? dialog.songs[0].title : plural(dialog.songs.length, "song"));
                setDialog(null);
              }}
            />
          </Dialog>
        )}
        {dialog?.kind === "rename" && (
          <Dialog title="Rename playlist" onClose={() => setDialog(null)}>
            <RenameForm
              from={dialog.name}
              onDone={async (to) => {
                try {
                  await api.renamePlaylist(dialog.name, to);
                  await reloadPlaylists();
                  if (page?.kind === "playlist") onPage({ kind: "playlist", name: to.trim() });
                  setDialog(null);
                } catch (e) {
                  notify("Not renamed", errorMessage(e), "red");
                }
              }}
            />
          </Dialog>
        )}
        {dialog?.kind === "create" && (
          <Dialog title="New playlist" onClose={() => setDialog(null)}>
            <RenameForm
              from=""
              action="Create"
              onDone={async (name) => {
                try {
                  await api.savePlaylist(name.trim(), []);
                  await reloadPlaylists();
                  setDialog(null);
                  onPage({ kind: "playlist", name: name.trim() });
                } catch (e) {
                  notify("Playlist not made", errorMessage(e), "red");
                }
              }}
            />
          </Dialog>
        )}
        {dialog?.kind === "drop" && (
          <Dialog title="Delete this playlist?" onClose={() => setDialog(null)}>
            <p className="t-body px-1">
              The list <strong className="bidi">{dialog.name}</strong> is deleted. Its songs stay in your library.
            </p>
            <div className="flex justify-end gap-2 mt-4">
              <Button onClick={() => setDialog(null)}>Keep</Button>
              <Button
                variant="danger"
                onClick={async () => {
                  try {
                    await api.deletePlaylist(dialog.name);
                    await reloadPlaylists();
                    if (page?.kind === "playlist") onPage(null);
                    setDialog(null);
                  } catch (e) {
                    notify("Not deleted", errorMessage(e), "red");
                  }
                }}
              >
                Delete playlist
              </Button>
            </div>
          </Dialog>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Focus the one control inside on mount: Enter confirms what Delete asked. */
function AutoFocus({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => ref.current?.querySelector("button")?.focus(), []);
  return <span ref={ref}>{children}</span>;
}

function RenameForm({ from, onDone, action = "Rename" }: { from: string; onDone: (to: string) => void; action?: string }) {
  const [name, setName] = useState(from);
  return (
    <form
      className="flex gap-2 px-1"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim() && name.trim() !== from) onDone(name);
      }}
    >
      <input
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        aria-label="Playlist name"
        className="field flex-1 h-8 px-2.5 rounded-[var(--r-md)] t-body bidi"
      />
      <button type="submit" disabled={!name.trim() || name.trim() === from} className="pressable h-8 px-3 rounded-[var(--r-md)] t-label btn-primary disabled:opacity-40">
        {action}
      </button>
    </form>
  );
}

function ArtistAlbums({
  name,
  albums,
  view,
  onOpen,
}: {
  name: string;
  albums: ReturnType<typeof albumsOf>;
  view: View;
  onOpen: (key: string) => void;
}) {
  const theirs = albums.filter((a) => artistNames(a.artist).some((n) => n.toLowerCase() === name.toLowerCase()));
  if (theirs.length === 0) return null;
  return (
    <div className="pb-6">
      <h2 className="t-title mb-3">Albums</h2>
      <GroupCollection
        groups={theirs.map((a) => ({ id: a.key, title: a.name, sub: plural(a.songs.length, "song"), cover: a.songs[0]?.path, songs: a.songs }))}
        view={view}
        onOpen={(g) => onOpen(g.id)}
        onMenu={() => {}}
      />
      <h2 className="t-title mt-6 mb-1">Songs</h2>
    </div>
  );
}
