import { useEffect, useState } from "react";

import { api, errorMessage, type ParsedLinks, type Settings } from "../api";
import { Button, Card, Field, Page, Pill } from "../components/ui";
import { Divider, Toggle } from "../components/extra";
import { midTruncate, plural } from "../lib/format";
import { isAndroid, MOD } from "../lib/platform";

/**
 * What the box was holding when you last left this screen. Module-level, so
 * glancing at Downloads does not throw away a half-pasted list.
 */
let draft = "";

const KINDS = ["track", "album", "playlist", "artist"] as const;
const KIND_LABEL: Record<(typeof KINDS)[number], string> = {
  track: "song",
  album: "album",
  playlist: "playlist",
  artist: "artist",
};

export function Add({
  settings,
  queued,
  onSaveSettings,
  onError,
  onQueued,
  onOpenSettings,
  onOpenDownloads,
}: {
  settings: Settings;
  /** Links waiting or downloading right now. */
  queued: number;
  onSaveSettings: (s: Settings) => Promise<Settings>;
  onError: (m: string) => void;
  onQueued: () => void;
  onOpenSettings: () => void;
  onOpenDownloads: () => void;
}) {
  const [text, setText] = useState(draft);
  const [parsed, setParsed] = useState<ParsedLinks>({ valid: [], invalid: [] });
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    draft = text;
    let cancelled = false;
    api
      .parseLinks(text)
      .then((p) => !cancelled && setParsed(p))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [text]);

  const add = async () => {
    if (!text.trim()) return setFieldError("Paste at least one Spotify link.");
    if (parsed.valid.length === 0) {
      return setFieldError("None of that is a Spotify link. Links start with https://open.spotify.com/");
    }
    setFieldError(null);
    setAdding(true);
    try {
      const result = await api.addLinks(text);
      if (result.added.length === 0) {
        setNotice(`Already in the queue: ${plural(result.duplicates.length, "link")}.`);
        return;
      }
      setText("");
      draft = "";
      onQueued();
    } catch (e) {
      onError(errorMessage(e));
    } finally {
      setAdding(false);
    }
  };

  const paste = async () => {
    try {
      const clip = await api.readClipboard();
      setText((t) => (t.trim() ? `${t.trimEnd()}\n${clip}` : clip));
    } catch {
      setFieldError(`The clipboard could not be read. Paste with ${MOD}V instead.`);
    }
  };

  const setWatch = (on: boolean) =>
    onSaveSettings({ ...settings, clipboard_watch: on }).catch((e) => onError(errorMessage(e)));

  const count = (kind: string) => parsed.valid.filter((l) => l.includes(`/${kind}/`)).length;

  const options = [
    settings.format.toUpperCase(),
    settings.bitrate === "auto" ? "bitrate as YouTube has it" : settings.bitrate.replace("k", " kbps"),
    `${settings.threads} songs at once`,
    settings.proxy_enabled ? "through the proxy" : null,
  ].filter(Boolean);

  return (
    <Page
      width={760}
      title="Add links"
      meta="Songs, albums, playlists or artists from open.spotify.com"
      actions={
        queued > 0 ? (
          <Button variant="link" onClick={onOpenDownloads}>
            {plural(queued, "link")} in the queue
          </Button>
        ) : undefined
      }
    >
      <div className="grid gap-3">
        <Card>
          <Field
            label="Spotify links"
            hint={
              isAndroid
                ? "Or share a link to Spout from the Spotify app. One per line, or separated by spaces."
                : "One per line, or separated by spaces. Enter adds them; Shift+Enter starts a new line."
            }
            error={fieldError ?? undefined}
          >
            <textarea
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setFieldError(null);
                setNotice(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !isAndroid) {
                  e.preventDefault();
                  void add();
                }
              }}
              rows={7}
              spellCheck={false}
              autoFocus={!isAndroid}
              placeholder="https://open.spotify.com/album/…"
              className="field w-full px-3 py-2.5 rounded-[var(--r-md)] mono resize-y block"
              style={{ minHeight: 120, lineHeight: 1.6 }}
            />
          </Field>

          <div className="flex items-center gap-2 mt-3">
            <div className="flex flex-wrap items-center gap-1.5 flex-1 min-w-0" aria-live="polite">
              {parsed.valid.length === 0 && parsed.invalid.length === 0 && !notice && (
                <span className="t-caption">Nothing pasted yet.</span>
              )}
              {KINDS.filter((k) => count(k) > 0).map((k) => (
                <Pill key={k} tone="green">
                  {plural(count(k), KIND_LABEL[k])}
                </Pill>
              ))}
              {parsed.invalid.length > 0 && <Pill tone="red">{parsed.invalid.length} not a Spotify link</Pill>}
              {notice && <span className="t-caption">{notice}</span>}
            </div>
            {/* On a phone, a long press in the box pastes. */}
            {!isAndroid && (
              <Button onClick={paste} title="Add what is on the clipboard to the box">
                Paste
              </Button>
            )}
            <Button variant="primary" onClick={add} loading={adding}>
              Add to queue
            </Button>
          </div>

          {parsed.invalid.length > 0 && (
            <ul className="mt-3 pt-2.5 border-t border-[color:var(--hairline)] grid gap-0.5">
              {parsed.invalid.slice(0, 5).map((t) => (
                <li key={t} className="t-caption mono truncate selectable" style={{ color: "var(--red)" }}>
                  {t}
                </li>
              ))}
              {parsed.invalid.length > 5 && <li className="t-caption">and {parsed.invalid.length - 5} more</li>}
            </ul>
          )}
        </Card>

        <Card>
          <div className="grid gap-3.5">
            {!isAndroid && (
              <>
                <Toggle
                  label="Watch the clipboard"
                  hint="Spotify links you copy in any app are added by themselves, once each. A copy with anything else in it is ignored."
                  checked={settings.clipboard_watch}
                  onChange={setWatch}
                />
                <Divider />
              </>
            )}
            <div className="flex items-center gap-3">
              <div className="min-w-0 flex-1">
                <div className="t-body" style={{ fontWeight: 500 }}>
                  {options.join(" · ")}
                </div>
                <div className="t-caption truncate" title={settings.output_dir}>
                  Saved to <span className="mono selectable">{midTruncate(settings.output_dir, 64)}</span>
                </div>
              </div>
              {!isAndroid && (
                <Button
                  variant="plain"
                  size="sm"
                  onClick={() => api.openOutputFolder().catch((e) => onError(errorMessage(e)))}
                >
                  Open folder
                </Button>
              )}
              <Button size="sm" onClick={onOpenSettings}>
                Change
              </Button>
            </div>
          </div>
        </Card>
      </div>
    </Page>
  );
}
