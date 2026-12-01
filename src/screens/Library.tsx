import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, FolderOpen, Library as LibraryIcon, Play, RefreshCw, Trash2 } from "lucide-react";

import { api, errorMessage, onLibraryDuration, onJobFinished, subscribe, type Track } from "../api";
import { Button, Card, EmptyState, Meta, Page, SearchField, Skeleton } from "../components/ui";
import { bytes, duration, plural } from "../lib/format";

/** Rows drawn at once. Past this the search box is the way in, not the scrollbar. */
const MAX_ROWS = 600;
const COLUMNS = "minmax(0,1.6fr) minmax(0,1fr) 72px 80px 104px";

type SortKey = "added" | "title" | "artist" | "length" | "size";

const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

function sortTracks(list: Track[], key: SortKey, desc: boolean): Track[] {
  const cmp: Record<SortKey, (a: Track, b: Track) => number> = {
    added: (a, b) => b.modified - a.modified,
    title: (a, b) => collator.compare(a.title, b.title),
    artist: (a, b) => collator.compare(a.artist, b.artist) || collator.compare(a.title, b.title),
    length: (a, b) => (a.duration ?? -1) - (b.duration ?? -1),
    size: (a, b) => a.size - b.size,
  };
  const sorted = [...list].sort(cmp[key]);
  return desc ? sorted.reverse() : sorted;
}

export function Library({ onError, onAdd }: { onError: (m: string) => void; onAdd: () => void }) {
  const [tracks, setTracks] = useState<Track[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [confirm, setConfirm] = useState<string | null>(null);
  const [missing, setMissing] = useState<string | null>(null);
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "added", desc: false });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setTracks(await api.scanLibrary());
      setMissing(null);
    } catch (e) {
      // An output folder that does not exist yet is an empty library, not a fault.
      setTracks([]);
      setMissing(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // New files appear when a download finishes.
  useEffect(() => subscribe(onJobFinished(() => void load())), [load]);

  // Durations arrive one file at a time from ffprobe; apply them in batches so
  // a big library does not re-render once per file.
  const pending = useRef(new Map<string, number | null>());
  useEffect(() => {
    const flush = setInterval(() => {
      if (pending.current.size === 0) return;
      const batch = pending.current;
      pending.current = new Map();
      setTracks((prev) => prev && prev.map((t) => (batch.has(t.path) ? { ...t, duration: batch.get(t.path) ?? null } : t)));
    }, 250);
    const un = subscribe(onLibraryDuration((d) => pending.current.set(d.path, d.duration)));
    return () => {
      clearInterval(flush);
      un();
    };
  }, []);

  const needle = query.trim().toLowerCase();
  const shown = useMemo(
    () =>
      sortTracks(
        (tracks ?? []).filter(
          (t) => !needle || t.title.toLowerCase().includes(needle) || t.artist.toLowerCase().includes(needle),
        ),
        sort.key,
        sort.desc,
      ),
    [tracks, needle, sort],
  );

  const remove = async (track: Track) => {
    try {
      await api.trashFile(track.path);
      setConfirm(null);
      setTracks((prev) => prev && prev.filter((t) => t.path !== track.path));
    } catch (e) {
      onError(errorMessage(e));
    }
  };

  const fail = (e: unknown) => onError(errorMessage(e));
  const openFolder = () => api.openOutputFolder().catch(fail);

  if (tracks !== null && tracks.length === 0 && !loading) {
    return (
      <Page title="Library">
        <div className="h-[60vh]">
          <EmptyState
            icon={<LibraryIcon size={24} />}
            title="No songs yet"
            body={missing ?? "Songs you download appear here with their length and size, ready to play."}
            action={
              <Button variant="primary" onClick={onAdd}>
                Add links
              </Button>
            }
          />
        </div>
      </Page>
    );
  }

  const all = tracks ?? [];
  const totalBytes = all.reduce((n, t) => n + t.size, 0);
  const totalSeconds = all.reduce((n, t) => n + (t.duration ?? 0), 0);
  const artists = new Set(all.map((t) => t.artist).filter(Boolean)).size;
  const formats = new Set(all.map((t) => t.ext.toLowerCase()));

  const header = (key: SortKey, label: string, right = false) => {
    const active = sort.key === key;
    return (
      <button
        className={`pressable btn-plain h-6 px-1.5 -mx-1.5 rounded-[var(--r-sm)] inline-flex items-center gap-1 t-caption ${right ? "justify-self-end" : "justify-self-start"}`}
        style={active ? { color: "var(--fg)" } : undefined}
        onClick={() => setSort((s) => ({ key, desc: s.key === key ? !s.desc : false }))}
        aria-sort={active ? (sort.desc ? "descending" : "ascending") : undefined}
        title={`Sort by ${label.toLowerCase()}`}
      >
        {label}
        {active && (sort.desc ? <ArrowDown size={11} aria-hidden /> : <ArrowUp size={11} aria-hidden />)}
      </button>
    );
  };

  return (
    <Page
      title="Library"
      scroll={false}
      meta={
        tracks === null ? (
          "Reading the folder…"
        ) : (
          <Meta
            items={[
              plural(all.length, "song"),
              plural(artists, "artist"),
              totalSeconds > 0 && duration(totalSeconds),
              bytes(totalBytes),
            ]}
          />
        )
      }
      actions={
        <>
          <SearchField value={query} onChange={setQuery} placeholder="Search title or artist" label="Search the library" />
          <Button label="Read the folder again" onClick={load} loading={loading}>
            {!loading && <RefreshCw size={14} aria-hidden />}
          </Button>
          <Button onClick={openFolder}>Open folder</Button>
        </>
      }
    >
      <Card pad={false} className="flex-1 min-h-0 flex flex-col overflow-hidden">
        <div
          className="grid items-center gap-3 px-3.5 h-9 shrink-0 border-b border-[color:var(--hairline)]"
          style={{ gridTemplateColumns: COLUMNS }}
          role="row"
        >
          {header("title", "Title")}
          {header("artist", "Artist")}
          {header("length", "Length", true)}
          {header("size", "Size", true)}
          <span className="justify-self-end">
            {sort.key !== "added" && (
              <button
                className="pressable btn-link t-caption h-6 px-1.5 rounded-[var(--r-sm)]"
                onClick={() => setSort({ key: "added", desc: false })}
              >
                Newest first
              </button>
            )}
          </span>
        </div>

        <div className="flex-1 min-h-0 overflow-auto">
          {tracks === null &&
            [0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="px-3.5 flex items-center" style={{ height: "var(--row-h)" }}>
                <Skeleton className="h-2.5 w-1/2" />
              </div>
            ))}

          {shown.length === 0 && tracks !== null && (
            <div className="px-3.5 py-8 text-center t-body" style={{ color: "var(--fg-secondary)" }}>
              Nothing matches “{query}”.{" "}
              <button className="btn-link rounded px-1" onClick={() => setQuery("")}>
                Clear the search
              </button>
            </div>
          )}

          {shown.slice(0, MAX_ROWS).map((t) => (
            <div key={t.path} className="border-b last:border-b-0 border-[color:var(--hairline)]">
              <div
                className="row grid items-center gap-3 px-3.5 hover:bg-[var(--fill)]"
                style={{ gridTemplateColumns: COLUMNS, minHeight: "var(--row-h)" }}
                onDoubleClick={() => api.playFile(t.path).catch(fail)}
                title={t.path}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <span className="t-body truncate bidi min-w-0">{t.title}</span>
                  {formats.size > 1 && (
                    <span className="t-caption uppercase shrink-0" style={{ color: "var(--fg-tertiary)" }}>
                      {t.ext}
                    </span>
                  )}
                </span>
                <span className="t-body truncate bidi" style={{ color: "var(--fg-secondary)" }}>
                  {t.artist || "—"}
                </span>
                <span className="t-body tnum text-right" style={{ color: "var(--fg-secondary)" }}>
                  {duration(t.duration)}
                </span>
                <span className="t-body tnum text-right" style={{ color: "var(--fg-secondary)" }}>
                  {bytes(t.size)}
                </span>
                <span className="row-actions flex items-center justify-end gap-0.5" data-open={confirm === t.path}>
                  <Button variant="plain" size="sm" label="Play" onClick={() => api.playFile(t.path).catch(fail)}>
                    <Play size={13} aria-hidden />
                  </Button>
                  <Button
                    variant="plain"
                    size="sm"
                    label="Show in folder"
                    onClick={() => api.revealFile(t.path).catch(fail)}
                  >
                    <FolderOpen size={13} aria-hidden />
                  </Button>
                  <Button variant="plain" size="sm" label="Move to the Recycle Bin" onClick={() => setConfirm(t.path)}>
                    <Trash2 size={13} aria-hidden />
                  </Button>
                </span>
              </div>

              {/* Destructive actions confirm, and the copy states exactly what
                  happens — the file goes to the Recycle Bin, not away for good. */}
              {confirm === t.path && (
                <div
                  role="alertdialog"
                  aria-label="Confirm delete"
                  className="px-3.5 py-2.5 flex items-center gap-3 border-t border-[color:var(--hairline)]"
                  style={{ background: "color-mix(in srgb, var(--red) 6%, transparent)" }}
                  onKeyDown={(e) => e.key === "Escape" && setConfirm(null)}
                >
                  <span className="t-body flex-1 min-w-0">
                    Move <strong className="bidi">{t.title}</strong> to the Recycle Bin? You can restore it from
                    there.
                  </span>
                  <Button onClick={() => setConfirm(null)}>Keep it</Button>
                  <Button variant="danger" onClick={() => remove(t)}>
                    Move to Recycle Bin
                  </Button>
                </div>
              )}
            </div>
          ))}

          {shown.length > MAX_ROWS && (
            <div className="px-3.5 py-3 t-caption text-center">
              Showing {MAX_ROWS.toLocaleString()} of {plural(shown.length, "song")}. Search to narrow it down.
            </div>
          )}
        </div>
      </Card>
    </Page>
  );
}
