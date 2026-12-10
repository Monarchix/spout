import { test } from "node:test";
import assert from "node:assert/strict";
import { click, contextTarget, empty, move, prune } from "../src/desktop/selection.ts";

const order = ["a", "b", "c", "d", "e"];
const keys = (s: { keys: Set<string> }) => [...s.keys].sort().join("");
const none = { ctrl: false, shift: false };

test("click picks one, Ctrl adds and removes, Shift takes the run", () => {
  let s = click(empty, order, "b", none);
  assert.equal(keys(s), "b");
  s = click(s, order, "d", { ctrl: true, shift: false });
  assert.equal(keys(s), "bd");
  s = click(s, order, "b", { ctrl: true, shift: false });
  assert.equal(keys(s), "d");
  // Explorer anchors on the last Ctrl+click, even one that deselected.
  s = click(s, order, "a", { ctrl: false, shift: true });
  assert.equal(keys(s), "ab");
  s = click(click(empty, order, "e", none), order, "c", { ctrl: false, shift: true });
  assert.equal(keys(s), "cde");
});

test("Ctrl+Shift adds the run to what was selected", () => {
  let s = click(empty, order, "a", none);
  s = click(s, order, "d", { ctrl: true, shift: false });
  s = click(s, order, "e", { ctrl: true, shift: true });
  assert.equal(keys(s), "ade");
});

test("right-click keeps a selection it lands in, else selects just that", () => {
  const s = click(click(empty, order, "a", none), order, "c", { ctrl: false, shift: true });
  assert.equal(keys(contextTarget(s, "b")), "abc");
  assert.equal(keys(contextTarget(s, "e")), "e");
});

test("arrows move and Shift+arrows extend; ends are clamped", () => {
  let s = move(empty, order, 1, false);
  assert.equal(keys(s), "a");
  s = move(s, order, 1, true);
  s = move(s, order, 1, true);
  assert.equal(keys(s), "abc");
  s = move(s, order, 9, false);
  assert.equal(keys(s), "e");
  assert.equal(move(empty, [], 1, false), empty);
});

test("deleted songs leave the selection", () => {
  const s = click(click(empty, order, "a", none), order, "c", { ctrl: false, shift: true });
  const p = prune(s, ["a", "c"]);
  assert.equal(keys(p), "ac");
  assert.equal(p.cursor, "c");
  assert.equal(prune(p, ["a", "c"]), p);
});
