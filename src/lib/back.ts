/**
 * The phone's Back button closes the newest open sheet or page. MainActivity.kt
 * calls `window.__spoutBack()` on Back and leaves the app only when it returns
 * false. (Browser history is no help: Chrome skips entries a page adds without
 * a tap, and a sheet opens after its tap has been handled.)
 */
import { useEffect, useRef } from "react";

const layers: (() => void)[] = [];

(window as unknown as { __spoutBack: () => boolean }).__spoutBack = () => {
  const close = layers.pop();
  close?.();
  return close !== undefined;
};

export function useBack(open: boolean, onClose: () => void) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open) return;
    const layer = () => close.current();
    layers.push(layer);
    return () => {
      const i = layers.indexOf(layer);
      if (i >= 0) layers.splice(i, 1);
    };
  }, [open]);
}
