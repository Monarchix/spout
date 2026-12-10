import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { Clock } from "lucide-react";

import { api, errorMessage, onHistoryChanged, subscribe, type HistoryEntry } from "../api";
import { Button, Card, EmptyState, Page, SearchField } from "../components/ui";
import { dayLabel, plural } from "../lib/format";
import { isAndroid } from "../lib/platform";

const MAX_ROWS = 600;
// On a phone the time and links go under the name.
const COLUMNS = isAndroid ? "minmax(0,1fr) auto" : "64px minmax(0,1fr) auto auto";

const KIND = (link: string): "song" | "album" | "playlist" | "artist" => {
  const m = link.match(/open\.spotify\.com\/(track|album|playlist|artist)\//)?.[1];
  return m === "album" || m === "playlist" || m === "artist" ? m : "song";
};

function time(iso: string): string {
  const d = new Date(iso.includes("T") ? iso : iso.replace(" ", "T"));
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

export function History({
  onError,
  onQueued,
  onAdd,
}: {
  onError: (m: string) => void;
  onQueued: () => void;
  onAdd: () => void;
}) {
  const [entries, setEntries] = useState<HistoryEntry[] | null>(null);
  const [query, setQuery] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);

  const load = useCallback(() => {
    api
      .getHistory()
      .then((h) => setEntries([...h].reverse()))
      .catch((e) => onError(errorMessage(e)));
  }, [onError]);

  useEffect(() => {
    load();
    return subscribe(onHistoryChanged(load));
  }, [load]);

  const needle = query.trim().toLowerCase();
  const shown = useMemo(
    () => (entries ?? []).filter((e) => !needle || e.name.toLowerCase().includes(needle)),
    [entries, needle],
  );

  const again = async (entry: HistoryEntry) => {
    try {
      await api.addLinks(entry.spotify_link);
      onQueued();
    } catch (e) {
      onError(errorMessage(e));
    }
  };

  const open = (url: string) => api.openLink(url).catch((e) => onError(errorMessage(e)));

  if (entries !== null && entries.length === 0) {
    return (
      <Page title="History">
        <div className="h-[60vh]">
          <EmptyState
            icon={<Clock size={24} />}
            title="No history yet"
            body="Every song Spout downloads is listed here with when it came down and where from, so you can fetch it again later."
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

  const total = entries?.length ?? 0;
  let lastDay = "";

  return (
    <Page
      title="History"
      scroll={false}
      meta={entries === null ? "Loading…" : `${plural(total, "song")} downloaded`}
      actions={
        <>
          <SearchField value={query} onChange={setQuery} placeholder="Search songs" label="Search the history" />
          <Button variant="plain" onClick={() => setConfirmClear(true)} title="Forget the whole list">
            Clear history
          </Button>
        </>
      }
    >
      {confirmClear && (
        <Card className="mb-3 shrink-0">
          <div
            role="alertdialog"
            aria-label="Confirm clearing history"
            className="flex items-center gap-3"
            onKeyDown={(e) => e.key === "Escape" && setConfirmClear(false)}
          >
            <span className="t-body flex-1">
              Forget all {total.toLocaleString()} {total === 1 ? "entry" : "entries"}? Your downloaded files stay on
              disk; only this list is cleared.
            </span>
            <Button onClick={() => setConfirmClear(false)}>Keep it</Button>
            <Button
              variant="danger"
              onClick={() => {
                setConfirmClear(false);
                api.clearHistory().catch((e) => onError(errorMessage(e)));
              }}
            >
              Clear history
            </Button>
          </div>
        </Card>
      )}

      <Card pad={false} className="min-h-0 flex flex-col overflow-hidden">
        <div className="flex-1 min-h-0 overflow-auto">
          {shown.length === 0 && entries !== null && (
            <div className="px-3.5 py-8 text-center t-body" style={{ color: "var(--fg-secondary)" }}>
              Nothing matches “{query}”.{" "}
              <button className="btn-link rounded px-1" onClick={() => setQuery("")}>
                Clear the search
              </button>
            </div>
          )}
          {shown.slice(0, MAX_ROWS).map((e, i) => {
            const day = dayLabel(e.date);
            const heading = day !== lastDay;
            lastDay = day;
            const kind = KIND(e.spotify_link);
            return (
              <Fragment key={`${e.date}-${e.name}-${i}`}>
                {heading && (
                  <div
                    className="group-label sticky top-0 z-10 px-3.5 h-8 flex items-center border-b border-[color:var(--hairline)]"
                    style={{
                      background: "color-mix(in srgb, var(--raised) 92%, transparent)",
                      backdropFilter: "blur(8px)",
                    }}
                  >
                    {day}
                  </div>
                )}
                <div
                  className="row grid items-center gap-3 px-3.5 border-b border-[color:var(--hairline)] hover:bg-[var(--fill)]"
                  style={{ gridTemplateColumns: COLUMNS, minHeight: "var(--row-h)" }}
                >
                  {!isAndroid && <span className="t-caption tnum">{time(e.date)}</span>}
                  <span className={isAndroid ? "min-w-0 py-1.5" : "contents"}>
                    <span className="t-body truncate selectable bidi min-w-0 block">{e.name}</span>
                    <span className={`flex items-center gap-0.5 t-caption whitespace-nowrap${isAndroid ? "" : " row-actions"}`}>
                      {isAndroid && <span className="tnum pr-1">{time(e.date)}</span>}
                      {e.youtube_url && (
                        <button
                          onClick={() => open(e.youtube_url as string)}
                          className="pressable btn-link px-1.5 py-0.5 rounded-[var(--r-sm)]"
                          title={`The source it was downloaded from: ${e.youtube_url}`}
                        >
                          YouTube
                        </button>
                      )}
                      <button
                        onClick={() => open(e.spotify_link)}
                        className="pressable btn-link px-1.5 py-0.5 rounded-[var(--r-sm)]"
                        title={e.spotify_link}
                      >
                        {kind === "song" ? "Spotify" : `Spotify ${kind}`}
                      </button>
                    </span>
                  </span>
                  <span className={`flex justify-end${isAndroid ? "" : " row-actions"}`}>
                    <Button
                      size="sm"
                      variant="plain"
                      onClick={() => again(e)}
                      title={
                        kind === "song"
                          ? "Queue this song again. A file already on disk is skipped unless Settings says to replace it."
                          : `This song came from a whole ${kind} link, so all of it is queued again. Files already on disk are skipped unless Settings says to replace them.`
                      }
                    >
                      Download again
                    </Button>
                  </span>
                </div>
              </Fragment>
            );
          })}
          {shown.length > MAX_ROWS && (
            <div className="px-3.5 py-3 t-caption text-center">
              Showing the newest {MAX_ROWS.toLocaleString()} of {shown.length.toLocaleString()}. Search to narrow it
              down.
            </div>
          )}
        </div>
      </Card>
    </Page>
  );
}
