/**
 * The Windows player: a bar under every screen, a queue that opens above it,
 * and a full now-playing view with the big cover. It reads the same shared
 * player state the phone uses (player.ts); only the layout is desktop.
 */
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ChevronDown,
  GripVertical,
  ListMusic,
  Maximize2,
  PanelRight,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume1,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";

import { player, usePlayer, useQueue } from "../lib/player";
import { artistLine, useCover } from "../lib/music";
import { Cover } from "../components/music";
import { desktopPlayer } from "../lib/player-desktop";
import { Seek, Track } from "../components/Seek";
import { settle, exit as exitT } from "../lib/motion";

function IconButton({
  label,
  onClick,
  active,
  disabled,
  big,
  children,
}: {
  label: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  big?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={`icon-btn grid place-items-center rounded-full ${big ? "h-10 w-10" : "h-8 w-8"}`}
    >
      {children}
    </button>
  );
}

function Transport({ big = false }: { big?: boolean }) {
  const s = usePlayer();
  const none = s.index < 0;
  const icon = big ? 20 : 16;
  const RepeatIcon = s.repeat === 1 ? Repeat1 : Repeat;
  return (
    <div className={`flex items-center justify-center ${big ? "gap-4" : "gap-2"}`}>
      <IconButton
        label={s.shuffle ? "Shuffle is on" : "Shuffle"}
        active={s.shuffle}
        onClick={() => player.setShuffle(!s.shuffle)}
        big={big}
      >
        <Shuffle size={icon - 2} aria-hidden />
      </IconButton>
      <IconButton label="Previous" onClick={player.previous} disabled={none} big={big}>
        <SkipBack size={icon} fill="currentColor" aria-hidden />
      </IconButton>
      <button
        type="button"
        onClick={player.toggle}
        disabled={none}
        aria-label={s.wantsToPlay ? "Pause (Space)" : "Play (Space)"}
        title={s.wantsToPlay ? "Pause (Space)" : "Play (Space)"}
        className={`play-btn grid place-items-center rounded-full ${big ? "h-14 w-14" : "h-9 w-9"}`}
      >
        {s.wantsToPlay ? (
          <Pause size={big ? 24 : 16} fill="currentColor" aria-hidden />
        ) : (
          <Play size={big ? 24 : 16} fill="currentColor" className="translate-x-px" aria-hidden />
        )}
      </button>
      <IconButton label="Next" onClick={player.next} disabled={none} big={big}>
        <SkipForward size={icon} fill="currentColor" aria-hidden />
      </IconButton>
      <IconButton
        label={["Repeat", "Repeat this song", "Repeat the queue"][s.repeat] ?? "Repeat"}
        active={s.repeat !== 0}
        onClick={player.cycleRepeat}
        big={big}
      >
        <RepeatIcon size={icon - 2} aria-hidden />
      </IconButton>
    </div>
  );
}

function Volume() {
  const [v, setV] = useState(() => desktopPlayer?.volume() ?? 1);
  const [before, setBefore] = useState(0.8);
  const set = (n: number) => {
    const c = Math.round(Math.max(0, Math.min(1, n)) * 100) / 100;
    desktopPlayer?.setVolume(c);
    setV(c);
  };
  const Icon = v === 0 ? VolumeX : v < 0.5 ? Volume1 : Volume2;
  return (
    <div className="player-volume flex items-center gap-1" onWheel={(e) => set(v - Math.sign(e.deltaY) * 0.05)}>
      <IconButton
        label={v === 0 ? "Unmute" : "Mute"}
        onClick={() => {
          if (v === 0) set(before || 0.8);
          else {
            setBefore(v);
            set(0);
          }
        }}
      >
        <Icon size={16} aria-hidden />
      </IconButton>
      <Track
        className="w-[96px]"
        value={v}
        label="Volume"
        valueText={`${Math.round(v * 100)}%`}
        onScrub={set}
        onCommit={set}
        onKey={(k) => {
          const d =
            k === "ArrowRight" || k === "ArrowUp" ? 0.05 : k === "ArrowLeft" || k === "ArrowDown" ? -0.05 : null;
          if (d === null) return false;
          set(v + d);
          return true;
        }}
      />
    </div>
  );
}

function Queue({ onClose }: { onClose: () => void }) {
  const s = usePlayer();
  const queue = useQueue();
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  // A popover: Escape or a click anywhere else closes it (its own button toggles it).
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    const down = (e: PointerEvent) => {
      const t = e.target as Element;
      if (!ref.current?.contains(t) && !t.closest?.('[aria-label="Queue"]')) onClose();
    };
    window.addEventListener("keydown", key);
    window.addEventListener("pointerdown", down);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("pointerdown", down);
    };
  }, [onClose]);
  return (
    <motion.div
      ref={ref}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 8, transition: exitT }}
      transition={settle}
      role="dialog"
      aria-label="Queue list"
      className="popover absolute right-0 bottom-[calc(100%+14px)] w-[360px] max-h-[60vh] flex flex-col rounded-[var(--r-lg)] overflow-hidden z-20"
    >
      <div className="flex items-center justify-between pl-4 pr-2 h-11 shrink-0">
        <span className="t-label">Queue</span>
        <IconButton label="Close the queue" onClick={onClose}>
          <X size={14} aria-hidden />
        </IconButton>
      </div>
      <div className="overflow-y-auto px-1.5 pb-1.5">
        {queue.length === 0 && (
          <div className="t-caption px-2 py-8 text-center">Double-click a song to start playing.</div>
        )}
        {queue.map((q, i) => (
          <div key={`${q.path}|${i}`}>
            {(i === 0 || i === s.index || i === s.index + 1) && s.index >= 0 && (
              <div className="t-caption px-2.5 pt-2 pb-1">
                {i === s.index ? "Now playing" : i < s.index ? "Played" : "Up next"}
              </div>
            )}
            <div
              className="row group flex items-center gap-2.5 rounded-[var(--r-md)] px-2 h-12 nav-item"
              style={{ opacity: i < s.index ? 0.5 : undefined }}
              aria-current={i === s.index ? "true" : undefined}
              draggable
              onDragStart={() => setDragFrom(i)}
              onDragOver={(e) => dragFrom !== null && e.preventDefault()}
              onDrop={() => {
                if (dragFrom !== null && dragFrom !== i) player.move(dragFrom, i);
                setDragFrom(null);
              }}
              onDragEnd={() => setDragFrom(null)}
            >
              <Cover path={q.path} size={96} className="w-9 h-9 shrink-0" radius="var(--r-sm)" />
              <button
                type="button"
                className="min-w-0 flex-1 text-left"
                onClick={() => player.skipTo(i)}
                onKeyDown={(e) => {
                  // Alt+Up / Alt+Down move a song, for those not dragging.
                  if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
                  e.preventDefault();
                  const to = i + (e.key === "ArrowUp" ? -1 : 1);
                  if (to >= 0 && to < queue.length) player.move(i, to);
                }}
                title="Play this one (drag or Alt+Up/Down to move it)"
              >
                <span
                  className="t-body truncate block bidi"
                  style={{
                    color: i === s.index ? "var(--tint-text)" : undefined,
                    fontWeight: i === s.index ? 600 : undefined,
                  }}
                >
                  {q.title}
                </span>
                <span className="t-caption truncate block bidi">{artistLine(q.artist) || "—"}</span>
              </button>
              <span className="row-actions flex items-center">
                <GripVertical size={14} aria-hidden className="cursor-grab" style={{ color: "var(--fg-tertiary)" }} />
                <IconButton label="Remove from the queue" onClick={() => player.remove(i)}>
                  <X size={13} aria-hidden />
                </IconButton>
              </span>
            </div>
          </div>
        ))}
      </div>
    </motion.div>
  );
}

/** The bar's right-hand corner (and the big view's): side panel, queue, volume, expand. */
function Extras({ onOpen, panel }: { onOpen?: () => void; panel?: { on: boolean; set: (v: boolean) => void } }) {
  const s = usePlayer();
  const [showQueue, setShowQueue] = useState(false);
  return (
    <div className="relative flex items-center justify-end gap-1">
      {panel && (
        <IconButton
          label={panel.on ? "Hide the song panel" : "Show the song panel"}
          active={panel.on}
          disabled={s.index < 0}
          onClick={() => panel.set(!panel.on)}
        >
          <PanelRight size={16} aria-hidden />
        </IconButton>
      )}
      <IconButton label="Queue" active={showQueue} onClick={() => setShowQueue((v) => !v)}>
        <ListMusic size={16} aria-hidden />
      </IconButton>
      <Volume />
      {onOpen && (
        <IconButton label="Open the player" onClick={onOpen} disabled={s.index < 0}>
          <Maximize2 size={15} aria-hidden />
        </IconButton>
      )}
      <AnimatePresence>{showQueue && <Queue onClose={() => setShowQueue(false)} />}</AnimatePresence>
    </div>
  );
}

/** The big view: the cover fills the room, and its colours light the ground behind it. */
function NowPlaying({ onClose }: { onClose: () => void }) {
  const s = usePlayer();
  const queue = useQueue();
  const song = queue[s.index];
  const art = useCover(s.path || null, 0);
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    // A modal: what it covers leaves the Tab order until it closes.
    const back = [...(ref.current?.parentElement?.children ?? [])].filter((e) => e !== ref.current) as HTMLElement[];
    const was = document.activeElement as HTMLElement | null;
    back.forEach((e) => (e.inert = true));
    ref.current?.querySelector<HTMLButtonElement>('button[aria-label^="Close"]')?.focus();
    return () => {
      window.removeEventListener("keydown", k);
      back.forEach((e) => (e.inert = false));
      was?.focus?.();
    };
  }, [onClose]);
  // Closed by the song ending with nothing after it: nothing left to show.
  useEffect(() => {
    if (s.index < 0) onClose();
  }, [s.index, onClose]);
  return (
    <motion.section
      ref={ref}
      initial={{ opacity: 0, y: 24 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 24, transition: exitT }}
      transition={settle}
      role="dialog"
      aria-modal="true"
      aria-label="Now playing"
      className="now-playing desktop-np absolute inset-0 z-30 flex flex-col overflow-hidden"
    >
      {art && <img src={art} alt="" aria-hidden className="now-playing-glow" />}
      <div className="relative flex justify-end p-3" data-tauri-drag-region>
        <IconButton label="Close (Esc)" onClick={onClose}>
          <ChevronDown size={18} aria-hidden />
        </IconButton>
      </div>
      <div className="relative flex-1 min-h-0 grid place-items-center px-8 pb-2">
        <div className="flex flex-col items-center gap-6 w-full max-w-[520px]">
          <Cover path={s.path} size={0} className="now-playing-art" radius="var(--r-xl)" eager />
          <div className="text-center w-full min-w-0">
            <div className="np-big-title truncate bidi">{song?.title ?? "Nothing playing"}</div>
            <div className="t-body truncate bidi mt-1.5" style={{ color: "var(--fg-secondary)" }}>
              {[song && artistLine(song.artist), song?.album].filter(Boolean).join(" · ") || " "}
            </div>
          </div>
          <div className="w-full flex flex-col gap-3">
            <Seek big />
            <Transport big />
          </div>
          {s.error && (
            <div className="t-caption" role="alert" style={{ color: "var(--red)" }}>
              {s.error}
            </div>
          )}
        </div>
      </div>
      <div className="relative flex justify-end px-4 pb-4">
        <Extras />
      </div>
    </motion.section>
  );
}

export function PlayerBar({ panel }: { panel: { on: boolean; set: (v: boolean) => void } }) {
  const s = usePlayer();
  const queue = useQueue();
  const song = queue[s.index];
  const [big, setBig] = useState(false);

  return (
    <>
      <AnimatePresence>{big && <NowPlaying onClose={() => setBig(false)} />}</AnimatePresence>
      <footer
        className="player-bar chrome relative shrink-0 grid items-center gap-6 px-4"
        aria-label="Player"
        data-idle={!song || undefined}
      >
        <button
          type="button"
          className="player-song flex items-center gap-3 min-w-0 text-left rounded-[var(--r-md)] p-1 -m-1"
          onClick={() => song && setBig(true)}
          disabled={!song}
          title={song ? "Open the player" : undefined}
        >
          <Cover path={s.path} size={128} className="w-12 h-12" radius="var(--r-sm)" eager />
          <span className="min-w-0">
            <span className="t-label block truncate bidi">{song?.title ?? "Nothing playing"}</span>
            {s.error ? (
              <span className="t-caption block truncate" role="alert" style={{ color: "var(--red)" }} title={s.error}>
                {s.error}
              </span>
            ) : (
              <span className="t-caption block truncate bidi">
                {song ? artistLine(song.artist) || "—" : "Double-click a song"}
              </span>
            )}
          </span>
        </button>

        <div className="flex flex-col items-center gap-1 min-w-0">
          <Transport />
          <Seek />
        </div>

        <Extras onOpen={() => setBig(true)} panel={panel} />
      </footer>
    </>
  );
}
