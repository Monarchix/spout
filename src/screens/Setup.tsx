import { useCallback, useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, Circle, Loader2 } from "lucide-react";

import {
  api,
  errorMessage,
  onDepsChanged,
  onDepsProgress,
  subscribe,
  type DepsItem,
  type DepsProgress,
  type DepsStatus,
} from "../api";
import { Button, Card, Meta, Page, Progress } from "../components/ui";
import { Divider } from "../components/extra";
import { bytes as formatBytes, sinceLabel } from "../lib/format";
import { isAndroid, isMac } from "../lib/platform";

/** What each tool is for, in a line, so the list explains itself. */
const PURPOSE: Record<DepsItem["id"], string> = {
  uv: "Installs and runs Python for spotDL",
  spotdl: "Reads Spotify and finds each song on YouTube",
  ytdlp: "Downloads the audio from YouTube",
  ffmpeg: "Converts the audio and reads song lengths",
  deno: "Lets yt-dlp read YouTube's player",
};

/**
 * Spout's own tools: uv, spotDL, yt-dlp, ffmpeg and Deno, kept in the deps folder
 * next to the app. Installs itself on first run; this screen shows what is
 * there, which versions, when they were checked, and offers "Check now".
 */
export function Setup({
  onError,
  onReady,
  onOpenSettings,
}: {
  onError: (m: string) => void;
  onReady: () => void;
  onOpenSettings: () => void;
}) {
  const [status, setStatus] = useState<DepsStatus | null>(null);
  const [progress, setProgress] = useState<Record<string, DepsProgress>>({});
  const [starting, setStarting] = useState(false);

  const refresh = useCallback(() => {
    api
      .depsStatus()
      .then((s) => {
        setStatus(s);
        setProgress(Object.fromEntries(s.progress.map((p) => [p.item, p])));
      })
      .catch((e) => onError(errorMessage(e)));
  }, [onError]);

  useEffect(() => {
    refresh();
    const a = subscribe(onDepsProgress((p) => setProgress((prev) => ({ ...prev, [p.item]: p }))));
    const b = subscribe(onDepsChanged(() => refresh()));
    return () => {
      a();
      b();
    };
  }, [refresh]);

  const act = async (f: () => Promise<void>) => {
    setStarting(true);
    try {
      await f();
      refresh();
    } catch (e) {
      onError(errorMessage(e));
    } finally {
      setStarting(false);
    }
  };

  const running = status?.running ?? false;
  const firstRun = status !== null && !status.ready;
  const items = status?.items ?? [];
  const doneCount = items.filter((i) => i.installed || i.custom).length;

  const meta =
    status === null ? (
      "Checking…"
    ) : running ? (
      <span className="flex items-center gap-1.5">
        <span className="dot dot-amber breathing" aria-hidden />
        {firstRun ? "Installing, one time only" : "Looking for updates"}
      </span>
    ) : (
      <Meta
        items={[
          status.ready ? (
            <span className="flex items-center gap-1.5">
              <span className="dot dot-green" aria-hidden />
              Ready
            </span>
          ) : (
            <span style={{ color: "var(--red)" }}>Something is missing</span>
          ),
          !isAndroid && (status.last_check ? `Checked ${sinceLabel(status.last_check)}` : "Not checked yet"),
        ]}
      />
    );

  return (
    <Page
      width={760}
      title="Tools"
      meta={meta}
      actions={
        // On Android the tools come inside the app: nothing to install or update.
        !isAndroid && (
          <Button
            variant={firstRun ? "primary" : "secondary"}
            onClick={() => act(api.depsCheckNow)}
            loading={starting || running}
            title="Install anything missing and update anything outdated, now"
          >
            {running ? (firstRun ? "Installing" : "Checking") : firstRun ? "Install now" : "Check for updates"}
          </Button>
        )
      }
    >
      <div className="grid gap-3">
        {firstRun && (
          <Card>
            <div className="flex items-center gap-4">
              <div className="min-w-0 flex-1">
                <div className="t-title">Getting Spout ready</div>
                <p className="t-body mt-0.5" style={{ color: "var(--fg-secondary)" }}>
                  {isAndroid
                    ? "Spout unpacks the tools that come inside it (about 270 MB). This happens once after each install or update. Links you add meanwhile wait."
                    : `Spout downloads its own copy of the tools it needs into one folder (about 450 MB on disk). This happens once; nothing else on this ${isMac ? "Mac" : "PC"} changes. Links you add meanwhile wait.`}
                </p>
              </div>
              <div className="shrink-0 text-right">
                <div className="t-title tnum">
                  {doneCount} of {items.length}
                </div>
                <div className="t-caption">ready</div>
              </div>
            </div>
            <div className="mt-3">
              <Progress value={items.length ? (doneCount / items.length) * 100 : 0} />
            </div>
          </Card>
        )}

        {status?.last_error && !running && (
          <Card>
            <div className="flex items-start gap-2.5" role="alert">
              <AlertCircle size={15} className="shrink-0 mt-0.5" style={{ color: "var(--red)" }} aria-hidden />
              <div className="min-w-0 flex-1">
                <div className="t-label">The last check did not finish</div>
                <p className="t-caption mt-0.5 whitespace-pre-wrap selectable">{status.last_error}</p>
                <p className="t-caption mt-1">
                  The working copies stay in use. Spout tries again later, or now with the button above.
                </p>
              </div>
            </div>
          </Card>
        )}

        <Card pad={false}>
          {items.map((item, i) => (
            <div key={item.id} className={i > 0 ? "border-t border-[color:var(--hairline)]" : undefined}>
              <ItemRow item={item} progress={progressFor(item, progress)} running={running} />
            </div>
          ))}
        </Card>

        {status?.ready && !isAndroid && (
          <Card>
            <div className="grid gap-3.5">
              <div className="flex items-center gap-3">
                <div className="min-w-0 flex-1">
                  <div className="t-body" style={{ fontWeight: 500 }}>
                    Updates
                  </div>
                  <div className="t-caption">
                    With automatic updates on, Spout looks for a newer yt-dlp, ffmpeg and Deno once a day while nothing
                    downloads, and uses one only after it passes a check. spotDL is Spout's own build and changes only
                    with a new Spout.
                  </div>
                </div>
                <Button size="sm" variant="plain" onClick={onOpenSettings}>
                  Settings
                </Button>
              </div>
              {status.rollback_to && !running && (
                <>
                  <Divider />
                  <div className="flex items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="t-body" style={{ fontWeight: 500 }}>
                        Go back to the previous copy
                      </div>
                      <div className="t-caption">
                        If downloads broke after the last update, Spout can use the copy it replaced (spotDL{" "}
                        {status.rollback_to}).
                      </div>
                    </div>
                    <Button size="sm" onClick={() => act(api.depsRollback)} disabled={starting}>
                      Roll back
                    </Button>
                  </div>
                </>
              )}
              <Divider />
              <div className="min-w-0">
                <div className="t-body" style={{ fontWeight: 500 }}>
                  Folder
                </div>
                <div className="t-caption mono truncate selectable" title={status.folder}>
                  {status.folder}
                </div>
              </div>
            </div>
          </Card>
        )}

        {status?.ready && !running && (
          <div className="flex justify-end">
            <Button variant="link" onClick={onReady}>
              Start adding links
            </Button>
          </div>
        )}
      </div>
    </Page>
  );
}

/** uv and yt-dlp have no progress of their own: they move with spotDL. */
function progressFor(item: DepsItem, all: Record<string, DepsProgress>): DepsProgress | undefined {
  const key = item.id === "ytdlp" ? "spotdl" : item.id;
  const p = all[key];
  return p && p.stage ? p : undefined;
}

function ItemRow({ item, progress, running }: { item: DepsItem; progress?: DepsProgress; running: boolean }) {
  const pct = progress?.total ? Math.min(100, (progress.done / progress.total) * 100) : null;
  const working = !!progress && progress.stage !== "Installed";
  const state = item.custom
    ? { icon: <CheckCircle2 size={15} style={{ color: "var(--fg-tertiary)" }} />, text: "Your own copy" }
    : working
      ? {
          icon: <Loader2 size={15} className="animate-spin" style={{ color: "var(--amber)" }} />,
          text: progress?.stage ?? "",
        }
      : item.installed
        ? { icon: <CheckCircle2 size={15} style={{ color: "var(--green)" }} />, text: "Installed" }
        : running
          ? { icon: <Circle size={15} style={{ color: "var(--fg-tertiary)" }} />, text: "Waiting" }
          : { icon: <AlertCircle size={15} style={{ color: "var(--red)" }} />, text: "Missing" };

  return (
    <div className="px-4 py-3">
      <div className="flex items-center gap-3">
        <span className="shrink-0" aria-hidden>
          {state.icon}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2 min-w-0">
            <span className="t-body" style={{ fontWeight: 600 }}>
              {item.name}
            </span>
            {item.version && (
              <span className="t-body tnum" style={{ color: "var(--fg-secondary)" }}>
                {item.version}
              </span>
            )}
          </div>
          <div className="t-caption truncate">
            {item.custom ? (
              <span className="mono" title={item.path}>
                {item.path || "Set in Settings"}
              </span>
            ) : (
              PURPOSE[item.id]
            )}
          </div>
        </div>
        <span className="t-caption shrink-0 tnum" style={working ? { color: "var(--amber)" } : undefined}>
          {state.text}
          {working && progress?.total ? ` · ${formatBytes(progress.done)} of ${formatBytes(progress.total)}` : ""}
        </span>
      </div>
      {working && pct !== null && (
        <div className="mt-2 pl-[27px]">
          <Progress value={pct} tone="amber" />
        </div>
      )}
    </div>
  );
}
