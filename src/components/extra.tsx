/**
 * Form controls Spout uses on several screens, plus the logo.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { Check, ChevronDown } from "lucide-react";

import { snap } from "../lib/motion";
import { useBack } from "../lib/back";

/**
 * The Spout mark: one flat colour, no container. The viewBox matches
 * assets/logo.svg, so the note keeps its margin and nothing can clip it.
 */
export function Logo({ size = 22 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      className="shrink-0"
      style={{ overflow: "visible" }}
      aria-hidden
    >
      <g fill="var(--tint)" transform="translate(16 16) scale(1.36) translate(-16.9 -15.05)">
        <ellipse cx="13.727" cy="20.6" rx="4.5" ry="3.5" transform="rotate(-22 13.727 20.6)" />
        <path d="M15.4 19.964V7.3c0-.8.6-1.4 1.4-1.4.7 0 1.2.5 1.3 1.2.5 3.3 6.400 3.300 6.400 8.400 0 .6-.5 1.100-1.100 1.100-.5 0-.9-.3-1.100-.8-.6-1.700-2.100-2.600-4.200-3V19.964z" />
      </g>
    </svg>
  );
}

/**
 * A labelled on/off switch, with room for the reason it exists. The whole row
 * is the control, so the label is as easy to hit as the switch.
 */
export function Toggle({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="group flex items-start gap-3 w-full text-left rounded-[var(--r-sm)]"
    >
      <span className="min-w-0 flex-1">
        <span className="t-body block" style={{ fontWeight: 500 }}>
          {label}
        </span>
        {hint && <span className="t-caption block mt-0.5">{hint}</span>}
      </span>
      <span className="switch mt-0.5" aria-checked={checked} aria-hidden />
    </button>
  );
}

/** One of a few mutually exclusive options, shown side by side. */
export function Choice({
  active,
  onClick,
  title,
  body,
}: {
  active: boolean;
  onClick: () => void;
  title: string;
  body: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className="pressable flex-1 text-left rounded-[var(--r-md)] px-3 py-2.5 transition-colors duration-150"
      style={{
        boxShadow: active ? "inset 0 0 0 1.5px var(--tint)" : "inset 0 0 0 1px var(--hairline)",
        background: active ? "var(--tint-quiet)" : "transparent",
      }}
    >
      <div className="t-label" style={{ color: active ? "var(--tint)" : "var(--fg)" }}>
        {title}
      </div>
      <div className="t-caption">{body}</div>
    </button>
  );
}

/**
 * Spout's one dropdown: a button that shows the choice, and a list drawn in
 * the app's own material (not Windows' native popup). Arrow keys, Home, End,
 * Enter and Escape work as in a native select; the list opens upward when
 * there is no room below, and closes on a click elsewhere, a scroll or a
 * resize. `variant="field"` fills a form column; `"quiet"` sits in a toolbar.
 */
export function Select({
  value,
  onChange,
  options,
  label,
  variant = "field",
}: {
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  label: string;
  variant?: "field" | "quiet";
}) {
  const [at, setAt] = useState<{ left: number; width: number; top?: number; bottom?: number } | null>(null);
  const [active, setActive] = useState(0);
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  const chosen = Math.max(0, options.findIndex((o) => o.value === value));
  const open = at !== null;

  const show = () => {
    const r = btn.current?.getBoundingClientRect();
    if (!r) return;
    const row = matchMedia("(max-width: 640px)").matches ? 44 : 32;
    const tall = Math.min(options.length * row + 10, 320);
    const up = innerHeight - r.bottom < tall + 12 && r.top > innerHeight - r.bottom;
    const width = Math.max(r.width, 168);
    const left = Math.min(r.left, innerWidth - width - 8);
    setAt(up ? { left, width, bottom: innerHeight - r.top + 6 } : { left, width, top: r.bottom + 6 });
    setActive(chosen);
  };
  const close = (refocus = true) => {
    setAt(null);
    if (refocus) btn.current?.focus();
  };
  const choose = (i: number) => {
    if (options[i] && options[i].value !== value) onChange(options[i].value);
    close();
  };

  // The phone's Back button closes the list before the page under it.
  useBack(open, () => close());

  // Keep the highlighted row in sight when the list scrolls.
  useEffect(() => {
    if (open) document.getElementById(`${id}-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [open, active, id]);

  useEffect(() => {
    if (!open) return;
    list.current?.focus();
    const away = (e: Event) => {
      const t = e.target as Node;
      if (!list.current?.contains(t) && !btn.current?.contains(t)) close(false);
    };
    const gone = (e: Event) => !list.current?.contains(e.target as Node) && close(false);
    const blur = () => close(false);
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("scroll", gone, true);
    window.addEventListener("resize", blur);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("scroll", gone, true);
      window.removeEventListener("resize", blur);
      window.removeEventListener("blur", blur);
    };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <button
        ref={btn}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? `${id}-list` : undefined}
        aria-label={label}
        title={variant === "quiet" ? label : undefined}
        className={`dropdown dropdown-${variant} inline-flex items-center gap-2 h-8 pl-3 pr-2.5 rounded-[var(--r-md)] ${variant === "field" ? "w-full t-body" : "t-label"}`}
        onClick={() => (open ? close() : show())}
        onKeyDown={(e) => {
          if (open || !["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) return;
          e.preventDefault();
          show();
        }}
      >
        <span className="flex-1 min-w-0 truncate text-left">{options[chosen]?.label}</span>
        <ChevronDown size={14} aria-hidden className="dropdown-chevron shrink-0" />
      </button>
      {createPortal(
        <AnimatePresence>
          {at && (
            <motion.div
              ref={list}
              id={`${id}-list`}
              role="listbox"
              aria-label={label}
              tabIndex={-1}
              aria-activedescendant={`${id}-${active}`}
              className="dropdown-menu fixed z-[70] p-1 rounded-[var(--r-md)] outline-none max-h-[320px] overflow-y-auto overscroll-contain"
              style={{ left: at.left, top: at.top, bottom: at.bottom, minWidth: at.width, transformOrigin: at.top !== undefined ? "top" : "bottom" }}
              initial={{ opacity: 0, scale: 0.97 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, transition: { duration: 0.1 } }}
              transition={snap}
              onKeyDown={(e) => {
                const n = options.length;
                if (e.key === "ArrowDown") setActive((i) => (i + 1) % n);
                else if (e.key === "ArrowUp") setActive((i) => (i - 1 + n) % n);
                else if (e.key === "Home") setActive(0);
                else if (e.key === "End") setActive(n - 1);
                else if (e.key === "Enter" || e.key === " ") choose(active);
                else if (e.key === "Escape") close();
                else if (e.key === "Tab") return close(false);
                else return;
                e.preventDefault();
              }}
            >
              {options.map((o, i) => (
                <div
                  key={o.value}
                  id={`${id}-${i}`}
                  role="option"
                  aria-selected={i === chosen}
                  data-active={i === active || undefined}
                  className="dropdown-option flex items-center gap-2 h-8 pl-2.5 pr-3 rounded-[var(--r-sm)] t-body whitespace-nowrap"
                  onPointerMove={() => setActive(i)}
                  onClick={() => choose(i)}
                >
                  <Check size={14} aria-hidden className="dropdown-check shrink-0" />
                  {o.label}
                </div>
              ))}
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </>
  );
}

export function Slider({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
}) {
  return (
    <label className="block">
      <span className="flex items-center justify-between mb-2">
        <span className="t-label">{label}</span>
        <span className="tnum t-label px-1.5 rounded" style={{ background: "var(--fill)" }}>
          {value}
        </span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full"
      />
    </label>
  );
}

/** A settings section: title and one line of why, then its rows. */
export function Section({
  id,
  title,
  body,
  children,
}: {
  id?: string;
  title: string;
  body?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-2">
      <div className="mb-2 px-1">
        <h2 className="t-title">{title}</h2>
        {body && <p className="t-caption mt-0.5">{body}</p>}
      </div>
      <div className="card p-4 grid gap-4">{children}</div>
    </section>
  );
}

/** A hairline between groups inside a card. */
export function Divider() {
  return <div className="h-px -mx-4" style={{ background: "var(--hairline)" }} />;
}
