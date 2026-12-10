import { useEffect, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";

import {
  api,
  errorMessage,
  onUpdateDone,
  onUpdateLine,
  subscribe,
  type DepsStatus,
  type ProxyTest,
  type Settings,
  type ToolStatus,
} from "../api";
import { applyTheme, storedTheme, type Theme } from "../lib/theme";
import { Button, Field, Input, Meta, Page, Pill } from "../components/ui";
import { Choice, Divider, Section, Select, Slider, Toggle } from "../components/extra";
import { exe, isAndroid, isMac, OS_NAME as OS } from "../lib/platform";

const SECTIONS = [
  { id: "s-output", label: "Output" },
  { id: "s-speed", label: "Speed" },
  { id: "s-network", label: "Network" },
  { id: "s-tools", label: "Tools" },
  { id: "s-alerts", label: "Notifications" },
  { id: "s-look", label: "Appearance" },
  { id: "s-about", label: "About" },
].filter((s) => !(isAndroid && s.id === "s-tools"));

const REPO = "https://github.com/Monarchix/spout";
const SPOTDL_REPO = "https://github.com/spotDL/spotify-downloader";

const FORMATS = ["mp3", "m4a", "flac", "opus", "ogg", "wav"];
const BITRATES = ["auto", "128k", "160k", "192k", "224k", "256k", "320k"];

/** Unsaved edits survive a trip to another screen (the screen unmounts). */
let draft: Settings | null = null;

export function SettingsScreen({
  settings: saved,
  deps,
  onSave,
  onError,
  onOpenSetup,
}: {
  settings: Settings;
  deps: DepsStatus | null;
  onSave: (s: Settings) => Promise<Settings>;
  onError: (m: string) => void;
  onOpenSetup: () => void;
}) {
  const [settings, setSettings] = useState<Settings>(() => draft ?? saved);
  const [justSaved, setJustSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [tools, setTools] = useState<ToolStatus | null>(null);
  const [dataFolder, setDataFolder] = useState("");

  const dirty = JSON.stringify(settings) !== JSON.stringify(saved);

  useEffect(() => {
    draft = JSON.stringify(settings) === JSON.stringify(saved) ? null : settings;
  }, [settings, saved]);

  // The clipboard toggle lives on the Add screen too; pick up changes made
  // there without throwing away edits that are not saved yet.
  const firstSync = useRef(true);
  useEffect(() => {
    if (firstSync.current) {
      firstSync.current = false;
      return;
    }
    setSettings((s) => (draft ? { ...s, clipboard_watch: saved.clipboard_watch } : saved));
  }, [saved]);

  useEffect(() => {
    api
      .dataFolder()
      .then(setDataFolder)
      .catch(() => {});
  }, []);

  // Re-check the tools whenever a path stops changing for a moment.
  useEffect(() => {
    const timer = setTimeout(() => {
      api
        .checkTools(settings)
        .then(setTools)
        .catch(() => setTools(null));
    }, 350);
    return () => clearTimeout(timer);
  }, [settings.spotdl_path, settings.ffmpeg_path, settings.output_dir]);

  const update = (patch: Partial<Settings>) => {
    setSettings((s) => ({ ...s, ...patch }));
    setJustSaved(false);
  };

  const save = async () => {
    setSaving(true);
    try {
      await onSave(settings);
      setJustSaved(true);
    } catch (e) {
      onError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const pickFolder = async () => {
    const picked = await open({
      directory: true,
      title: "Where should the songs go?",
      defaultPath: settings.output_dir || undefined,
    });
    if (typeof picked === "string") update({ output_dir: picked });
  };

  const pickExe = async (key: "spotdl_path" | "ffmpeg_path", title: string) => {
    const picked = await open({
      title,
      // Mac programs have no extension to filter on.
      filters: isMac ? [] : [{ name: "Programs", extensions: ["exe"] }],
      defaultPath: settings[key] || undefined,
    });
    if (typeof picked === "string") update({ [key]: picked } as Partial<Settings>);
  };

  const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  const spotdlVersion = deps?.items.find((i) => i.id === "spotdl")?.version;

  return (
    <Page
      width={760}
      title="Settings"
      meta={
        dirty ? (
          <span className="flex items-center gap-1.5" style={{ color: "var(--amber)" }}>
            <span className="dot dot-amber" aria-hidden />
            Unsaved changes
          </span>
        ) : justSaved ? (
          <span style={{ color: "var(--green)" }}>Saved</span>
        ) : (
          <nav aria-label="Settings sections" className="flex items-center gap-0.5 -ml-1.5 flex-wrap">
            {SECTIONS.map((sec) => (
              <button
                key={sec.id}
                onClick={() => jump(sec.id)}
                className="pressable btn-plain t-caption h-6 px-1.5 rounded-[var(--r-sm)]"
              >
                {sec.label}
              </button>
            ))}
          </nav>
        )
      }
      actions={
        <>
          {dirty && (
            <Button
              variant="plain"
              onClick={() => setSettings(saved)}
              title="Throw away the changes you have not saved"
            >
              Discard
            </Button>
          )}
          {/* A phone has no room for a Save that cannot be pressed yet. */}
          <span className={dirty || saving ? "contents" : "contents max-sm:hidden"}>
            <Button variant="primary" onClick={save} loading={saving} disabled={!dirty}>
              Save
            </Button>
          </span>
        </>
      }
    >
      <div className="grid gap-6">
        <Section id="s-output" title="Output" body="Where songs are saved, and in what shape.">
          <div className={`grid ${isAndroid ? "" : "grid-cols-[1fr_auto]"} gap-2.5 items-end`}>
            <Field
              label="Save to"
              hint={
                tools && !tools.output_dir_exists
                  ? "This folder does not exist yet. It is created on the first download."
                  : "With the default file name pattern, each artist gets a folder here."
              }
            >
              <Input value={settings.output_dir} onChange={(v) => update({ output_dir: v })} mono />
            </Field>
            {!isAndroid && (
              <div className="pb-[22px]">
                <Button onClick={pickFolder}>Browse</Button>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <Field label="Format">
              <Select
                label="Format"
                value={settings.format}
                onChange={(v) => update({ format: v })}
                options={FORMATS.map((f) => ({
                  value: f,
                  label: f.toUpperCase(),
                }))}
              />
            </Field>
            <Field label="Bitrate" hint="Auto keeps whatever YouTube provides.">
              <Select
                label="Bitrate"
                value={settings.bitrate}
                onChange={(v) => update({ bitrate: v })}
                options={BITRATES.map((b) => ({
                  value: b,
                  label: b === "auto" ? "Auto" : b.replace("k", " kbps"),
                }))}
              />
            </Field>
          </div>

          <Field
            label="File name pattern"
            hint="Pieces you can use: {artist} {artists} {title} {album} {year} {track-number} {list-name} {output-ext}. A slash makes a folder."
          >
            <Input value={settings.output_template} onChange={(v) => update({ output_template: v })} mono />
          </Field>

          <div>
            <div className="t-label mb-1.5">When a song is already on disk</div>
            <div className="flex flex-col sm:flex-row gap-2">
              <Choice
                active={settings.overwrite === "skip"}
                onClick={() => update({ overwrite: "skip" })}
                title="Skip it"
                body="Leave the file alone"
              />
              <Choice
                active={settings.overwrite === "metadata"}
                onClick={() => update({ overwrite: "metadata" })}
                title="Refresh tags"
                body="Keep audio, rewrite title and cover"
              />
              <Choice
                active={settings.overwrite === "force"}
                onClick={() => update({ overwrite: "force" })}
                title="Replace it"
                body="Download again"
              />
            </div>
          </div>

          <Divider />
          <Toggle
            label="Write a playlist file (.m3u8)"
            hint="For albums and playlists: a file your player can open to get the songs in order."
            checked={settings.m3u}
            onChange={(v) => update({ m3u: v })}
          />
          <Toggle
            label="Cut non-music parts (SponsorBlock)"
            hint="Removes intros, outros and talking that the community has marked on the YouTube source."
            checked={settings.sponsor_block}
            onChange={(v) => update({ sponsor_block: v })}
          />
          <Toggle
            label="Add lyrics"
            hint="Looks each song up on Genius, AZLyrics and Musixmatch. Adds a few seconds per song, and those sites often refuse automated requests."
            checked={settings.lyrics}
            onChange={(v) => update({ lyrics: v })}
          />
        </Section>

        <Section
          id="s-speed"
          title="Speed"
          body="How many songs of one album or playlist download at the same time. Links themselves run one after another."
        >
          <Slider
            label="Songs at once"
            value={settings.threads}
            min={1}
            max={32}
            onChange={(v) => update({ threads: v })}
          />
        </Section>

        <NetworkCard settings={settings} update={update} />

        {!isAndroid && (
          <Section
            id="s-tools"
            title="Tools"
            body="Spout keeps its own spotDL, yt-dlp and ffmpeg. Leave a path empty to use those; fill one in only to use a copy of your own."
          >
            <Toggle
              label="Keep the tools up to date"
              hint="Once a day, while nothing is downloading, Spout installs newer versions of yt-dlp and ffmpeg and uses them only after they pass a check. spotDL is Spout's own build and is never swapped for another."
              checked={settings.auto_update}
              onChange={(v) => update({ auto_update: v })}
            />
            <Divider />
            <ToolPath
              label={exe("spotdl")}
              value={settings.spotdl_path}
              onChange={(v) => update({ spotdl_path: v })}
              onBrowse={() => pickExe("spotdl_path", `Find ${exe("spotdl")}`)}
              found={tools?.spotdl_exists}
              detail={tools?.spotdl_version ? `Version ${tools.spotdl_version}` : undefined}
            />
            <ToolPath
              label={exe("ffmpeg")}
              value={settings.ffmpeg_path}
              onChange={(v) => update({ ffmpeg_path: v })}
              onBrowse={() => pickExe("ffmpeg_path", `Find ${exe("ffmpeg")}`)}
              found={tools?.ffmpeg_exists}
              detail={
                tools
                  ? tools.ffprobe_found
                    ? "ffprobe found, so the Library can show song lengths"
                    : "ffprobe was not found, so the Library cannot show song lengths"
                  : undefined
              }
            />
            {settings.spotdl_path.trim() !== "" && <UpdatePanel onError={onError} dirty={dirty} />}
            <Divider />
            <div className="flex items-center gap-3">
              <span className="t-caption flex-1">
                Versions, the last check and the tools folder are on the Tools screen.
              </span>
              <Button size="sm" variant="plain" onClick={onOpenSetup}>
                Open Tools
              </Button>
            </div>
          </Section>
        )}

        <Section id="s-alerts" title="Notifications">
          <Toggle
            label={
              isAndroid
                ? "Show a notification when a link finishes"
                : `Show a ${OS} notification when a link finishes`
            }
            hint="With how many songs were downloaded, skipped and failed. A notice inside the window appears either way."
            checked={settings.notifications}
            onChange={(v) => update({ notifications: v })}
          />
          {!isAndroid && (
            <Toggle
              label="Watch the clipboard"
              hint="Spotify links you copy in any app are added to the queue by themselves."
              checked={settings.clipboard_watch}
              onChange={(v) => update({ clipboard_watch: v })}
            />
          )}
        </Section>

        <AppearanceCard />

        <Section id="s-about" title="About">
          <div className="flex flex-wrap items-center gap-3">
            <div className="min-w-[200px] flex-1">
              <div className="t-body" style={{ fontWeight: 500 }}>
                <Meta items={[`Spout ${__APP_VERSION__}`, spotdlVersion && `spotDL ${spotdlVersion}`]} />
              </div>
              <div className="t-caption">A front-end for spotDL. Free and open source under the MIT licence.</div>
            </div>
            <Button size="sm" variant="plain" onClick={() => api.openLink(REPO).catch((e) => onError(errorMessage(e)))}>
              Source code
            </Button>
            <Button
              size="sm"
              variant="plain"
              onClick={() => api.openLink(SPOTDL_REPO).catch((e) => onError(errorMessage(e)))}
            >
              spotDL
            </Button>
          </div>
          <Divider />
          <div className="flex flex-wrap items-center gap-3">
            <div className="min-w-[200px] flex-1">
              <div className="t-body" style={{ fontWeight: 500 }}>
                Spout's own files
              </div>
              <div className="t-caption mono truncate selectable" title={dataFolder}>
                {dataFolder}
              </div>
              <div className="t-caption">settings.json, history.json and the song-length cache.</div>
            </div>
            <Button
              size="sm"
              variant="plain"
              onClick={() =>
                api
                  .defaultSettings()
                  .then((d) => update(d))
                  .catch((e) => onError(errorMessage(e)))
              }
              title="Put every setting back to how it started. Nothing is saved until you press Save."
            >
              Reset to defaults
            </Button>
          </div>
        </Section>
      </div>
    </Page>
  );
}

function NetworkCard({ settings, update }: { settings: Settings; update: (p: Partial<Settings>) => void }) {
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<ProxyTest | null>(null);

  // A result belongs to the address it was measured for.
  useEffect(() => setResult(null), [settings.proxy_url]);

  const test = async () => {
    setTesting(true);
    setResult(null);
    try {
      setResult(await api.testProxy(settings.proxy_url));
    } catch (e) {
      setResult({ ok: false, detail: errorMessage(e), millis: 0 });
    } finally {
      setTesting(false);
    }
  };

  return (
    <Section
      id="s-network"
      title="Network"
      body="Only needed where YouTube or Spotify is blocked. Most people leave this off."
    >
      <Toggle
        label="Download through a proxy"
        hint="While this is on, every download and update goes through the proxy."
        checked={settings.proxy_enabled}
        onChange={(v) => update({ proxy_enabled: v })}
      />
      <div className={`grid ${isAndroid ? "" : "grid-cols-[1fr_auto]"} gap-2.5 items-end`}>
        <Field
          label="Proxy address"
          hint="http:// with a numeric address and a port, like http://127.0.0.1:8080. spotDL does not take socks5:// or names like localhost."
        >
          <Input
            value={settings.proxy_url}
            onChange={(v) => update({ proxy_url: v })}
            mono
            placeholder="http://127.0.0.1:8080"
            onEnter={test}
          />
        </Field>
        <div className="pb-[22px]">
          <Button onClick={test} loading={testing} title="Try to reach music.youtube.com through this proxy">
            Test proxy
          </Button>
        </div>
      </div>
      {result && (
        <div className="flex items-center gap-2" role="status">
          <Pill tone={result.ok ? "green" : "red"}>{result.ok ? "OK" : "Failed"}</Pill>
          <span className="t-caption selectable break-words min-w-0">
            {result.detail}
            {result.ok ? ` in ${(result.millis / 1000).toFixed(1)}s` : ""}
          </span>
        </div>
      )}
    </Section>
  );
}

function ToolPath({
  label,
  value,
  onChange,
  onBrowse,
  found,
  detail,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  onBrowse: () => void;
  found: boolean | undefined;
  detail?: string;
}) {
  return (
    <div>
      <div className="flex items-center gap-2 mb-1.5">
        <span className="t-label">{label}</span>
        {found !== undefined && <Pill tone={found ? "green" : "red"}>{found ? "Found" : "Not found"}</Pill>}
        {found && detail && <span className="t-caption truncate">{detail}</span>}
      </div>
      <div className="grid grid-cols-[1fr_auto] gap-2.5">
        <Input value={value} onChange={onChange} mono placeholder="Built in (Spout's own copy)" />
        <Button onClick={onBrowse}>Browse</Button>
      </div>
      {found === false && (
        <p className="t-caption mt-1.5" style={{ color: "var(--red)" }}>
          {value.trim() === ""
            ? "Spout's own copy is not installed yet. Open Setup to install it."
            : `There is no ${label} at this path. Downloads cannot start until it points at one.`}
        </p>
      )}
    </div>
  );
}

function UpdatePanel({ onError, dirty }: { onError: (m: string) => void; dirty: boolean }) {
  const [running, setRunning] = useState(false);
  const [lines, setLines] = useState<string[]>([]);
  const [outcome, setOutcome] = useState<boolean | null>(null);
  const box = useRef<HTMLDivElement>(null);

  // The update keeps running while this screen is closed; pick it up again.
  useEffect(() => {
    api
      .updateStatus()
      .then((st) => {
        setRunning(st.running);
        setLines(st.lines);
        setOutcome(st.ok);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const a = subscribe(onUpdateLine((l) => setLines((prev) => [...prev.slice(-400), l])));
    const b = subscribe(
      onUpdateDone((ok) => {
        setRunning(false);
        setOutcome(ok);
      }),
    );
    return () => {
      a();
      b();
    };
  }, []);

  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [lines]);

  const start = async () => {
    setLines([]);
    setOutcome(null);
    setRunning(true);
    try {
      await api.updateSpotdl();
    } catch (e) {
      setRunning(false);
      onError(errorMessage(e));
    }
  };

  return (
    <div>
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="t-label">Update spotDL</div>
          <div className="t-caption">
            YouTube changes often and old versions stop finding songs. Updating fetches the newest spotDL into its own
            folder.
          </div>
        </div>
        {outcome !== null && <Pill tone={outcome ? "green" : "red"}>{outcome ? "Up to date" : "Update failed"}</Pill>}
        <Button
          onClick={start}
          loading={running}
          disabled={dirty}
          title={dirty ? "Save your changes first" : "Fetch the newest spotDL"}
        >
          Update spotDL
        </Button>
      </div>
      {(running || lines.length > 0) && (
        <div
          ref={box}
          className="mono selectable overflow-auto mt-2.5 px-2.5 py-2 rounded-[var(--r-md)] whitespace-pre-wrap break-all"
          style={{
            maxHeight: 180,
            background: "var(--sunken)",
            color: "var(--fg-secondary)",
          }}
        >
          {lines.length === 0 ? "Starting…" : lines.join("\n")}
        </div>
      )}
    </div>
  );
}

function AppearanceCard() {
  const [theme, setTheme] = useState<Theme>(() => storedTheme());
  const pick = (t: Theme) => {
    setTheme(t);
    applyTheme(t);
  };

  return (
    <Section id="s-look" title="Appearance" body={`Follows ${OS} unless you pick one. Applies at once.`}>
      <div className="flex gap-2">
        <Choice active={theme === "system"} onClick={() => pick("system")} title="System" body={`Match ${OS}`} />
        <Choice active={theme === "light"} onClick={() => pick("light")} title="Light" body="Always light" />
        <Choice active={theme === "dark"} onClick={() => pick("dark")} title="Dark" body="Always dark" />
      </div>
    </Section>
  );
}
