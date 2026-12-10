import { useEffect } from "react";
import { player } from "../lib/player";

/** Keys that keep their own meaning: typing, buttons, sliders, menus. */
export function ownsSpace(el: Element | null): boolean {
  return !!el?.closest('input, textarea, select, button, a, [contenteditable="true"], [role="menu"], [role="dialog"], .dropdown-menu');
}

/** Space plays and pauses from anywhere except where it types or presses. */
export function useSpaceToPlay() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A control that already used the key (a dropdown choosing a row) keeps it.
      if (e.defaultPrevented || e.code !== "Space" || e.repeat || e.ctrlKey || e.altKey || e.metaKey || ownsSpace(e.target as Element)) return;
      e.preventDefault();
      player.toggle();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
