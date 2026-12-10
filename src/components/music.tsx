/** The phone's music player and library pieces. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion, Reorder, useDragControls } from "motion/react";
import {
  ChevronDown,
  GripVertical,
  ListEnd,
  ListMusic,
  ListPlus,
  ListStart,
  Music2,
  MoreVertical,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Share2,
  Shuffle,
  SkipBack,
  SkipForward,
  Trash2,
  Info,
  X,
  Plus,
  Check,
  MinusCircle,
} from "lucide-react";

import { api, errorMessage, type HistoryEntry, type LibrarySong } from "../api";
import { useBack } from "../lib/back";
import { bytes, duration, plural } from "../lib/format";
import {
  artistLine,
  forgetCover,
  playlistSongs,
  reloadLibrary,
  reloadPlaylists,
  useCover,
  useLibrary,
} from "../lib/music";
import { player, usePlayer, useQueue } from "../lib/player";
import { sheet as sheetT, exit as exitT } from "../lib/motion";
import { TRASH } from "../lib/platform";
import { Seek } from "./Seek";

export type Notify = (title: string, body?: string, tone?: "green" | "red" | "amber" | "tint") => void;

// ── Cover art ──────────────────────────────────────────────────────────────

/** Thumbnails load when the tile scrolls into view. */
export function Cover({
  path,
  size = 96,
  className = "",
  radius = "var(--r-md)",
  eager = false,
}: {
  path: string | null | undefined;
  size?: number;
  className?: string;
  radius?: string;
  eager?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(eager);
  useEffect(() => {
    if (seen || !ref.current) return;
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setSeen(true), { rootMargin: "200px" });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [seen]);
  const url = useCover(path, size, seen);
  return (
    <div
      ref={ref}
      className={`cover relative overflow-hidden shrink-0 grid place-items-center ${className}`}
      style={{ borderRadius: radius }}
      aria-hidden
    >
      {url ? (
        <img src={url} alt="" className="absolute inset-0 w-full h-full object-cover" draggable={false} />
      ) : (
        <Music2 className="w-[38%] h-[38%] max-w-12 max-h-12" style={{ color: "var(--fg-tertiary)" }} />
      )}
    </div>
  );
}

// ── Long press ─────────────────────────────────────────────────────────────

/** Tap and hold, without the tap firing as well. Moving cancels (a scroll). */
export function usePress(onTap: () => void, onHold: () => void) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const held = useRef(false);
  const start = useRef<[number, number]>([0, 0]);
  const cancel = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  return {
    onPointerDown: (e: React.PointerEvent) => {
      held.current = false;
      start.current = [e.clientX, e.clientY];
      cancel();
      timer.current = setTimeout(() => {
        held.current = true;
        navigator.vibrate?.(12);
        onHold();
      }, 420);
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (Math.hypot(e.clientX - start.current[0], e.clientY - start.current[1]) > 8) cancel();
    },
    onPointerUp: () => {
      cancel();
      // The release after a hold would click whatever moved under the finger.
      if (held.current) {
        const swallow = (e: Event) => e.stopPropagation();
        window.addEventListener("click", swallow, { capture: true, once: true });
        setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 400);
      }
    },
    onPointerCancel: cancel,
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
    onClick: () => {
      if (!held.current) onTap();
    },
  };
}

// ── Rows ───────────────────────────────────────────────────────────────────

export function SongRow({
  song,
  onPlay,
  onSelect,
  onMore,
  selecting,
  selected,
  lead,
}: {
  song: LibrarySong;
  onPlay: () => void;
  onSelect: () => void;
  onMore: () => void;
  selecting: boolean;
  selected: boolean;
  /** Track number instead of the cover (album pages). */
  lead?: ReactNode;
}) {
  const p = usePlayer();
  const current = p.path === song.path;
  const press = usePress(selecting ? onSelect : onPlay, onSelect);
  return (
    <div
      className="song-row pressable flex items-center gap-3 pl-1 pr-0 py-1.5 rounded-[var(--r-md)] select-none"
      style={{ background: selected ? "var(--tint-quiet)" : undefined }}
      role="button"
      tabIndex={0}
      aria-pressed={selecting ? selected : undefined}
      onKeyDown={(e) => e.key === "Enter" && (selecting ? onSelect() : onPlay())}
      {...press}
    >
      {selecting ? (
        <span
          className="grid place-items-center w-12 h-12 shrink-0"
          aria-hidden
          style={{ color: selected ? "var(--tint)" : "var(--fg-tertiary)" }}
        >
          <span
            className="grid place-items-center w-6 h-6 rounded-full"
            style={{
              background: selected ? "var(--tint)" : "transparent",
              boxShadow: selected ? undefined : "inset 0 0 0 1.5px var(--hairline-strong)",
            }}
          >
            {selected && <Check size={15} color="#fff" />}
          </span>
        </span>
      ) : (
        (lead ?? <Cover path={song.path} size={96} className="w-12 h-12" />)
      )}
      <div className="min-w-0 flex-1">
        <div className="t-label truncate bidi" style={{ color: current ? "var(--tint)" : "var(--fg)" }}>
          {current && p.playing && <EqualizerMark />}
          {song.title}
        </div>
        <div className="t-caption truncate bidi">
          {artistLine(song.artist)}
          {song.duration ? ` · ${duration(song.duration)}` : ""}
        </div>
      </div>
      {!selecting && (
        <button
          type="button"
          className="pressable grid place-items-center w-11 h-11 shrink-0 rounded-full"
          aria-label={`More for ${song.title}`}
          onClick={(e) => {
            e.stopPropagation();
            onMore();
          }}
          onPointerDown={(e) => e.stopPropagation()}
          style={{ color: "var(--fg-secondary)" }}
        >
          <MoreVertical size={18} aria-hidden />
        </button>
      )}
    </div>
  );
}

/** Three bars that move while this song plays. */
function EqualizerMark() {
  return (
    <span className="eq inline-flex items-end gap-[2px] h-3 mr-1.5 align-[-1px]" aria-label="Playing">
      <i />
      <i />
      <i />
    </span>
  );
}

/** A square tile: albums, artists and playlists. */
export function Tile({
  path,
  title,
  sub,
  onOpen,
  round,
}: {
  path: string | undefined;
  title: string;
  sub: string;
  onOpen: () => void;
  round?: boolean;
}) {
  return (
    <button type="button" onClick={onOpen} className="tile pressable text-left min-w-0">
      <Cover path={path} size={320} className="w-full aspect-square" radius={round ? "50%" : "var(--r-lg)"} />
      <div className={`mt-2 min-w-0 ${round ? "text-center" : ""}`}>
        <div className="t-label truncate bidi">{title}</div>
        <div className="t-caption truncate bidi">{sub}</div>
      </div>
    </button>
  );
}

// ── Sheets ─────────────────────────────────────────────────────────────────

export function Sheet({
  open,
  onClose,
  title,
  children,
  tall,
}: {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  children: ReactNode;
  tall?: boolean;
}) {
  useBack(open, onClose);
  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex flex-col justify-end" role="dialog" aria-modal="true">
          <motion.div
            className="absolute inset-0"
            style={{ background: "rgba(0,0,0,0.5)" }}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, transition: exitT }}
            onClick={onClose}
          />
          <motion.div
            className="sheet relative w-full max-w-[640px] mx-auto flex flex-col rounded-t-[var(--r-xl)]"
            style={{ background: "var(--raised)", maxHeight: tall ? "92%" : "82%" }}
            initial={{ y: "100%" }}
            animate={{ y: 0 }}
            exit={{ y: "100%", transition: exitT }}
            transition={sheetT}
            drag="y"
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0, bottom: 0.6 }}
            onDragEnd={(_, info) => info.offset.y > 110 && onClose()}
          >
            <div
              className="mx-auto mt-2 mb-1 w-9 h-1 rounded-full shrink-0"
              style={{ background: "var(--fill-hover)" }}
            />
            {title && <div className="px-5 pt-2 pb-2 shrink-0">{title}</div>}
            <div
              className="overflow-auto px-3 pb-[calc(12px+env(safe-area-inset-bottom))]"
              onPointerDownCapture={(e) => e.stopPropagation()}
            >
              {children}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

function SheetItem({
  icon: Icon,
  label,
  onClick,
  danger,
}: {
  icon: typeof Play;
  label: string;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="pressable nav-item w-full flex items-center gap-4 h-12 px-3 rounded-[var(--r-md)] t-body text-left"
      style={{ color: danger ? "var(--red)" : "var(--fg)" }}
    >
      <Icon size={20} aria-hidden style={{ color: danger ? "var(--red)" : "var(--fg-secondary)" }} />
      {label}
    </button>
  );
}

/** What can be done with one song or a selection. */
export function SongActions({
  songs,
  onClose,
  notify,
  inPlaylist,
  onDetails,
}: {
  songs: LibrarySong[] | null;
  onClose: () => void;
  notify: Notify;
  /** Shown on a playlist's page: removing takes the songs out of it. */
  inPlaylist?: { name: string; remove: (paths: string[]) => void };
  onDetails: (song: LibrarySong) => void;
}) {
  const [step, setStep] = useState<"menu" | "playlist" | "delete">("menu");
  const [busy, setBusy] = useState(false);
  const open = songs !== null && songs.length > 0;
  useEffect(() => {
    if (open) setStep("menu");
  }, [open, songs]);
  const list = songs ?? [];
  const one = list.length === 1 ? list[0] : null;
  const what = one ? one.title : plural(list.length, "song");
  const done = (title: string) => {
    notify(title, what, "tint");
    onClose();
  };

  const trash = async () => {
    setBusy(true);
    await trashSongs(list, notify);
    setBusy(false);
    onClose();
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={
        one ? (
          <div className="flex items-center gap-3">
            <Cover path={one.path} size={96} className="w-12 h-12" />
            <div className="min-w-0">
              <div className="t-label truncate bidi">{one.title}</div>
              <div className="t-caption truncate bidi">{artistLine(one.artist)}</div>
            </div>
          </div>
        ) : (
          <div className="t-title">{plural(list.length, "song")} selected</div>
        )
      }
    >
      {step === "menu" && (
        <div className="grid">
          <SheetItem
            icon={Play}
            label="Play"
            onClick={() => {
              player.playAll(list);
              onClose();
            }}
          />
          <SheetItem icon={ListStart} label="Play next" onClick={() => (player.playNext(list), done("Playing next"))} />
          <SheetItem
            icon={ListEnd}
            label="Add to queue"
            onClick={() => (player.append(list), done("Added to the queue"))}
          />
          <SheetItem icon={ListPlus} label="Add to playlist" onClick={() => setStep("playlist")} />
          <SheetItem icon={Share2} label="Share" onClick={() => (player.share(list.map((s) => s.path)), onClose())} />
          {one && <SheetItem icon={Info} label="Details" onClick={() => (onDetails(one), onClose())} />}
          {inPlaylist && (
            <SheetItem
              icon={MinusCircle}
              label={`Remove from ${inPlaylist.name}`}
              onClick={() => (inPlaylist.remove(list.map((s) => s.path)), onClose())}
            />
          )}
          <SheetItem icon={Trash2} label={`Move to the ${TRASH}`} danger onClick={() => setStep("delete")} />
        </div>
      )}
      {step === "playlist" && (
        <PlaylistPicker songs={list} onDone={(name) => done(`Added to ${name}`)} notify={notify} />
      )}
      {step === "delete" && (
        <div className="px-2 pb-2">
          <p className="t-body">
            Move {one ? <span className="bidi">“{one.title}”</span> : plural(list.length, "song")} to the {TRASH}? You
            can restore {one ? "it" : "them"} from there for 30 days.
          </p>
          <div className="flex gap-2 mt-4">
            <button
              type="button"
              className="pressable flex-1 h-11 rounded-[var(--r-md)] t-label btn"
              onClick={() => setStep("menu")}
            >
              Keep
            </button>
            <button
              type="button"
              disabled={busy}
              className="pressable flex-1 h-11 rounded-[var(--r-md)] t-label"
              style={{ background: "var(--red)", color: "#fff" }}
              onClick={() => void trash()}
            >
              Move to the {TRASH}
            </button>
          </div>
        </div>
      )}
    </Sheet>
  );
}

/** Move songs to the trash / Recycle Bin, then reload and say how it went. */
export async function trashSongs(list: LibrarySong[], notify: Notify) {
  const failed: string[] = [];
  for (const s of list) {
    await api.trashFile(s.path).catch((e) => failed.push(errorMessage(e)));
  }
  void reloadLibrary();
  const what = list.length === 1 ? list[0].title : plural(list.length, "song");
  if (failed.length) notify(`${plural(failed.length, "song")} not moved`, failed[0], "red");
  else notify(`Moved to the ${TRASH}`, what, "green");
}

export function PlaylistPicker({
  songs,
  onDone,
  notify,
}: {
  songs: LibrarySong[];
  onDone: (name: string) => void;
  notify: Notify;
}) {
  const { songs: library, playlists } = useLibrary();
  const [name, setName] = useState("");
  const add = async (target: string, existing: string[]) => {
    const paths = [...existing, ...songs.map((s) => s.path).filter((p) => !existing.includes(p))];
    try {
      await api.savePlaylist(target, paths);
      await reloadPlaylists();
      onDone(target.trim());
    } catch (e) {
      notify("Playlist not saved", errorMessage(e), "red");
    }
  };
  return (
    <div className="grid gap-1">
      <form
        className="flex gap-2 px-1 pb-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) void add(name, playlists.find((p) => p.name === name.trim())?.songs ?? []);
        }}
      >
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="New playlist name"
          aria-label="New playlist name"
          className="field flex-1 h-11 px-3 rounded-[var(--r-md)] t-body bidi"
        />
        <button
          type="submit"
          disabled={!name.trim()}
          className="pressable h-11 px-4 rounded-[var(--r-md)] t-label btn-primary"
        >
          Create
        </button>
      </form>
      {playlists.map((p) => (
        <button
          key={p.name}
          type="button"
          onClick={() => void add(p.name, p.songs)}
          className="pressable nav-item flex items-center gap-3 h-14 px-2 rounded-[var(--r-md)] text-left"
        >
          <Cover path={p.songs[0]} size={96} className="w-10 h-10" />
          <span className="min-w-0 flex-1">
            <span className="t-label block truncate bidi">{p.name}</span>
            <span className="t-caption block">{plural(playlistSongs(p, library).length, "song")}</span>
          </span>
          <Plus size={18} aria-hidden style={{ color: "var(--fg-secondary)" }} />
        </button>
      ))}
    </div>
  );
}

export function DetailsSheet({
  song,
  onClose,
  notify,
}: {
  song: LibrarySong | null;
  onClose: () => void;
  notify: Notify;
}) {
  return (
    <Sheet open={song !== null} onClose={onClose} title={<div className="t-title">Details</div>}>
      {song && <SongInfo song={song} notify={notify} />}
    </Sheet>
  );
}

/** The phone's details: what the song is, and a way to download it again. */
function SongInfo({ song, notify }: { song: LibrarySong; notify: Notify }) {
  const source = useSource(song);
  const date = new Date(song.modified * 1000).toLocaleDateString(undefined, { dateStyle: "medium" });
  return (
    <div className="grid gap-5 px-2 pb-2">
      <div className="flex items-center gap-4 min-w-0">
        <Cover path={song.path} size={320} className="w-24 h-24 shrink-0" radius="var(--r-lg)" eager />
        <div className="min-w-0 grid gap-0.5">
          <span className="t-title truncate bidi">{song.title}</span>
          <span className="t-body truncate bidi" style={{ color: "var(--fg-secondary)" }}>
            {artistLine(song.artist) || "Unknown artist"}
          </span>
          {song.album && <span className="t-caption truncate bidi">{song.album}</span>}
        </div>
      </div>
      <dl className="details t-body grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
        <dt>Length</dt>
        <dd className="tnum">{duration(song.duration)}</dd>
        <dt>Quality</dt>
        <dd className="tnum">
          {song.ext.toUpperCase()}
          {song.bitrate ? ` · ${song.bitrate} kbit/s` : ""}
        </dd>
        <dt>Size</dt>
        <dd className="tnum">{bytes(song.size)}</dd>
        <dt>Added</dt>
        <dd className="tnum">{date}</dd>
      </dl>
      {source && (
        <button
          type="button"
          className="pressable btn h-11 rounded-[var(--r-md)] t-label"
          onClick={() =>
            void api
              .addLinks(source.spotify_link)
              .then(() => notify("Added to Downloads", source.name, "tint"))
              .catch((e) => notify("Not added", errorMessage(e), "red"))
          }
        >
          {/\/track\//.test(source.spotify_link) ? "Download again" : "Download its list again"}
        </button>
      )}
    </div>
  );
}

/** The download this song most likely came from, matched by name. */
function useSource(song: LibrarySong): HistoryEntry | undefined {
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  useEffect(() => {
    api
      .getHistory()
      .then(setHistory)
      .catch(() => setHistory([]));
  }, [song]);
  const squash = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  return [...history]
    .reverse()
    .find((h) => squash(h.name).includes(squash(song.title)) && squash(song.title).length > 0);
}

/** Where a song came from, what it is, and its tags (editable). */
export function SongDetails({ song, notify, onSaved }: { song: LibrarySong; notify: Notify; onSaved?: () => void }) {
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [tags, setTags] = useState({ title: "", artist: "", album: "" });
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    setTags({ title: song.title, artist: song.artist, album: song.album });
    api
      .getHistory()
      .then(setHistory)
      .catch(() => setHistory([]));
  }, [song]);
  const squash = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const source = [...history]
    .reverse()
    .find((h) => squash(h.name).includes(squash(song.title)) && squash(song.title).length > 0);
  const changed = tags.title !== song.title || tags.artist !== song.artist || tags.album !== song.album;
  const save = async () => {
    setSaving(true);
    try {
      await api.editTags(song.path, tags.title, tags.artist, tags.album);
      forgetCover(song.path);
      await reloadLibrary();
      notify("Tags saved", tags.title, "green");
      onSaved?.();
    } catch (e) {
      notify("Tags not saved", errorMessage(e), "red");
    } finally {
      setSaving(false);
    }
  };
  const date = new Date(song.modified * 1000).toLocaleDateString(undefined, { dateStyle: "medium" });
  return (
    <div className="grid gap-4 px-2">
      <div className="flex items-center gap-4">
        <Cover path={song.path} size={320} className="w-24 h-24" radius="var(--r-lg)" eager />
        <dl className="details t-caption grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 min-w-0">
          <dt>Length</dt>
          <dd className="tnum">{duration(song.duration)}</dd>
          <dt>Quality</dt>
          <dd className="tnum">
            {song.ext.toUpperCase()}
            {song.bitrate ? ` ${song.bitrate} kbit/s` : ""}
          </dd>
          <dt>Size</dt>
          <dd className="tnum">{bytes(song.size)}</dd>
          <dt>Added</dt>
          <dd className="tnum">{date}</dd>
        </dl>
      </div>
      {(["title", "artist", "album"] as const).map((k) => (
        <label key={k} className="grid gap-1">
          <span className="t-caption">{k === "title" ? "Title" : k === "artist" ? "Artist" : "Album"}</span>
          <input
            value={tags[k]}
            onChange={(e) => setTags({ ...tags, [k]: e.target.value })}
            className="field h-11 px-3 rounded-[var(--r-md)] t-body bidi"
          />
        </label>
      ))}
      {changed && (
        <button
          type="button"
          disabled={saving || !tags.title.trim()}
          onClick={() => void save()}
          className="pressable h-11 rounded-[var(--r-md)] t-label btn-primary"
        >
          Save tags
        </button>
      )}
      <div className="grid gap-1">
        <span className="t-caption">File</span>
        <span className="t-caption break-words select-text" style={{ color: "var(--fg)" }}>
          {/* Lines break only after a folder separator, never inside a name. */}
          {song.path.replace(/([\\/])/g, "$1​")}
        </span>
      </div>
      {source && (
        <div className="grid gap-2">
          <span className="t-caption">Downloaded from</span>
          <button
            type="button"
            className="pressable t-caption text-left break-all"
            style={{ color: "var(--tint)" }}
            onClick={() => void api.openLink(source.spotify_link)}
          >
            {source.spotify_link}
          </button>
          <button
            type="button"
            className="pressable justify-self-start h-11 t-label"
            style={{ color: "var(--tint)" }}
            onClick={() =>
              void api
                .addLinks(source.spotify_link)
                .then(() => notify("Added to Downloads", source.name, "tint"))
                .catch((e) => notify("Not added", errorMessage(e), "red"))
            }
          >
            {/\/track\//.test(source.spotify_link) ? "Download again" : "Download its list again"}
          </button>
        </div>
      )}
    </div>
  );
}

// ── Player ─────────────────────────────────────────────────────────────────

/** The queue's current song, with its tags from the library when known. */
function useNowPlaying() {
  const p = usePlayer();
  const queue = useQueue();
  const { songs } = useLibrary();
  const item = queue[p.index];
  const song = item ? songs.find((s) => s.path === item.path) : undefined;
  return { p, queue, item, song };
}

export function MiniPlayer({ onOpen }: { onOpen: () => void }) {
  const { p, item } = useNowPlaying();
  if (!item) return null;
  const progress = p.duration > 0 ? p.position / p.duration : 0;
  return (
    <div
      className="mini-player relative mx-2 mb-1.5 rounded-[var(--r-lg)] overflow-hidden"
      style={{ background: "var(--raised)", boxShadow: "var(--shadow-md)" }}
    >
      <div className="flex items-center gap-3 pl-2 pr-1 h-[60px]">
        <button
          type="button"
          onClick={onOpen}
          className="flex items-center gap-3 min-w-0 flex-1 text-left h-full"
          aria-label="Open the player"
        >
          <Cover path={item.path} size={96} className="w-11 h-11" radius="var(--r-sm)" eager />
          <span className="min-w-0">
            <span className="t-label block truncate bidi">{item.title}</span>
            <span className="t-caption block truncate bidi">{artistLine(item.artist)}</span>
          </span>
        </button>
        <button
          type="button"
          onClick={player.toggle}
          className="pressable grid place-items-center w-12 h-12 shrink-0 rounded-full"
          aria-label={p.wantsToPlay ? "Pause" : "Play"}
        >
          {p.wantsToPlay ? <Pause size={24} fill="currentColor" /> : <Play size={24} fill="currentColor" />}
        </button>
        <button
          type="button"
          onClick={player.next}
          className="pressable grid place-items-center w-12 h-12 shrink-0 rounded-full"
          aria-label="Next song"
        >
          <SkipForward size={22} fill="currentColor" />
        </button>
      </div>
      <div
        className="absolute left-3 right-3 bottom-0 h-[2px] rounded-full"
        style={{ background: "var(--fill)" }}
        aria-hidden
      >
        <div className="h-full rounded-full" style={{ width: `${progress * 100}%`, background: "var(--tint)" }} />
      </div>
    </div>
  );
}

export function NowPlaying({ open, onClose, notify }: { open: boolean; onClose: () => void; notify: Notify }) {
  const { p, queue, item, song } = useNowPlaying();
  const [queueOpen, setQueueOpen] = useState(false);
  const [more, setMore] = useState<LibrarySong[] | null>(null);
  const [details, setDetails] = useState<LibrarySong | null>(null);
  const art = useCover(item?.path, 1024, open);
  useBack(open, onClose);
  useEffect(() => {
    if (open && !item) onClose();
  }, [open, item, onClose]);

  const RepeatIcon = p.repeat === 1 ? Repeat1 : Repeat;
  return (
    <AnimatePresence>
      {open && item && (
        <motion.div
          className="now-playing fixed inset-0 z-40 flex flex-col overflow-hidden"
          style={{ background: "var(--bg)" }}
          initial={{ y: "100%" }}
          animate={{ y: 0 }}
          exit={{ y: "100%", transition: exitT }}
          transition={sheetT}
          drag="y"
          dragConstraints={{ top: 0, bottom: 0 }}
          dragElastic={{ top: 0, bottom: 0.5 }}
          onDragEnd={(_, info) => info.offset.y > 140 && onClose()}
          role="dialog"
          aria-label="Now playing"
        >
          {/* The cover, blurred, colours the whole screen. */}
          {art && (
            <img src={art} alt="" aria-hidden className="np-backdrop absolute inset-0 w-full h-full object-cover" />
          )}
          <div className="np-shade absolute inset-0" aria-hidden />

          <div className="np-body relative flex-1 min-h-0 flex flex-col px-6 pt-[calc(env(safe-area-inset-top)+8px)] pb-[calc(env(safe-area-inset-bottom)+16px)]">
            <div className="flex items-center justify-between h-12 -mx-2 shrink-0">
              <button
                type="button"
                onClick={onClose}
                className="pressable grid place-items-center w-12 h-12 rounded-full"
                aria-label="Close the player"
              >
                <ChevronDown size={26} />
              </button>
              <span className="t-caption truncate px-2 bidi">
                {song?.album || item.album ? `Album · ${song?.album || item.album}` : "Now playing"}
              </span>
              <button
                type="button"
                onClick={() => song && setMore([song])}
                disabled={!song}
                className="pressable grid place-items-center w-12 h-12 rounded-full disabled:opacity-40"
                aria-label="More"
              >
                <MoreVertical size={22} />
              </button>
            </div>

            <div className="np-main flex-1 min-h-0 flex flex-col">
              <div className="np-art-wrap flex-1 min-h-0 grid place-items-center py-4">
                <motion.div
                  key={item.path}
                  initial={{ opacity: 0, scale: 0.96 }}
                  animate={{ opacity: 1, scale: p.playing ? 1 : 0.92 }}
                  transition={sheetT}
                  className="np-art aspect-square max-h-full w-full max-w-[min(100%,420px)]"
                >
                  {art ? (
                    <img
                      src={art}
                      alt=""
                      className="w-full h-full object-cover rounded-[var(--r-xl)]"
                      style={{ boxShadow: "0 24px 60px rgba(0,0,0,.45)" }}
                    />
                  ) : (
                    <Cover path={null} className="w-full h-full" radius="var(--r-xl)" />
                  )}
                </motion.div>
              </div>

              <div className="np-controls shrink-0">
                <div className="min-w-0">
                  <h2 className="np-title truncate bidi">{item.title}</h2>
                  <p className="t-body truncate bidi" style={{ color: "var(--fg-secondary)" }}>
                    {artistLine(item.artist)}
                  </p>
                </div>

                <div className="mt-5">
                  <Seek stacked />
                </div>

                <div className="flex items-center justify-between mt-3">
                  <IconToggle active={p.shuffle} label="Shuffle" onClick={() => player.setShuffle(!p.shuffle)}>
                    <Shuffle size={22} />
                  </IconToggle>
                  <button
                    type="button"
                    onClick={player.previous}
                    className="pressable grid place-items-center w-14 h-14 rounded-full"
                    aria-label="Previous song"
                  >
                    <SkipBack size={30} fill="currentColor" />
                  </button>
                  <button
                    type="button"
                    onClick={player.toggle}
                    className="pressable np-play grid place-items-center w-[72px] h-[72px] rounded-full"
                    aria-label={p.wantsToPlay ? "Pause" : "Play"}
                  >
                    {p.wantsToPlay ? (
                      <Pause size={32} fill="currentColor" />
                    ) : (
                      <Play size={32} fill="currentColor" className="ml-1" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={player.next}
                    className="pressable grid place-items-center w-14 h-14 rounded-full"
                    aria-label="Next song"
                  >
                    <SkipForward size={30} fill="currentColor" />
                  </button>
                  <IconToggle
                    active={p.repeat !== 0}
                    label={p.repeat === 0 ? "Repeat: off" : p.repeat === 1 ? "Repeat: this song" : "Repeat: all"}
                    onClick={player.cycleRepeat}
                  >
                    <RepeatIcon size={22} />
                  </IconToggle>
                </div>

                <div className="flex justify-center mt-3">
                  <button
                    type="button"
                    onClick={() => setQueueOpen(true)}
                    className="pressable flex items-center gap-2 h-11 px-4 rounded-full t-label"
                    style={{ color: "var(--fg-secondary)" }}
                  >
                    <ListMusic size={18} aria-hidden />
                    Queue · {queue.length}
                  </button>
                </div>
                {p.error && (
                  <p className="t-caption text-center mt-1" style={{ color: "var(--red)" }}>
                    {p.error}
                  </p>
                )}
              </div>
            </div>
          </div>

          <QueueSheet open={queueOpen} onClose={() => setQueueOpen(false)} />
          <SongActions songs={more} onClose={() => setMore(null)} notify={notify} onDetails={setDetails} />
          <DetailsSheet song={details} onClose={() => setDetails(null)} notify={notify} />
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function IconToggle({
  active,
  label,
  onClick,
  children,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      aria-label={label}
      className="pressable relative grid place-items-center w-12 h-12 rounded-full"
      style={{ color: active ? "var(--tint)" : "var(--fg-secondary)" }}
    >
      {children}
      {active && <span className="absolute bottom-1 w-1 h-1 rounded-full" style={{ background: "var(--tint)" }} />}
    </button>
  );
}

/** Up next. Drag the handle to reorder; the row's button takes it out. */
function QueueSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const p = usePlayer();
  const queue = useQueue();
  const [order, setOrder] = useState<string[]>([]);
  // Keys survive reordering; the same song twice gets its own key.
  const keyed = queue.map((q, i) => ({ ...q, key: `${i}|${q.path}` }));
  useEffect(() => setOrder(keyed.map((k) => k.key)), [queue]); // eslint-disable-line react-hooks/exhaustive-deps
  const byKey = new Map(keyed.map((k) => [k.key, k]));
  const drop = (key: string) => {
    const from = keyed.findIndex((k) => k.key === key);
    const to = order.indexOf(key);
    if (from >= 0 && to >= 0 && from !== to) player.move(from, to);
  };
  return (
    <Sheet open={open} onClose={onClose} tall title={<div className="t-title">Queue</div>}>
      <Reorder.Group axis="y" values={order} onReorder={setOrder} className="grid">
        {order.map((key) => {
          const q = byKey.get(key);
          if (!q) return null;
          const index = keyed.indexOf(q);
          return (
            <QueueRow
              key={key}
              value={key}
              item={q}
              current={index === p.index}
              index={index}
              onDrop={() => drop(key)}
            />
          );
        })}
      </Reorder.Group>
    </Sheet>
  );
}

function QueueRow({
  value,
  item,
  current,
  index,
  onDrop,
}: {
  value: string;
  item: { path: string; title: string; artist: string };
  current: boolean;
  index: number;
  onDrop: () => void;
}) {
  const drag = useDragControls();
  return (
    <Reorder.Item
      value={value}
      dragListener={false}
      dragControls={drag}
      onDragEnd={onDrop}
      className="flex items-center gap-2 py-1 rounded-[var(--r-md)]"
      style={{ background: "var(--raised)" }}
    >
      <span
        className="grid place-items-center w-10 h-12 shrink-0 touch-none cursor-grab"
        onPointerDown={(e) => drag.start(e)}
        aria-label="Drag to reorder"
        style={{ color: "var(--fg-tertiary)" }}
      >
        <GripVertical size={18} />
      </span>
      <button
        type="button"
        onClick={() => player.skipTo(index)}
        className="flex items-center gap-3 min-w-0 flex-1 text-left"
      >
        <Cover path={item.path} size={96} className="w-10 h-10" radius="var(--r-sm)" />
        <span className="min-w-0">
          <span className="t-label block truncate bidi" style={{ color: current ? "var(--tint)" : undefined }}>
            {item.title}
          </span>
          <span className="t-caption block truncate bidi">{artistLine(item.artist)}</span>
        </span>
      </button>
      {!current && (
        <button
          type="button"
          onClick={() => player.remove(index)}
          className="pressable grid place-items-center w-11 h-11 shrink-0 rounded-full"
          aria-label={`Remove ${item.title} from the queue`}
          style={{ color: "var(--fg-secondary)" }}
        >
          <X size={18} />
        </button>
      )}
    </Reorder.Item>
  );
}
