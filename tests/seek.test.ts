import { test } from "node:test";
import assert from "node:assert/strict";
import { estimate, fractionAt, keyTarget, landed, shownPosition } from "../src/lib/seek.ts";

test("fractionAt clamps to the track", () => {
  assert.equal(fractionAt(150, 100, 200), 0.25);
  assert.equal(fractionAt(50, 100, 200), 0);
  assert.equal(fractionAt(400, 100, 200), 1);
  assert.equal(fractionAt(150, 100, 0), 0);
});

test("estimate runs on with the clock only while playing, and not past the end", () => {
  assert.equal(estimate(10_000, 0, 200, true, 60_000), 10_200);
  assert.equal(estimate(10_000, 0, 200, false, 60_000), 10_000);
  // A stalled player: the bar stops a second past the last report.
  assert.equal(estimate(10_000, 0, 5_000, true, 60_000), 11_000);
  assert.equal(estimate(59_900, 0, 500, true, 60_000), 60_000);
});

const base = { drag: null, hold: null, reported: 10_000, at: 0, now: 100, playing: true, duration: 180_000 };

test("a drag shows where the thumb is", () => {
  assert.equal(shownPosition({ ...base, drag: 90_000 }), 90_000);
});

test("after a seek the bar stays at the target, not the old place", () => {
  const hold = { target: 120_000, since: 100 };
  // The next poll still reports the old position: keep showing the target.
  assert.equal(shownPosition({ ...base, hold, reported: 10_250, at: 150, now: 160 }), 120_060);
  // The player catches up: follow it.
  assert.equal(shownPosition({ ...base, hold, reported: 120_100, at: 360, now: 400 }), 120_140);
});

test("a seek that never lands gives up after two seconds", () => {
  const hold = { target: 120_000, since: 0 };
  assert.equal(landed(hold, 10_000, 1_000, 1_500), false);
  assert.equal(landed(hold, 10_000, 1_900, 2_000), true);
  assert.equal(shownPosition({ ...base, hold, reported: 10_000, at: 2_000, now: 2_000, playing: false }), 10_000);
});

test("a report from before the seek does not count as landed", () => {
  const hold = { target: 10_200, since: 500 };
  assert.equal(landed(hold, 10_000, 400, 600), false);
});

test("keys: arrows 5 s, pages a tenth, Home and End", () => {
  assert.equal(keyTarget("ArrowRight", 10_000, 100_000), 15_000);
  assert.equal(keyTarget("ArrowLeft", 2_000, 100_000), 0);
  assert.equal(keyTarget("PageUp", 95_000, 100_000), 100_000);
  assert.equal(keyTarget("Home", 50_000, 100_000), 0);
  assert.equal(keyTarget("End", 50_000, 100_000), 100_000);
  assert.equal(keyTarget("a", 50_000, 100_000), null);
});
