/**
 * Explorer-style selection over a list of keys: click picks one, Ctrl+click
 * adds or removes one, Shift+click takes the run from the anchor. `cursor`
 * is the item the keyboard is on.
 */
export type Selection = { keys: Set<string>; anchor: string | null; cursor: string | null };

export const empty: Selection = { keys: new Set(), anchor: null, cursor: null };

export function click(sel: Selection, order: string[], key: string, mods: { ctrl: boolean; shift: boolean }): Selection {
  if (mods.shift && sel.anchor !== null && order.includes(sel.anchor)) {
    const a = order.indexOf(sel.anchor);
    const b = order.indexOf(key);
    const run = order.slice(Math.min(a, b), Math.max(a, b) + 1);
    return { keys: mods.ctrl ? new Set([...sel.keys, ...run]) : new Set(run), anchor: sel.anchor, cursor: key };
  }
  if (mods.ctrl) {
    const keys = new Set(sel.keys);
    if (keys.has(key)) keys.delete(key);
    else keys.add(key);
    return { keys, anchor: key, cursor: key };
  }
  return { keys: new Set([key]), anchor: key, cursor: key };
}

/** Right-click on something outside the selection selects just it, as Explorer does. */
export function contextTarget(sel: Selection, key: string): Selection {
  return sel.keys.has(key) ? { ...sel, cursor: key } : { keys: new Set([key]), anchor: key, cursor: key };
}

/** Arrow keys (dir ±1, or ±columns in a grid) move the cursor; Shift extends the run. */
export function move(sel: Selection, order: string[], dir: number, shift: boolean): Selection {
  if (order.length === 0) return sel;
  const from = sel.cursor !== null ? order.indexOf(sel.cursor) : -1;
  const to = order[from < 0 ? 0 : Math.max(0, Math.min(order.length - 1, from + dir))];
  return click(sel, order, to, { ctrl: false, shift });
}

/** Drop keys that are no longer listed (deleted, filtered out). */
export function prune(sel: Selection, order: string[]): Selection {
  const live = new Set(order);
  if ([...sel.keys].every((k) => live.has(k))) return sel;
  return {
    keys: new Set([...sel.keys].filter((k) => live.has(k))),
    anchor: sel.anchor !== null && live.has(sel.anchor) ? sel.anchor : null,
    cursor: sel.cursor !== null && live.has(sel.cursor) ? sel.cursor : null,
  };
}
