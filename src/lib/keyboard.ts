/**
 * Phone keyboard. The window shrinks above it (MainActivity makes room), so
 * a big drop in height means it is open: the bottom bar and mini player step
 * aside (`kb-open` on <html>), and the box being typed in is scrolled into view.
 */
const typing = (e: Element | null) =>
  e instanceof HTMLTextAreaElement || (e instanceof HTMLInputElement && !["checkbox", "radio", "range", "button"].includes(e.type));

let watching = false;

export function watchKeyboard() {
  if (watching) return;
  watching = true;
  // The full height per width: turning the phone changes the width, the keyboard never does.
  const tallest = new Map<number, number>();
  const update = () => {
    const w = window.innerWidth;
    const full = Math.max(tallest.get(w) ?? 0, window.innerHeight);
    tallest.set(w, full);
    const open = full - window.innerHeight > 150 && typing(document.activeElement);
    document.documentElement.classList.toggle("kb-open", open);
    if (open) document.activeElement!.scrollIntoView({ block: "nearest" });
  };
  update();
  window.addEventListener("resize", update);
  document.addEventListener("focusout", () => setTimeout(update, 50));
  document.addEventListener("focusin", () => setTimeout(update, 300));
}
