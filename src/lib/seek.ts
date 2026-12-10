/**
 * Where the seek bar should be drawn. Pure, so it is tested
 * (tests/seek.test.ts). Times are milliseconds; `now` and `at` come from
 * performance.now().
 *
 * The player's position arrives by polling, four times a second, and a seek
 * takes a poll or two to show up in it. Drawing the polled number as it comes
 * makes the bar step every 250 ms, and makes it jump back to the old place
 * for a moment after every seek. So between polls the position runs on with
 * the clock, and after a seek the bar holds the new place until the player
 * reports it.
 */

/** A seek that was sent, and when. */
export type Hold = { target: number; since: number };

/** How far past the last report the clock may run (a stalled player stops the bar). */
const RUN_ON = 1000;
/** A report this close to the target means the seek has landed. */
const LANDED = 1500;
/** After this long the hold gives up and believes the player. */
const GIVE_UP = 2000;

/** 0..1 across a track, for a pointer at `x`. */
export function fractionAt(x: number, left: number, width: number): number {
  if (!(width > 0)) return 0;
  return Math.min(1, Math.max(0, (x - left) / width));
}

/** The reported position carried forward to `now` while the song plays. */
export function estimate(reported: number, at: number, now: number, playing: boolean, duration: number): number {
  const run = playing ? Math.min(Math.max(0, now - at), RUN_ON) : 0;
  const p = reported + run;
  return Math.max(0, duration > 0 ? Math.min(p, duration) : p);
}

/** True once the player has caught up with a seek (or it is time to stop waiting). */
export function landed(hold: Hold, reported: number, at: number, now: number): boolean {
  if (now - hold.since >= GIVE_UP) return true;
  return at > hold.since && Math.abs(reported - hold.target) < LANDED;
}

/** The position to draw. A drag wins; then a seek still on its way; then the player. */
export function shownPosition(p: {
  drag: number | null;
  hold: Hold | null;
  reported: number;
  at: number;
  now: number;
  playing: boolean;
  duration: number;
}): number {
  if (p.drag !== null) return p.drag;
  if (p.hold && !landed(p.hold, p.reported, p.at, p.now)) {
    return estimate(p.hold.target, p.hold.since, p.now, p.playing, p.duration);
  }
  return estimate(p.reported, p.at, p.now, p.playing, p.duration);
}

/** Arrow keys move 5 s, Page keys 10 % of the song, Home and End the ends. */
export function keyTarget(key: string, pos: number, duration: number): number | null {
  const step = key === "ArrowRight" || key === "ArrowUp" ? 5000
    : key === "ArrowLeft" || key === "ArrowDown" ? -5000
    : key === "PageUp" ? duration / 10
    : key === "PageDown" ? -duration / 10
    : null;
  if (key === "Home") return 0;
  if (key === "End") return duration;
  if (step === null) return null;
  return Math.max(0, Math.min(duration, pos + step));
}
