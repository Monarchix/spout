import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { motion, AnimatePresence, LayoutGroup } from "motion/react";
import {
  AlertTriangle,
  CheckCircle2,
  Clipboard,
  Clock,
  Download,
  House,
  Library as LibraryIcon,
  Plus,
  Settings as SettingsIcon,
  Wrench,
  X,
  XCircle,
} from "lucide-react";

import {
  api,
  errorMessage,
  onClipboardAdded,
  onDepsChanged,
  onJobFinished,
  onQueueChanged,
  subscribe,
  type DepsStatus,
  type Job,
  type Settings,
} from "./api";
import { Add } from "./screens/Add";
import { Downloads } from "./screens/Downloads";
import { History } from "./screens/History";
import { SettingsScreen } from "./screens/Settings";
import { Setup } from "./screens/Setup";
import { Home } from "./screens/Home";
import { Music, type MusicPage } from "./screens/Music";
import { MiniPlayer, NowPlaying, type Notify } from "./components/music";
import { reloadLibrary } from "./lib/music";
import { DesktopLibrary, type LibraryTab } from "./desktop/Library";
import { PlayerBar } from "./desktop/PlayerBar";
import { SongPanel } from "./desktop/SongPanel";
import { useSpaceToPlay } from "./desktop/keys";
import { Button, ErrorBanner } from "./components/ui";
import { Logo } from "./components/extra";
import { plural, sinceLabel } from "./lib/format";
import { isAndroid, isMac, MOD, modKey, TRASH } from "./lib/platform";
import { settle, exit as exitT } from "./lib/motion";

type Screen = "home" | "add" | "downloads" | "library" | "history" | "setup" | "settings";

/** Named for their contents, not vague umbrellas — specificity is predictability.
 *  "setup" keeps its id (the --screen=setup launch argument), but the screen is
 *  where the tools live for the life of the app, so it is called Tools. */
const NAV: { id: Screen; label: string; icon: typeof Plus }[] = [
  { id: "home", label: "Home", icon: House },
  { id: "add", label: "Add", icon: Plus },
  { id: "downloads", label: "Downloads", icon: Download },
  { id: "library", label: "Library", icon: LibraryIcon },
  { id: "history", label: "History", icon: Clock },
  { id: "setup", label: "Tools", icon: Wrench },
  { id: "settings", label: "Settings", icon: SettingsIcon },
];

const DESKTOP_NAV = NAV;
/** On Windows the library's four lists sit under Library in the sidebar. */
const LIBRARY_TABS: { id: LibraryTab; label: string }[] = [
  { id: "songs", label: "Songs" },
  { id: "albums", label: "Albums" },
  { id: "artists", label: "Artists" },
  { id: "playlists", label: "Playlists" },
];
/** The phone's bar: History opens from Home, Tools only while the tools unpack. */
const PHONE_NAV = (["home", "library", "add", "downloads", "settings"] as Screen[]).map(
  (id) => NAV.find((n) => n.id === id) ?? NAV[0],
);

const SONG_PANEL_KEY = "spout.songPanel";

type Toast = {
  id: number;
  tone: "green" | "red" | "amber" | "tint";
  title: string;
  body: string;
  action?: { label: string; screen: Screen };
};

/** The icon carries the outcome in shape as well as colour. */
const TOAST_ICON = { green: CheckCircle2, red: XCircle, amber: AlertTriangle, tint: Clipboard } as const;

export default function App() {
  // Null until the launch arguments are known, so a window asked to open on
  // another screen never mounts Add first.
  const [screenState, setScreen] = useState<Screen | null>(null);
  const screen: Screen = screenState ?? (isAndroid ? "home" : "add");
  const [musicPage, setMusicPage] = useState<MusicPage | null>(null);
  const [playerOpen, setPlayerOpen] = useState(false);
  const [libraryTab, setLibraryTab] = useState<LibraryTab>("songs");
  const [songPanel, setSongPanelState] = useState(() => localStorage.getItem(SONG_PANEL_KEY) !== "0");
  const setSongPanel = useCallback((v: boolean) => {
    localStorage.setItem(SONG_PANEL_KEY, v ? "1" : "0");
    setSongPanelState(v);
  }, []);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [deps, setDeps] = useState<DepsStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastId = useRef(0);

  const toast = useCallback((t: Omit<Toast, "id">) => {
    const id = ++toastId.current;
    setToasts((prev) => [...prev.slice(-3), { ...t, id }]);
    // Long enough to read; a notice with a button stays long enough to use it.
    setTimeout(() => setToasts((prev) => prev.filter((x) => x.id !== id)), t.action ? 12000 : 7000);
  }, []);

  useEffect(() => {
    api
      .getSettings()
      .then(setSettings)
      .catch((e) => setError(errorMessage(e)));
    api
      .getQueue()
      .then(setJobs)
      .catch(() => {});
    // First run (or a tool gone missing): open on Tools, where the install
    // shows its progress.
    Promise.all([api.initialScreen().catch(() => null), api.depsStatus().catch(() => null)]).then(([s, d]) => {
      if (s && NAV.some((n) => n.id === s)) setScreen(s as Screen);
      else setScreen(d && !d.ready ? "setup" : isAndroid ? "home" : "add");
    });
  }, []);

  // Versions and update state for the sidebar footer.
  useEffect(() => {
    const load = () =>
      api
        .depsStatus()
        .then(setDeps)
        .catch(() => {});
    load();
    return subscribe(onDepsChanged(load));
  }, []);

  // Ctrl+1 … Ctrl+6 (Cmd on a Mac) jump between screens.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!modKey(e) || e.altKey || e.shiftKey || (isMac ? e.ctrlKey : e.metaKey)) return;
      const n = Number(e.key);
      if (n >= 1 && n <= DESKTOP_NAV.length) {
        e.preventDefault();
        setScreen(DESKTOP_NAV[n - 1].id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // A damaged settings/history file found at start-up: say so once.
  useEffect(() => {
    api
      .takeNotices()
      .then((notices) => notices.forEach((body) => toast({ tone: "amber", title: "A data file was damaged", body })))
      .catch(() => {});
  }, [toast]);

  // The queue changes many times a second while sixteen songs download; one
  // fetch per burst keeps the list current without re-rendering per line.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const un = onQueueChanged(() => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        api
          .getQueue()
          .then(setJobs)
          .catch(() => {});
      }, 120);
    });
    return () => {
      if (timer) clearTimeout(timer);
      subscribe(un)();
    };
  }, []);

  useEffect(
    () =>
      subscribe(
        onJobFinished((f) => {
          const c = f.counts;
          const failed = c.failed > 0 || f.status === "failed";
          toast({
            tone: f.status === "cancelled" ? "amber" : failed ? "red" : "green",
            title: f.status === "cancelled" ? `Cancelled: ${f.title}` : `Finished: ${f.title}`,
            body:
              `${c.downloaded} downloaded · ${c.skipped} skipped · ${c.failed} failed` +
              (f.removed > 0 ? ` · ${plural(f.removed, "unfinished file")} moved to the ${TRASH}` : ""),
            action: { label: failed ? "See why" : "Show", screen: "downloads" },
          });
        }),
      ),
    [toast],
  );

  useEffect(
    () =>
      subscribe(
        onClipboardAdded(({ added }) =>
          toast({
            tone: "tint",
            title: "Added from the clipboard",
            body: added.length === 1 ? added[0] : plural(added.length, "link"),
            action: { label: "Show", screen: "downloads" },
          }),
        ),
      ),
    [toast],
  );

  const saveSettings = useCallback(async (next: Settings) => {
    const saved = await api.saveSettings(next);
    setSettings(saved);
    return saved;
  }, []);

  const notify: Notify = useCallback((title, body = "", tone = "tint") => toast({ tone, title, body }), [toast]);
  // Deleted or edited elsewhere (Files, another player): look again on the way in.
  useEffect(() => {
    if (isAndroid && (screen === "home" || screen === "library")) void reloadLibrary();
  }, [screen]);

  useSpaceToPlay();

  const dismiss = (id: number) => setToasts((prev) => prev.filter((x) => x.id !== id));
  const active = jobs.filter((j) => j.status === "waiting" || j.status === "processing").length;
  const current = jobs.find((j) => j.status === "processing");

  return (
    <div className="app-shell h-full flex" style={{ background: "var(--bg)" }}>
      <nav
        className="app-nav shrink-0 flex flex-col chrome"
        style={{ width: "var(--sidebar-w)", borderRight: "1px solid var(--hairline)" }}
        aria-label="Main"
      >
        <div
          className="app-nav-brand flex items-center gap-2 px-4 shrink-0"
          style={{ height: "var(--chrome-h)" }}
          data-tauri-drag-region
        >
          <Logo size={22} />
          <span className="t-title">Spout</span>
        </div>

        <LayoutGroup id="nav">
          <div className="app-nav-list px-2 pt-1 flex flex-col gap-0.5">
            {/* On Android, Tools only shows itself while the built-in tools unpack on first start. */}
            {(isAndroid ? PHONE_NAV : DESKTOP_NAV).map(({ id, label, icon: Icon }, i) => {
              // On Windows the open list under Library carries the highlight, not Library itself.
              const isActive = screen === id && (isAndroid || id !== "library");
              return (
                <Fragment key={id}>
                <button
                  onClick={() => {
                    setScreen(id);
                    if (id === "library") setMusicPage(null);
                  }}
                  aria-current={isActive ? "page" : undefined}
                  title={`${label} (${MOD}${i + 1})`}
                  className={`nav-item relative flex items-center gap-2.5 h-8 px-2.5 rounded-[var(--r-md)] t-label${id === "setup" ? " nav-tools" : ""}${isAndroid && id === "add" ? " nav-add" : ""}`}
                  style={{ color: isActive ? "var(--tint-text)" : "var(--fg)" }}
                >
                  {/* The selection is one element that moves between rows, so
                      switching tabs reads as travel rather than a swap. */}
                  {isActive && (
                    <motion.div
                      layoutId="nav-active"
                      className="absolute inset-0 rounded-[var(--r-md)]"
                      style={{ background: "var(--tint-quiet)" }}
                      transition={settle}
                    />
                  )}
                  <Icon
                    size={15}
                    className="relative shrink-0"
                    style={{ color: isActive ? "var(--tint-text)" : "var(--fg-secondary)" }}
                    aria-hidden
                  />
                  <span className="relative flex-1 text-left">{label}</span>
                  {id === "downloads" && active > 0 && (
                    <span
                      className="relative tnum t-caption px-1.5 rounded-full"
                      style={{
                        color: "var(--amber)",
                        background: "color-mix(in srgb, var(--amber) 14%, transparent)",
                      }}
                      aria-label={`${active} in the queue`}
                    >
                      {active}
                    </span>
                  )}
                  {id === "setup" && deps && !deps.ready && !deps.running && (
                    <span className="relative dot dot-red" aria-label="A tool is missing" />
                  )}
                </button>
                {!isAndroid && id === "library" && (
                  <div className="flex flex-col gap-0.5 pl-[25px]" role="group" aria-label="Library">
                    {LIBRARY_TABS.map((t) => {
                      const on = screen === "library" && libraryTab === t.id;
                      return (
                        <button
                          key={t.id}
                          onClick={() => {
                            setLibraryTab(t.id);
                            setMusicPage(null);
                            setScreen("library");
                          }}
                          aria-current={on ? "page" : undefined}
                          className="nav-item relative flex items-center h-7 px-2.5 rounded-[var(--r-md)] t-label"
                          style={{ color: on ? "var(--tint-text)" : "var(--fg-secondary)" }}
                        >
                          {on && (
                            <motion.div
                              layoutId="nav-active"
                              className="absolute inset-0 rounded-[var(--r-md)]"
                              style={{ background: "var(--tint-quiet)" }}
                              transition={settle}
                            />
                          )}
                          <span className="relative">{t.label}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
                </Fragment>
              );
            })}
          </div>
        </LayoutGroup>

        <StatusFooter
          current={current}
          waiting={jobs.filter((j) => j.status === "waiting").length}
          settings={settings}
          deps={deps}
          onOpen={setScreen}
        />
      </nav>

      <main className="app-main flex-1 min-w-0 flex flex-col overflow-hidden relative">
        <AnimatePresence>
          {error && (
            <div className="px-6 pt-3 shrink-0">
              <div className="mx-auto max-w-[1080px]">
                <ErrorBanner message={error} onDismiss={() => setError(null)} />
              </div>
            </div>
          )}
        </AnimatePresence>

        <div className="flex-1 min-h-0 flex">
          {/* Screens are peers: the new one is simply there, with a short fade
              from mostly visible. No exit to wait for, so no blank frame. */}
          <div key={screen} className="screen-in flex-1 min-w-0 min-h-0 flex flex-col">
            {screenState === "add" && settings && (
              <Add
                settings={settings}
                queued={active}
                onSaveSettings={saveSettings}
                onError={setError}
                onQueued={() => setScreen("downloads")}
                onOpenSettings={() => setScreen("settings")}
                onOpenDownloads={() => setScreen("downloads")}
              />
            )}
            {screenState === "downloads" && <Downloads jobs={jobs} onError={setError} onAdd={() => setScreen("add")} />}
            {screenState === "home" && (
              <Home
                onAdd={() => setScreen("add")}
                onHistory={() => setScreen("history")}
                onOpen={(p) => {
                  setMusicPage(p);
                  setScreen("library");
                }}
              />
            )}
            {screenState === "library" &&
              (isAndroid ? (
                <Music notify={notify} onAdd={() => setScreen("add")} page={musicPage} onPage={setMusicPage} />
              ) : (
                <DesktopLibrary
                  tab={libraryTab}
                  page={musicPage}
                  onPage={setMusicPage}
                  notify={notify}
                  onAdd={() => setScreen("add")}
                />
              ))}
            {screenState === "history" && (
              <History onError={setError} onQueued={() => setScreen("downloads")} onAdd={() => setScreen("add")} />
            )}
            {screenState === "setup" && (
              <Setup onError={setError} onReady={() => setScreen("add")} onOpenSettings={() => setScreen("settings")} />
            )}
            {screenState === "settings" && settings && (
              <SettingsScreen
                settings={settings}
                deps={deps}
                onSave={saveSettings}
                onError={setError}
                onOpenSetup={() => setScreen("setup")}
              />
            )}
          </div>
          {!isAndroid && (
            <SongPanel
              on={songPanel}
              notify={notify}
              onAlbum={(key) => {
                setMusicPage({ kind: "album", key });
                setScreen("library");
              }}
              onArtist={(name) => {
                setMusicPage({ kind: "artist", name });
                setScreen("library");
              }}
            />
          )}
        </div>

        {isAndroid && <MiniPlayer onOpen={() => setPlayerOpen(true)} />}
        {!isAndroid && <PlayerBar panel={{ on: songPanel, set: setSongPanel }} />}

        <div
          className="app-toasts absolute z-[60] right-4 bottom-4 flex flex-col gap-2 items-end pointer-events-none"
          aria-live="polite"
        >
          <AnimatePresence>
            {toasts.map((t) => {
              const Icon = TOAST_ICON[t.tone];
              return (
                <motion.div
                  key={t.id}
                  layout
                  initial={{ opacity: 0, y: 12, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 12, transition: exitT }}
                  transition={settle}
                  role="status"
                  className="pointer-events-auto flex items-center gap-3 rounded-[var(--r-lg)] pl-3.5 pr-2 py-2.5 w-[380px] max-w-[calc(100vw-2rem)]"
                  style={{ background: "var(--raised)", boxShadow: "var(--shadow-lg)" }}
                >
                  <Icon
                    size={17}
                    className="shrink-0"
                    style={{ color: t.tone === "tint" ? "var(--tint)" : `var(--${t.tone})` }}
                    aria-hidden
                  />
                  <div className="min-w-0 flex-1">
                    <div className="t-label truncate bidi">{t.title}</div>
                    <div className="t-caption tnum truncate">{t.body}</div>
                  </div>
                  {t.action && (
                    <Button
                      size="sm"
                      variant="link"
                      onClick={() => {
                        if (t.action) setScreen(t.action.screen);
                        dismiss(t.id);
                      }}
                    >
                      {t.action.label}
                    </Button>
                  )}
                  <Button variant="plain" size="sm" label="Dismiss" onClick={() => dismiss(t.id)}>
                    <X size={13} aria-hidden />
                  </Button>
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      </main>
      {isAndroid && <NowPlaying open={playerOpen} onClose={() => setPlayerOpen(false)} notify={notify} />}
    </div>
  );
}

/**
 * Bottom of the sidebar: what Spout is doing, and which spotDL it runs and
 * when the tools were last checked. Each line is one click from its details.
 */
function StatusFooter({
  current,
  waiting,
  settings,
  deps,
  onOpen,
}: {
  current: Job | undefined;
  waiting: number;
  settings: Settings | null;
  deps: DepsStatus | null;
  onOpen: (s: Screen) => void;
}) {
  let activity: { dot: string; title: string; body: string };
  if (current) {
    const settled = current.songs.filter((s) => s.status !== "processing").length;
    const n = Math.max(current.done, settled);
    activity = {
      dot: "dot-amber breathing",
      title: "Downloading",
      body: current.total ? `${Math.min(n, current.total)} of ${plural(current.total, "song")}` : "Reading Spotify…",
    };
  } else if (waiting > 0) {
    activity = { dot: "dot-amber", title: "Waiting", body: `${plural(waiting, "link")} queued` };
  } else {
    activity = {
      dot: "dot-green",
      title: "Ready",
      body: settings?.clipboard_watch && !isAndroid ? "Watching the clipboard" : "Paste links on Add",
    };
  }

  const spotdl = deps?.items.find((i) => i.id === "spotdl");
  let tools: { title: string; body: string; dot: string };
  if (!deps) tools = { title: "Tools", body: "Checking…", dot: "" };
  else if (deps.running) tools = { title: "Updating tools", body: "See progress", dot: "dot-amber breathing" };
  else if (!deps.ready) tools = { title: "Tools missing", body: "Open Tools to install", dot: "dot-red" };
  else
    tools = {
      title: spotdl?.custom ? "spotDL (your own copy)" : spotdl?.version ? `spotDL ${spotdl.version}` : "spotDL",
      body: deps.last_error
        ? "Last check failed"
        : deps.last_check
          ? `Checked ${sinceLabel(deps.last_check)}`
          : "Not checked yet",
      dot: deps.last_error ? "dot-amber" : "dot-green",
    };

  return (
    <div className="app-status mt-auto p-2 grid gap-0.5">
      <button
        onClick={() => onOpen(current || waiting > 0 ? "downloads" : "add")}
        className="nav-item flex items-center gap-2.5 w-full px-2.5 py-1.5 rounded-[var(--r-md)] text-left"
        title={current || waiting > 0 ? "Open Downloads" : "Open Add"}
      >
        <span className={`dot ${activity.dot}`} aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="t-label block truncate">{activity.title}</span>
          <span className="t-caption block truncate tnum">{activity.body}</span>
        </span>
      </button>
      <button
        onClick={() => onOpen("setup")}
        className={`nav-item items-center gap-2.5 w-full px-2.5 py-1.5 rounded-[var(--r-md)] text-left ${isAndroid ? "hidden" : "flex"}`}
        title="Versions, updates and the tools folder"
      >
        <span className={`dot ${tools.dot}`} aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="t-label block truncate tnum">{tools.title}</span>
          <span className="t-caption block truncate">{tools.body}</span>
        </span>
      </button>
    </div>
  );
}
