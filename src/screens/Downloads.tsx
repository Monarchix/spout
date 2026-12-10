import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  Loader2,
  MinusCircle,
  Trash2,
  X,
  XCircle,
} from "lucide-react";

import { api, errorMessage, onLogLine, subscribe, type Job, type LogLine, type Song } from "../api";
import { Button, Card, EmptyState, Meta, Page, Pill, Progress } from "../components/ui";
import { percent, plural } from "../lib/format";
import { isAndroid } from "../lib/platform";
import { listItem } from "../lib/motion";

const LOG_CAP = 5000;

const JOB_PILL: Record<Job["status"], { tone: "green" | "red" | "amber" | "neutral"; label: string }> = {
  waiting: { tone: "neutral", label: "Waiting" },
  processing: { tone: "amber", label: "Downloading" },
  done: { tone: "green", label: "Done" },
  failed: { tone: "red", label: "Failed" },
  cancelled: { tone: "neutral", label: "Cancelled" },
};

const KIND: Record<Job["kind"], string> = { track: "Song", album: "Album", playlist: "Playlist", artist: "Artist" };

/** Status in shape as well as colour, so it reads without the colour. */
const SONG: Record<Song["status"], { label: string; icon: ReactNode }> = {
  processing: {
    label: "Working",
    icon: <Loader2 size={14} className="animate-spin" style={{ color: "var(--amber)" }} aria-hidden />,
  },
  downloaded: { label: "Downloaded", icon: <CheckCircle2 size={14} style={{ color: "var(--green)" }} aria-hidden /> },
  skipped: {
    label: "Already on disk",
    icon: <MinusCircle size={14} style={{ color: "var(--fg-tertiary)" }} aria-hidden />,
  },
  failed: { label: "Failed", icon: <XCircle size={14} style={{ color: "var(--red)" }} aria-hidden /> },
};

function count(job: Job, status: Song["status"]): number {
  return job.songs.filter((s) => s.status === status).length;
}

const isFinished = (j: Job) => j.status === "done" || j.status === "failed" || j.status === "cancelled";
const hasFailures = (j: Job) => j.status === "failed" || count(j, "failed") > 0;

function jobName(job: Job): string {
  if (job.title) return job.title;
  if (job.kind === "track" && job.songs[0]) return job.songs[0].name;
  return `${KIND[job.kind]} link`;
}

/** Songs spotDL has finished with. Its own "N/M complete" counter is the
 *  truth: a song listed twice in one link is one row but two steps. */
function settledOf(job: Job): number {
  const rows = job.songs.filter((s) => s.status !== "processing").length;
  const n = Math.max(job.done, rows);
  return job.total ? Math.min(n, job.total) : n;
}

/** Which cards are open, kept while the screen is closed. */
const openState = new Map<number, boolean>();

export function Downloads({
  jobs,
  onError,
  onAdd,
}: {
  jobs: Job[];
  onError: (m: string) => void;
  onAdd: () => void;
}) {
  const fail = (e: unknown) => onError(errorMessage(e));
  const [onlyFailed, setOnlyFailed] = useState(false);

  const totals = useMemo(() => {
    const t = { downloaded: 0, skipped: 0, failed: 0 };
    for (const j of jobs) {
      t.downloaded += count(j, "downloaded");
      t.skipped += count(j, "skipped");
      t.failed += count(j, "failed");
    }
    return t;
  }, [jobs]);

  const failedLinks = jobs.filter(hasFailures).length;
  const filtering = onlyFailed && failedLinks > 0;
  const shown = filtering ? jobs.filter(hasFailures) : jobs;
  const current = shown.filter((j) => j.status === "processing");
  const waiting = shown.filter((j) => j.status === "waiting");
  const finished = shown.filter(isFinished).reverse();
  const running = jobs.find((j) => j.status === "processing");

  if (jobs.length === 0) {
    return (
      <Page title="Downloads" scroll={false} footer={<LogPanel onError={onError} />}>
        <EmptyState
          icon={<Download size={24} />}
          title="Nothing in the queue"
          body="Paste a Spotify link and Spout fetches every song in it. Links run one after another; the songs of one link download side by side."
          action={
            <Button variant="primary" onClick={onAdd}>
              Add links
            </Button>
          }
        />
      </Page>
    );
  }

  const meta = (
    <Meta
      items={[
        running ? (
          <span className="flex items-center gap-1.5">
            <span className="dot dot-amber breathing" aria-hidden />
            Downloading
          </span>
        ) : waiting.length === 0 ? (
          "Queue finished"
        ) : null,
        <span style={totals.downloaded ? { color: "var(--green)" } : undefined}>{totals.downloaded} downloaded</span>,
        totals.skipped > 0 && `${totals.skipped} already on disk`,
        totals.failed > 0 && <span style={{ color: "var(--red)" }}>{totals.failed} failed</span>,
        waiting.length > 0 && `${plural(waiting.length, "link")} waiting`,
      ]}
    />
  );

  return (
    <Page
      title="Downloads"
      meta={meta}
      scroll={false}
      actions={
        <>
          {failedLinks > 0 && (
            <Button
              variant={filtering ? "link" : "plain"}
              onClick={() => setOnlyFailed((v) => !v)}
              title={filtering ? "Show every link again" : "Show only the links where something failed, and why"}
            >
              {filtering ? "Show all" : "Only failed"}
            </Button>
          )}
          {jobs.some(isFinished) && (
            <Button onClick={() => api.clearFinished().catch(fail)} title="Remove finished links from this list">
              Clear finished
            </Button>
          )}
          <Button variant="primary" onClick={onAdd}>
            Add links
          </Button>
        </>
      }
      footer={<LogPanel onError={onError} />}
    >
      <div className="flex-1 min-h-0 overflow-auto -mx-1 px-1 scroll-fade-top">
        <div className="grid gap-5 pb-2 pt-1">
          {current.length > 0 && (
            <Group label="Now">
              {current.map((job) => (
                <JobCard key={job.id} job={job} onError={onError} onlyFailed={filtering} />
              ))}
            </Group>
          )}
          {waiting.length > 0 && (
            <Group label="Up next" count={waiting.length}>
              {waiting.map((job) => (
                <JobCard key={job.id} job={job} onError={onError} onlyFailed={filtering} />
              ))}
            </Group>
          )}
          {finished.length > 0 && (
            <Group label="Finished" count={finished.length}>
              {finished.map((job) => (
                <JobCard key={job.id} job={job} onError={onError} onlyFailed={filtering} />
              ))}
            </Group>
          )}
        </div>
      </div>
    </Page>
  );
}

function Group({ label, count, children }: { label: string; count?: number; children: ReactNode }) {
  return (
    <section className="grid gap-2">
      <h2 className="group-label px-1 flex items-center gap-1.5">
        {label}
        {count !== undefined && <span className="tnum" style={{ color: "var(--fg-tertiary)" }}>{count}</span>}
      </h2>
      {children}
    </section>
  );
}

function JobCard({ job, onError, onlyFailed }: { job: Job; onError: (m: string) => void; onlyFailed: boolean }) {
  const fail = (e: unknown) => onError(errorMessage(e));
  const finished = isFinished(job);
  const failed = count(job, "failed");
  const got = count(job, "downloaded") + count(job, "skipped");
  const settled = settledOf(job);
  const defaultOpen = job.status === "processing" || (finished && hasFailures(job));
  const [open, setOpenState] = useState(() => openState.get(job.id) ?? defaultOpen);
  const setOpen = (v: boolean) => {
    openState.set(job.id, v);
    setOpenState(v);
  };
  const pill = JOB_PILL[job.status];
  const songs = onlyFailed ? job.songs.filter((s) => s.status === "failed") : job.songs;
  const live = job.status === "processing";

  const progressText = job.total
    ? live
      ? `${settled} of ${plural(job.total, "song")}`
      : plural(job.total, "song")
    : job.songs.length > 0
      ? plural(job.songs.length, "song")
      : job.status === "waiting"
        ? "Waiting for its turn"
        : null;

  return (
    <Card pad={false}>
      <div className={`flex items-center gap-2.5 px-3.5 ${live ? "pt-3 pb-2.5" : "py-2.5"}`}>
        <button
          onClick={() => setOpen(!open)}
          disabled={job.songs.length === 0}
          className="pressable btn-plain shrink-0 grid place-items-center w-6 h-6 rounded-[var(--r-sm)] disabled:opacity-30"
          aria-expanded={open}
          aria-label={open ? "Hide songs" : "Show songs"}
        >
          {open ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
        </button>
        <div className="min-w-0 flex-1">
          <div
            className={`${live ? "t-title" : "t-body"} truncate bidi`}
            style={live ? undefined : { fontWeight: 600 }}
            title={job.link}
          >
            {jobName(job)}
          </div>
          <div className="t-caption tnum flex items-center gap-1.5 min-w-0">
            <Meta
              items={[
                KIND[job.kind],
                // On a phone the state pill rides in this line, so the name keeps its width.
                isAndroid && <Pill tone={pill.tone}>{pill.label}</Pill>,
                progressText,
                job.duplicates > 0 && (
                  <span title={`${plural(job.duplicates, "song")} appeared twice in this link and came down once`}>
                    {plural(job.duplicates, "duplicate")}
                  </span>
                ),
                failed > 0 && <span style={{ color: "var(--red)" }}>{failed} failed</span>,
                <button
                  className="hover:underline underline-offset-2"
                  style={{ color: "var(--tint)" }}
                  onClick={() => api.openLink(job.link).catch(fail)}
                  title={job.link}
                >
                  Spotify
                </button>,
              ]}
            />
          </div>
        </div>

        {!isAndroid && <Pill tone={pill.tone}>{pill.label}</Pill>}

        <div className="flex items-center gap-1 shrink-0">
          {!finished && (
            <Button size="sm" onClick={() => api.cancelJob(job.id).catch(fail)} title="Stop this link now">
              Cancel
            </Button>
          )}
          {finished && got > 0 && !isAndroid && (
            <Button
              size="sm"
              variant="plain"
              onClick={() => api.openOutputFolder().catch(fail)}
              title="Open the folder the songs were saved to"
            >
              Open folder
            </Button>
          )}
          {finished && (failed > 0 || job.status !== "done") && (
            <Button
              size="sm"
              onClick={() => api.retryJob(job.id).catch(fail)}
              title="Run this link again. Songs already on disk are skipped, so only the missing ones download."
            >
              {failed > 0 ? `Retry ${failed} failed` : "Try again"}
            </Button>
          )}
          {finished && (
            <Button size="sm" variant="plain" label="Remove from this list" onClick={() => api.removeJob(job.id).catch(fail)}>
              <X size={14} aria-hidden />
            </Button>
          )}
        </div>
      </div>

      {live && (
        <div className="px-3.5 pb-3">
          <Progress value={job.total ? percent(settled, job.total) : 3} />
        </div>
      )}

      {job.error && (
        <div
          className="flex items-start gap-2 px-3.5 py-2.5 t-body selectable break-words border-t border-[color:var(--hairline)]"
          role="alert"
        >
          <AlertCircle size={14} className="shrink-0 mt-0.5" style={{ color: "var(--red)" }} aria-hidden />
          <span>{job.error}</span>
        </div>
      )}

      {open && songs.length > 0 && (
        <ul className="border-t border-[color:var(--hairline)]">
          <AnimatePresence initial={false}>
            {songs.map((song) => (
              <SongRow key={song.name} song={song} onError={onError} />
            ))}
          </AnimatePresence>
        </ul>
      )}
    </Card>
  );
}

function SongRow({ song, onError }: { song: Song; onError: (m: string) => void }) {
  const s = SONG[song.status];
  return (
    <motion.li
      variants={listItem}
      initial="hidden"
      animate="visible"
      className="row px-3.5 border-b last:border-b-0 border-[color:var(--hairline)]"
    >
      <div className="flex items-center gap-2.5" style={{ minHeight: "var(--row-h)" }}>
        <span className="shrink-0 grid place-items-center w-6" title={s.label}>
          {s.icon}
        </span>
        <span className="t-body truncate flex-1 min-w-0 selectable bidi">{song.name}</span>
        <span className="t-caption shrink-0" style={song.status === "failed" ? { color: "var(--red)" } : undefined}>
          {song.status === "processing" ? song.stage || s.label : s.label}
        </span>
        <span className={`shrink-0 w-[68px] justify-end ${isAndroid ? "hidden" : "flex"}`}>
          {song.url && (
            <button
              onClick={() => api.openLink(song.url as string).catch((e) => onError(errorMessage(e)))}
              className="pressable btn-link t-caption px-1.5 py-0.5 rounded-[var(--r-sm)]"
              title={`The source spotDL matched: ${song.url}`}
            >
              YouTube
            </button>
          )}
        </span>
      </div>
      {song.error && (
        <div
          className="t-caption pb-2.5 pl-[34px] pr-[78px] selectable break-words"
          style={{ color: "var(--fg-secondary)" }}
          role="alert"
        >
          {song.error}
        </div>
      )}
    </motion.li>
  );
}

/** Raw spotDL output. Collapsed by default: the rows above say the same thing
 *  in plainer words, and this is for when they do not say enough. */
function LogPanel({ onError }: { onError: (m: string) => void }) {
  const [open, setOpen] = useState(false);
  const [lines, setLines] = useState<LogLine[]>([]);
  const [copied, setCopied] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);

  useEffect(() => {
    api.getLog().then(setLines).catch(() => {});
    return subscribe(
      onLogLine((line) =>
        setLines((prev) => {
          if (prev.length > 0 && prev[prev.length - 1].seq >= line.seq) return prev;
          const next = prev.length >= LOG_CAP ? prev.slice(prev.length - LOG_CAP + 1) : prev.slice();
          next.push(line);
          return next;
        }),
      ),
    );
  }, []);

  // Follow the tail unless the user has scrolled up to read something.
  useEffect(() => {
    if (open && pinned.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [lines, open]);

  const errors = lines.filter((l) => l.level === "error").length;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(lines.map((l) => l.text).join("\n"));
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch (e) {
      onError(errorMessage(e));
    }
  };

  return (
    <Card pad={false} className="shrink-0 mt-3">
      <div className="flex items-center gap-2 pl-2 pr-2 h-10">
        <button
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="pressable btn-plain flex items-center gap-2 flex-1 min-w-0 h-8 px-1.5 rounded-[var(--r-md)] text-left"
        >
          {open ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
          <span className="t-label whitespace-nowrap" style={{ color: "var(--fg)" }}>
            spotDL log
          </span>
          {!isAndroid && <span className="t-caption tnum">{plural(lines.length, "line")}</span>}
          {errors > 0 && <Pill tone="red">{plural(errors, "error")}</Pill>}
        </button>
        <Button size="sm" variant="plain" onClick={copy} disabled={lines.length === 0} title="Copy the whole log">
          {copied ? "Copied" : "Copy"}
        </Button>
        <Button
          size="sm"
          variant="plain"
          label="Clear the log"
          disabled={lines.length === 0}
          onClick={() => {
            api.clearLog().catch(() => {});
            setLines([]);
          }}
        >
          <Trash2 size={13} aria-hidden />
        </Button>
      </div>
      {open && (
        <div
          ref={box}
          onScroll={(e) => {
            const el = e.currentTarget;
            pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
          }}
          className="mono selectable overflow-auto px-3.5 py-2 border-t border-[color:var(--hairline)]"
          style={{
            height: "clamp(120px, 26vh, 240px)",
            background: "var(--sunken)",
            borderRadius: "0 0 var(--r-lg) var(--r-lg)",
            lineHeight: 1.55,
          }}
        >
          {lines.length === 0 && <div style={{ color: "var(--fg-tertiary)" }}>Nothing has run yet.</div>}
          {lines.map((l) => (
            <div
              key={l.seq}
              className="whitespace-pre-wrap break-all bidi px-1 -mx-1 rounded-[3px]"
              style={{
                color:
                  l.level === "error"
                    ? "var(--red)"
                    : l.level === "ok"
                      ? "var(--green)"
                      : l.level === "cmd"
                        ? "var(--fg-tertiary)"
                        : "var(--fg-secondary)",
                background: l.level === "error" ? "color-mix(in srgb, var(--red) 9%, transparent)" : undefined,
              }}
            >
              {l.text}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
