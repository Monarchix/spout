/**
 * The seek bar both layouts use: a track the pointer drives directly, and a
 * position that runs on smoothly between polls and holds a seek until the
 * player reports it (lib/seek.ts), so it never jumps back.
 */
import { useEffect, useRef, useState } from "react";

import { lastPoll, player, usePlayer } from "../lib/player";
import { duration } from "../lib/format";
import { fractionAt, keyTarget, landed, shownPosition, type Hold } from "../lib/seek";

/** A clock reads 0:00 at the start, not the library's "unknown" dash. */
// The same rounding as the library lists, so a song is never 4:09 here and 4:10 there.
export const time = (ms: number) => (ms >= 500 ? duration(ms / 1000) : "0:00");

/** Re-render every frame while `on`: the seek bar runs smoothly between polls. */
export function useFrame(on: boolean) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!on) return;
    let id = requestAnimationFrame(function loop() {
      tick((n) => n + 1);
      id = requestAnimationFrame(loop);
    });
    return () => cancelAnimationFrame(id);
  }, [on]);
}

/**
 * A thin track the pointer drives directly. It owns the pointer while
 * dragging, so letting go outside the bar still ends the drag where it is.
 */
export function Track({
  value,
  label,
  valueText,
  disabled,
  onScrub,
  onCommit,
  onKey,
  onCancel,
  className = "",
}: {
  value: number;
  label: string;
  valueText: string;
  disabled?: boolean;
  onScrub: (f: number) => void;
  onCommit: (f: number) => void;
  onKey: (key: string) => boolean;
  /** Escape during a drag: put it back, seek nowhere. */
  onCancel?: () => void;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  // The same, readable at once: pointer events can arrive before a re-render.
  const active = useRef(false);
  const last = useRef(0);
  const at = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return (last.current = fractionAt(e.clientX, r.left, r.width));
  };
  const stop = () => {
    active.current = false;
    setDragging(false);
  };
  const end = () => {
    if (!active.current) return;
    stop();
    onCommit(last.current);
  };
  return (
    <div
      ref={ref}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value * 100)}
      aria-valuetext={valueText}
      aria-disabled={disabled || undefined}
      data-dragging={dragging || undefined}
      className={`track ${className}`}
      style={{ "--at": `${Math.min(1, Math.max(0, value)) * 100}%` } as React.CSSProperties}
      onPointerDown={(e) => {
        if (disabled || e.button !== 0) return;
        e.preventDefault();
        ref.current!.setPointerCapture(e.pointerId);
        ref.current!.focus({ preventScroll: true });
        active.current = true;
        setDragging(true);
        onScrub(at(e));
      }}
      onPointerMove={(e) => active.current && onScrub(at(e))}
      onPointerUp={end}
      // A system gesture (the edge Back swipe) took the pointer: put it back, seek nowhere.
      onPointerCancel={() => {
        if (!active.current) return;
        stop();
        onCancel?.();
      }}
      onLostPointerCapture={end}
      onKeyDown={(e) => {
        if (active.current && e.key === "Escape") {
          stop();
          onCancel?.();
          e.preventDefault();
        } else if (!disabled && onKey(e.key)) e.preventDefault();
      }}
    >
      <span className="track-rail">
        <span className="track-fill" />
      </span>
      <span className="track-thumb" />
    </div>
  );
}

/**
 * Seek bar. While dragging it shows the thumb; after letting go it holds the
 * new place until the player reports it (lib/seek.ts), so it never jumps back.
 */
export function Seek({ big = false, stacked = false }: { big?: boolean; stacked?: boolean }) {
  const s = usePlayer();
  const [drag, setDrag] = useState<number | null>(null);
  const [hold, setHold] = useState<Hold | null>(null);
  const playing = s.playing && !s.buffering;
  const dur = s.duration;
  const none = s.index < 0 || dur <= 0;
  useFrame(!none && (playing || hold !== null));
  useEffect(() => {
    setDrag(null);
    setHold(null);
  }, [s.path]);
  const now = performance.now();
  useEffect(() => {
    if (hold && landed(hold, s.position, lastPoll(), now)) setHold(null);
  });
  const pos = none
    ? 0
    : shownPosition({ drag, hold, reported: s.position, at: lastPoll(), now, playing, duration: dur });
  const seek = (ms: number) => {
    player.seekTo(ms);
    setHold({ target: ms, since: performance.now() });
    setDrag(null);
  };
  if (stacked) {
    return (
      <div className="seek-row seek-stacked w-full">
        <Track
          key={s.path}
          className="w-full"
          value={none ? 0 : pos / dur}
          disabled={none}
          label="Position in the song"
          valueText={`${time(pos)} of ${time(dur)}`}
          onScrub={(f) => setDrag(f * dur)}
          onCommit={(f) => seek(f * dur)}
          onCancel={() => setDrag(null)}
          onKey={(k) => {
            const t = keyTarget(k, pos, dur);
            if (t === null) return false;
            seek(t);
            return true;
          }}
        />
        <div className="flex justify-between t-caption tnum mt-1">
          <span>{none ? "0:00" : time(pos)}</span>
          <span>{none ? "" : time(dur)}</span>
        </div>
      </div>
    );
  }
  return (
    <div className={`seek-row flex items-center gap-2.5 w-full ${big ? "t-body" : "t-caption"}`}>
      <span className="tnum w-10 text-right shrink-0" style={{ color: "var(--fg-secondary)" }}>
        {none ? "" : time(pos)}
      </span>
      <Track
        key={s.path}
        className="flex-1"
        value={none ? 0 : pos / dur}
        disabled={none}
        label="Position in the song"
        valueText={`${time(pos)} of ${time(dur)}`}
        onScrub={(f) => setDrag(f * dur)}
        onCommit={(f) => seek(f * dur)}
        onCancel={() => setDrag(null)}
        onKey={(k) => {
          const t = keyTarget(k, pos, dur);
          if (t === null) return false;
          seek(t);
          return true;
        }}
      />
      <span className="tnum w-10 shrink-0" style={{ color: "var(--fg-secondary)" }}>
        {none ? "" : time(dur)}
      </span>
    </div>
  );
}
