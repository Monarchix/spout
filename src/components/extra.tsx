/**
 * Form controls Spout uses on several screens, plus the logo.
 */
import type { ReactNode } from "react";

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

export function Select({
  value,
  onChange,
  options,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  label: string;
}) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      aria-label={label}
      className="field select w-full h-8 px-2.5 rounded-[var(--r-md)] t-body"
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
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
