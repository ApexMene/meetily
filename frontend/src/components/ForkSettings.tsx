'use client';

// Fork: settings for automatic meetings (General tab) and the work after the meeting
// (Transcription tab). Backed by automation_settings_* (meeting_automation),
// post_meeting_settings_* (post_meeting), latin_filter_* (custom_models::latin_filter) and
// calendar_* (calendar).
// Every feature is off until turned on here; changes are saved immediately.

import React, { useCallback, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import { Activity, ArrowRight, Copy, Download, FolderOpen, Loader2, Trash2 } from 'lucide-react';
import { Switch } from '@/components/ui/switch';
import {
  getPreCallBriefLeadMinutes,
  isPreCallBriefEnabled,
  setPreCallBriefEnabled,
  setPreCallBriefLeadMinutes,
} from '@/lib/precallBrief';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

interface AutomationSettings {
  supported: boolean;
  enabled: boolean;
  shortcut: string;
  audioRetentionDays: number;
  startWithWindows: boolean;
}
interface RecordingGuard {
  silenceAlertEnabled: boolean;
  silenceSeconds: number;
  silenceThresholdDb: number;
}
type Retranscribe = 'off' | 'model' | 'full';
interface PostMeeting {
  retranscribe: Retranscribe;
  model: string;
  secondOpinion: string;
  cleanModel: string;
  notionEnabled: boolean;
  recapModel: string;
}
interface OpinionModel { name: string; label: string; installed: boolean; problem?: string | null }

const AUTO = '__auto__';
const NONE = '__none__';
const OTHER = '__other__';
const PARAKEET = 'parakeet:';
const CARD = 'bg-card rounded-lg border border-border p-6 shadow-sm';
const CLAUDE_MODELS: [string, string][] = [
  ['haiku', 'Claude Haiku (fastest)'],
  ['sonnet', 'Claude Sonnet'],
  ['opus', 'Claude Opus (most accurate, slower)'],
];
const withoutNote = (label: string) => label.replace(/ \(.*\)$/, '');
const claudeName = (model: string) => withoutNote(CLAUDE_MODELS.find(([v]) => v === model)?.[1] || model);

/** Loads settings through `get` and saves a patch of them through `set`. */
function useSettings<T>(get: string, set: string) {
  const [settings, setSettings] = useState<T | null>(null);
  useEffect(() => {
    invoke<T>(get).then(setSettings).catch((e) => toast.error('Could not load the settings', { description: String(e) }));
  }, [get]);
  const save = useCallback(async (patch: Partial<T>) => {
    try {
      const next = { ...(await invoke<T>(get)), ...patch };
      await invoke(set, { settings: next });
      setSettings(next);
      toast.success('Setting saved');
    } catch (e) {
      toast.error('Not saved', { description: String(e) });
    }
  }, [get, set]);
  return { settings, save };
}

function Row({ title, help, children }: { title: string; help?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-6 py-4 border-t border-border first:border-t-0 first:pt-0">
      <div className="flex-1 min-w-0">
        <div className="font-medium text-foreground">{title}</div>
        {help && <div className="text-sm text-muted-foreground mt-0.5">{help}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

/** Transcription model picker shared by the main and the second model: the same Parakeet list
 *  (built-in and custom models), plus the extra entries each row needs. */
function TranscriptionModelSelect({ value, onChange, parakeet, first, extra = [], exclude }: {
  value: string; onChange: (v: string) => void; parakeet: string[];
  first: [string, string]; extra?: [string, string][]; exclude?: string;
}) {
  const items: [string, string][] = [first, ...parakeet.filter((m) => m !== exclude).map((m) => [m, m] as [string, string]), ...extra];
  const known = items.some(([v]) => v === value);
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="w-80"><SelectValue /></SelectTrigger>
      <SelectContent>
        {items.map(([v, label]) => <SelectItem key={v} value={v}>{label}</SelectItem>)}
        {!known && <SelectItem value={value}>{value} (not found)</SelectItem>}
      </SelectContent>
    </Select>
  );
}

/** Claude model picker: aliases always point at the latest model of that family; "Other model…"
 *  accepts any model id the Claude CLI knows. */
function ClaudeModelSelect({ value, onChange, recommended }: { value: string; onChange: (v: string) => void; recommended: string }) {
  const [custom, setCustom] = useState(false);
  const [text, setText] = useState('');
  const isAlias = CLAUDE_MODELS.some(([v]) => v === value);
  if (custom) {
    const done = () => { const v = text.trim(); setCustom(false); if (v) onChange(v); };
    return (
      <Input autoFocus placeholder="e.g. claude-opus-5-5" value={text} onChange={(e) => setText(e.target.value)} onBlur={done}
        onKeyDown={(e) => { if (e.key === 'Enter') done(); if (e.key === 'Escape') setCustom(false); }} className="w-80" />
    );
  }
  return (
    <Select value={value} onValueChange={(v) => { if (v === OTHER) { setText(isAlias ? '' : value); setCustom(true); } else onChange(v); }}>
      <SelectTrigger className="w-80"><SelectValue /></SelectTrigger>
      <SelectContent>
        {CLAUDE_MODELS.map(([v, label]) => (
          <SelectItem key={v} value={v}>{v === recommended ? withoutNote(label) + ' (recommended)' : label}</SelectItem>
        ))}
        {!isAlias && <SelectItem value={value}>{value}</SelectItem>}
        <SelectItem value={OTHER}>Other model…</SelectItem>
      </SelectContent>
    </Select>
  );
}

/** "Ctrl+Alt+M" from a key press; null when the combination is not usable. */
function shortcutFromKey(e: React.KeyboardEvent): string | null {
  const parts: string[] = [];
  if (e.ctrlKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  if (e.metaKey) parts.push('Super');
  if (!parts.length || (parts.length === 1 && parts[0] === 'Shift')) return null;
  parts.push(e.code.replace(/^Key/, '').replace(/^Digit/, ''));
  return parts.join('+');
}

/** General tab: automatic recording, shortcut, audio retention, start with Windows (Windows only). */
export function MeetingAutomationSettings() {
  const { settings, save } = useSettings<AutomationSettings>('automation_settings_get', 'automation_settings_set');
  const [shortcut, setShortcut] = useState('');
  const [days, setDays] = useState('');
  useEffect(() => {
    if (settings) { setShortcut(settings.shortcut); setDays(String(settings.audioRetentionDays)); }
  }, [settings]);
  if (!settings?.supported) return null;

  const onShortcutKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Tab') return;
    e.preventDefault();
    if (e.key === 'Backspace' || e.key === 'Delete') { setShortcut(''); save({ shortcut: '' }); return; }
    if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return;
    const value = shortcutFromKey(e);
    if (!value) { toast.error('Use at least Ctrl or Alt'); return; }
    setShortcut(value);
    save({ shortcut: value });
  };
  const saveDays = () => {
    const n = Math.max(0, Math.min(3650, parseInt(days || '0', 10) || 0));
    // Deleting audio cannot be undone: ask when the setting starts deleting more than before.
    const deletesMore = n > 0 && (settings.audioRetentionDays === 0 || n < settings.audioRetentionDays);
    if (n === settings.audioRetentionDays || (deletesMore && !window.confirm(
      `The audio of meetings older than ${n} days will be deleted permanently (transcripts and summaries are kept). Continue?`))) {
      setDays(String(settings.audioRetentionDays));
      return;
    }
    setDays(String(n));
    save({ audioRetentionDays: n });
  };

  return (
    <div className={CARD + ' mt-6'}>
      <h3 className="text-lg font-semibold text-foreground mb-4">Automatic Meetings</h3>
      <Row title="Record meetings automatically"
        help="Starts recording when Teams, Zoom, a browser call or another meeting app uses the microphone, and stops when it lets go. A small bar shows the timer and a stop button.">
        <Switch checked={settings.enabled} onCheckedChange={(v) => save({ enabled: v })} />
      </Row>
      <Row title="Start/stop shortcut" help="Works from any app. Click the field and press the keys; Delete removes it.">
        <Input value={shortcut} readOnly onKeyDown={onShortcutKey} placeholder="none" className="w-40 text-center font-mono" />
      </Row>
      <Row title="Delete recording audio after" help="Only the audio files Meetily wrote; transcripts and summaries are kept. 0 = never.">
        <div className="flex items-center gap-2">
          <Input type="number" min={0} max={3650} value={days} onChange={(e) => setDays(e.target.value)} onBlur={saveDays}
            onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} className="w-20 text-right" />
          <span className="text-sm text-muted-foreground">days</span>
        </div>
      </Row>
      <Row title="Start with Windows" help="Starts hidden, with the icon next to the clock.">
        <Switch checked={settings.startWithWindows} onCheckedChange={(v) => save({ startWithWindows: v })} />
      </Row>
    </div>
  );
}

interface CalendarConfig {
  enabled: boolean;
  ics: string[];
  notion: boolean;
  notionDatabase: string;
  notionTypeProperty: string;
  notionTypeValue: string;
  notionDateProperty: string;
  nameRecordings: boolean;
  matchMinutes: number;
}
interface CalendarEvent { id: string; title: string; start: string; end: string; attendees: string[]; source: string; url?: string | null }
interface CalendarStatus { refreshed: string | null; errors: string[] }
interface CalendarUpcoming { enabled: boolean; events: CalendarEvent[]; status: CalendarStatus }

/** General tab: meetings from .ics feeds and/or Notion meeting cards (calendar module). */
export function CalendarSettings() {
  const { settings, save } = useSettings<CalendarConfig>('calendar_settings_get', 'calendar_settings_set');
  const [ics, setIcs] = useState('');
  const [database, setDatabase] = useState('');
  const [upcoming, setUpcoming] = useState<CalendarUpcoming | null>(null);
  const [busy, setBusy] = useState(false);
  const [preCallEnabled, setPreCallEnabledState] = useState(false);
  const [preCallLead, setPreCallLeadState] = useState(10);
  useEffect(() => {
    setPreCallEnabledState(isPreCallBriefEnabled());
    setPreCallLeadState(getPreCallBriefLeadMinutes());
  }, []);
  const load = useCallback(() => {
    invoke<CalendarUpcoming>('calendar_upcoming', { limit: 3 }).then(setUpcoming).catch(() => setUpcoming(null));
  }, []);
  useEffect(() => {
    if (settings) { setIcs(settings.ics.join('\n')); setDatabase(settings.notionDatabase); }
  }, [settings]);
  useEffect(() => { load(); }, [load, settings]);
  if (!settings) return null;

  const refresh = async () => {
    setBusy(true);
    try { await invoke('calendar_refresh'); } catch (e) { toast.error('Refresh failed', { description: String(e) }); }
    setBusy(false);
    load();
  };
  const saveIcs = () => {
    const list = ics.split('\n').map((l) => l.trim()).filter(Boolean);
    if (list.join('\n') !== settings.ics.join('\n')) save({ ics: list });
  };
  const time = (iso: string) => new Date(iso).toLocaleString([], { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

  return (
    <div className={CARD + ' mt-6'}>
      <h3 className="text-lg font-semibold text-foreground mb-4">Calendar</h3>
      <Row title="Use my calendar"
        help="Recordings take the name of the meeting happening now, and the Notion agent fills that meeting's card with its attendees and agenda. Refreshed every 10 minutes; works offline with the last copy.">
        <Switch checked={settings.enabled} onCheckedChange={(v) => save({ enabled: v })} />
      </Row>
      {settings.enabled && <>
        <Row title="Calendar feeds (.ics)"
          help="One per line: the secret iCal address of Google Calendar or Outlook, or the path of an .ics file.">
          <textarea value={ics} onChange={(e) => setIcs(e.target.value)} onBlur={saveIcs} rows={3} spellCheck={false}
            placeholder="https://calendar.google.com/calendar/ical/.../basic.ics"
            className="w-80 rounded-md border border-input bg-background px-3 py-2 text-xs font-mono" />
        </Row>
        <Row title="Meeting cards in Notion"
          help={<>Pages with <code>{settings.notionTypeProperty}</code> = <code>{settings.notionTypeValue}</code>, timed by <code>{settings.notionDateProperty}</code>. Needs <code>NOTION_TOKEN</code> in the Notion agent's <code>.env</code> and the database shared with that integration.</>}>
          <Switch checked={settings.notion} onCheckedChange={(v) => save({ notion: v })} />
        </Row>
        {settings.notion && (
          <Row title="Notion database" help="Database or data source link/id. Empty = NOTION_TASKS_DB of the agent's .env.">
            <Input value={database} onChange={(e) => setDatabase(e.target.value)}
              onBlur={() => { if (database.trim() !== settings.notionDatabase) save({ notionDatabase: database.trim() }); }}
              placeholder="from .env" className="w-80 font-mono text-xs" />
          </Row>
        )}
        <Row title="Name recordings after the meeting" help="Only recordings started without a name.">
          <Switch checked={settings.nameRecordings} onCheckedChange={(v) => save({ nameRecordings: v })} />
        </Row>
        <Row
          title="Pre-call brief automatico (opzionale)"
          help="Mostra in Overview l'ultima call correlata e gli action item aperti pochi minuti prima dell'inizio di un evento in calendario."
        >
          <div className="flex items-center gap-3">
            {preCallEnabled && (
              <Select
                value={String(preCallLead)}
                onValueChange={(v) => {
                  const n = Number(v);
                  setPreCallLeadState(n);
                  setPreCallBriefLeadMinutes(n);
                }}
              >
                <SelectTrigger className="w-24 h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="5">5 min prima</SelectItem>
                  <SelectItem value="10">10 min prima</SelectItem>
                  <SelectItem value="15">15 min prima</SelectItem>
                </SelectContent>
              </Select>
            )}
            <Switch
              checked={preCallEnabled}
              onCheckedChange={(v) => {
                setPreCallEnabledState(v);
                setPreCallBriefEnabled(v);
                toast.success(v ? 'Pre-call brief attivato' : 'Pre-call brief disattivato');
              }}
            />
          </div>
        </Row>
        <Row title="Next meetings"
          help={upcoming?.status.refreshed ? `Updated ${new Date(upcoming.status.refreshed).toLocaleTimeString()}` : 'Not read yet'}>
          <Button variant="outline" size="sm" onClick={refresh} disabled={busy}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Refresh'}
          </Button>
        </Row>
        {upcoming?.status.errors.map((error) => (
          <div key={error} className="text-sm text-destructive">{error}</div>
        ))}
        <ul className="space-y-1">
          {upcoming?.events.map((event) => (
            <li key={event.id} className="flex items-baseline gap-3 text-sm">
              <span className="w-36 shrink-0 text-muted-foreground tabular-nums">{time(event.start)}</span>
              <span className="truncate text-foreground">{event.title || '(no title)'}</span>
              {event.attendees.length > 0 && <span className="shrink-0 text-xs text-muted-foreground">{event.attendees.length} people</span>}
              {event.url && <span className="shrink-0 text-xs text-muted-foreground">Notion</span>}
            </li>
          ))}
          {upcoming && upcoming.events.length === 0 && <li className="text-sm text-muted-foreground">No meetings in the next two weeks.</li>}
        </ul>
      </>}
    </div>
  );
}

interface Correction { wrong: string; right: string; context: string[]; always: boolean; taught: number }
interface Glossary {
  corrections: Correction[];
  terms: string[];
  correct: boolean;
  minSimilarity: number;
  secondPassMinutes: number;
}

/** Transcription tab: words the transcript must spell right, and the time limit of the precise pass. */
export function GlossarySettings() {
  const { settings, save } = useSettings<Glossary>('glossary_settings_get', 'glossary_settings_set');
  const [text, setText] = useState('');
  const [minutes, setMinutes] = useState('');
  useEffect(() => {
    if (settings) { setText(settings.terms.join('\n')); setMinutes(String(settings.secondPassMinutes)); }
  }, [settings]);
  if (!settings) return null;

  const saveTerms = () => {
    const terms = text.split('\n').map((t) => t.trim()).filter(Boolean);
    if (terms.join('\n') !== settings.terms.join('\n')) save({ terms });
  };
  const saveMinutes = () => {
    const n = Math.max(5, Math.min(480, parseInt(minutes || '0', 10) || settings.secondPassMinutes));
    setMinutes(String(n));
    if (n !== settings.secondPassMinutes) save({ secondPassMinutes: n });
  };

  return (
    <div className={CARD + ' mt-6'}>
      <h3 className="text-lg font-semibold text-foreground mb-4">Glossary</h3>
      <div className="pb-4">
        <div className="font-medium text-foreground">Terms to spell correctly</div>
        <div className="text-sm text-muted-foreground mt-0.5 mb-2">
          One per line: names, products, acronyms. Whisper gets them as a hint; every model gets a careful correction of near-misses.
        </div>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={saveTerms}
          rows={6}
          spellCheck={false}
          className="w-full rounded-md border border-border p-2 text-sm font-mono"
          placeholder={'Kubernetes\nGrafana\nVisual Studio Code'}
        />
      </div>
      <div className="pb-4">
        <div className="font-medium text-foreground">Learned corrections</div>
        <div className="text-sm text-muted-foreground mt-0.5 mb-2">
          Taught with right click, Correct, on a transcript line. Applied only when the line shares a word with where you taught it, unless set to Always.
        </div>
        {(settings.corrections ?? []).length === 0 ? (
          <div className="text-sm text-muted-foreground">None yet.</div>
        ) : (
          <div className="divide-y divide-border rounded-md border border-border">
            {settings.corrections.map((c, i) => (
              <div key={c.wrong + '→' + c.right} className="flex items-center gap-3 px-3 min-h-10 py-1.5">
                <div className="flex-1 min-w-0">
                  <div className="text-sm text-foreground truncate">
                    <span className="text-muted-foreground line-through decoration-muted-foreground/50">{c.wrong}</span>
                    <span className="text-muted-foreground mx-1.5">→</span>{c.right}
                  </div>
                  {c.context.length > 0 && !c.always && (
                    <div className="text-[11px] text-muted-foreground truncate" title={c.context.join(', ')}>near: {c.context.slice(0, 6).join(', ')}</div>
                  )}
                </div>
                <label className="flex items-center gap-1.5 text-xs text-muted-foreground shrink-0">
                  Always
                  <Switch
                    checked={c.always}
                    onCheckedChange={(v) => save({ corrections: settings.corrections.map((x, j) => (j === i ? { ...x, always: v } : x)) })}
                  />
                </label>
                <button
                  type="button"
                  aria-label={`Forget ${c.wrong} → ${c.right}`}
                  title="Forget this correction"
                  onClick={() => save({ corrections: settings.corrections.filter((_, j) => j !== i) })}
                  className="h-7 w-7 inline-flex items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-raised shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
      <Row title="Correct near-misses" help="Fixes a word that is almost a glossary term (for example Grafanna to Grafana). Only words of five letters or more; numbers are never touched.">
        <Switch checked={settings.correct} onCheckedChange={(v) => save({ correct: v })} />
      </Row>
      <Row title="Time limit of the precise pass" help="Minutes. After a meeting, the precise re-transcription that checks numbers and versions stops at this limit and the live transcript is kept.">
        <div className="flex items-center gap-2">
          <Input type="number" min={5} max={480} value={minutes} onChange={(e) => setMinutes(e.target.value)} onBlur={saveMinutes}
            onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} className="w-20 text-right" />
          <span className="text-sm text-muted-foreground">min</span>
        </div>
      </Row>
    </div>
  );
}

/** Recording tab: warn when the meeting audio or the microphone goes silent during a recording. */
/** Recording tab: leave the user's microphone out while they are muted in Teams (smart_audio). */
export function TeamsMuteSettings() {
  const { settings, save } = useSettings<{ enabled: boolean }>('smart_audio_get', 'smart_audio_set');
  if (!settings) return null;
  return (
    <div className={CARD + ' mt-6'}>
      <h3 className="text-lg font-semibold text-foreground mb-4">Microphone</h3>
      <Row title="Don't record me when muted in Teams"
        help="While you are muted in a Teams call, Meetily records silence in place of your microphone, so people talking around you stay out of the transcript. The others in the call are still recorded. Unmute and you are recorded again. Teams and Windows are not changed. If Meetily cannot read the Teams mute button, your microphone is recorded.">
        <Switch checked={settings.enabled} onCheckedChange={(v) => save({ enabled: v })} />
      </Row>
    </div>
  );
}

export function RecordingGuardSettings() {
  const { settings, save } = useSettings<RecordingGuard>('recording_guard_settings_get', 'recording_guard_settings_set');
  const [seconds, setSeconds] = useState('');
  const [db, setDb] = useState('');
  useEffect(() => {
    if (settings) { setSeconds(String(settings.silenceSeconds)); setDb(String(settings.silenceThresholdDb)); }
  }, [settings]);
  if (!settings) return null;

  const saveSeconds = () => {
    const n = Math.max(10, Math.min(3600, parseInt(seconds || '0', 10) || settings.silenceSeconds));
    setSeconds(String(n));
    if (n !== settings.silenceSeconds) save({ silenceSeconds: n });
  };
  const saveDb = () => {
    const n = Math.max(-100, Math.min(-20, parseFloat(db) || settings.silenceThresholdDb));
    setDb(String(n));
    if (n !== settings.silenceThresholdDb) save({ silenceThresholdDb: n });
  };

  return (
    <div className={CARD + ' mt-6'}>
      <h3 className="text-lg font-semibold text-foreground mb-4">Recording guard</h3>
      <Row title="Warn when the audio goes silent"
        help="Shows a notification if the meeting audio (Others) does not arrive while you are speaking or a meeting app is using the microphone, or if the microphone is silent while others speak. One notification per episode.">
        <Switch checked={settings.silenceAlertEnabled} onCheckedChange={(v) => save({ silenceAlertEnabled: v })} />
      </Row>
      <Row title="Silence time before warning" help="Seconds. The microphone gets twice as long, because listening without speaking is normal.">
        <div className="flex items-center gap-2">
          <Input type="number" min={10} max={3600} value={seconds} onChange={(e) => setSeconds(e.target.value)} onBlur={saveSeconds}
            onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} className="w-20 text-right" />
          <span className="text-sm text-muted-foreground">s</span>
        </div>
      </Row>
      <Row title="Silence level" help="Under this level a channel counts as silent (dBFS, -100 to -20). Lower is more sensitive to real silence only.">
        <div className="flex items-center gap-2">
          <Input type="number" min={-100} max={-20} value={db} onChange={(e) => setDb(e.target.value)} onBlur={saveDb}
            onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} className="w-20 text-right" />
          <span className="text-sm text-muted-foreground">dB</span>
        </div>
      </Row>
    </div>
  );
}

/** Transcription tab: Latin-only output, then the work after the meeting. */
export function PostMeetingSettings() {
  const { settings, save } = useSettings<PostMeeting>('post_meeting_settings_get', 'post_meeting_settings_set');
  const [latinOnly, setLatinOnly] = useState<boolean | null>(null);
  const [parakeet, setParakeet] = useState<string[]>([]);
  const [opinions, setOpinions] = useState<OpinionModel[]>([]);
  const [downloading, setDownloading] = useState<string | null>(null);
  const [showMore, setShowMore] = useState(false);

  const loadOpinions = useCallback(() => invoke<OpinionModel[]>('second_opinion_list').then(setOpinions).catch(() => {}), []);
  useEffect(() => {
    invoke<boolean>('latin_filter_get').then(setLatinOnly).catch(() => setLatinOnly(false));
    invoke<{ name: string; status: unknown }[]>('parakeet_get_available_models')
      .then((ms) => setParakeet((ms || []).filter((m) => m.status === 'Available').map((m) => m.name)))
      .catch(() => {});
    loadOpinions();
  }, [loadOpinions]);
  if (!settings || latinOnly === null) return null;

  const saveLatin = async (enabled: boolean) => {
    try { await invoke('latin_filter_set', { enabled }); setLatinOnly(enabled); toast.success('Setting saved'); }
    catch (e) { toast.error('Not saved', { description: String(e) }); }
  };
  const download = async (m: OpinionModel) => {
    setDownloading(m.name);
    try {
      await invoke('second_opinion_install', { name: m.name });
      await loadOpinions();
      await save({ secondOpinion: m.name });
    } catch (e) {
      toast.error('Download failed', { description: String(e) });
    } finally { setDownloading(null); }
  };
  const openFolder = (which: 'cleanup' | 'notion') =>
    invoke('post_meeting_open_folder', { which }).catch((e) => toast.error('Cannot open the folder', { description: String(e) }));

  const on = settings.retranscribe !== 'off';
  const claude = settings.retranscribe === 'full';
  const installed = opinions.filter((m) => m.installed);
  const missing = opinions.filter((m) => !m.installed);
  const opinion = settings.secondOpinion;
  const secondValue = !opinion ? NONE : opinion.startsWith(PARAKEET) ? opinion.slice(PARAKEET.length) : opinion;
  const mainResolved = settings.model || parakeet.find((m) => m.toLowerCase().includes('ultra'));
  const opinionLabel = opinion.startsWith(PARAKEET) ? secondValue : installed.find((m) => m.name === opinion)?.label;
  const steps: [string, boolean][] = [
    ['Live transcript', true],
    ['Re-transcribe: ' + (settings.model ? withoutNote(settings.model) : 'best model') + (claude && opinionLabel ? ' + ' + withoutNote(opinionLabel) : ''), on],
    [claudeName(settings.cleanModel) + ' cleans up the text', claude],
    [claudeName(settings.recapModel) + ' writes recap and tasks in Notion', settings.notionEnabled],
  ];

  return (
    <>
      <div className={CARD + ' mt-6'}>
        <Row title="Latin script only (Parakeet)"
          help="Stops the multilingual model from drifting into Cyrillic or Greek on short or noisy chunks. Leave it off for meetings in other scripts.">
          <Switch checked={latinOnly} onCheckedChange={saveLatin} />
        </Row>
      </div>

      <div className={CARD + ' mt-6'}>
        <h3 className="text-lg font-semibold text-foreground mb-1">After the Meeting</h3>
        <p className="text-sm text-muted-foreground">
          Optional work done in the background once a meeting is saved, one meeting at a time and never while recording.
          Re-transcribing takes about 10-20 minutes per hour of meeting. The summary shown in Meetily is generated from the
          live transcript; regenerate it afterwards to use the improved text.
        </p>

        <ol className="flex flex-wrap items-center gap-2 my-5">
          {steps.map(([text, active], i) => (
            <li key={i} className="flex items-center gap-2">
              {i > 0 && <ArrowRight className="w-3.5 h-3.5 text-muted-foreground/70" />}
              <span className={'text-xs px-2.5 py-1 rounded-full border ' + (active ? 'bg-raised border-border text-foreground' : 'bg-raised/60 border-border text-muted-foreground/70 line-through')}>{text}</span>
            </li>
          ))}
        </ol>

        <Row title="Re-transcribe when the meeting ends" help="Only meetings recorded after you turn it on.">
          <Select value={settings.retranscribe} onValueChange={(v) => save({ retranscribe: v as Retranscribe })}>
            <SelectTrigger className="w-80"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="off">No, keep the live transcript</SelectItem>
              <SelectItem value="model">Yes, with a local model</SelectItem>
              <SelectItem value="full">Yes, then Claude cleans it up</SelectItem>
            </SelectContent>
          </Select>
        </Row>

        {on && (
          <Row title="Main model" help="Automatic picks an installed Parakeet model with “ultra” in its name, otherwise the live model.">
            <TranscriptionModelSelect value={settings.model || AUTO} parakeet={parakeet}
              first={[AUTO, 'Automatic (best installed)']}
              onChange={(v) => save({ model: v === AUTO ? '' : v })} />
          </Row>
        )}

        {claude && (
          <>
            <Row title="Post-call transcription mode" help="Single runs only the main model (~2x faster). Dual adds a second model (e.g. Cohere Nano) and Claude Haiku merges both readings.">
              <div className="inline-flex rounded-md border border-border bg-raised/60 p-0.5">
                <button
                  type="button"
                  onClick={() => save({ secondOpinion: '' })}
                  className={`px-3 py-1.5 text-xs font-medium rounded transition-colors ${
                    !opinion ? 'bg-background text-foreground shadow-sm border border-border' : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  1x Single
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (opinion) return;
                    const best = installed.find((m) => m.name === 'cohere-nano-int8') ?? installed[0];
                    if (best) {
                      save({ secondOpinion: best.name });
                    } else {
                      const other = parakeet.find((m) => m !== mainResolved);
                      if (other) save({ secondOpinion: PARAKEET + other });
                      else setShowMore(true);
                    }
                  }}
                  className={`px-3 py-1.5 text-xs font-medium rounded transition-colors ${
                    opinion ? 'bg-background text-foreground shadow-sm border border-border' : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  2x Dual (Fusion)
                </button>
              </div>
            </Row>
            <Row title="Second model" help="Active in 2x Dual mode: Cohere Transcribe 2.0 Nano int8 is recommended for Italian + English technical terms and code-switching.">
              <TranscriptionModelSelect value={secondValue} parakeet={parakeet} exclude={mainResolved}
                first={[NONE, 'None (1x Single)']}
                extra={installed.map((m) => [m.name, m.label] as [string, string])}
                onChange={(v) => save({ secondOpinion: v === NONE ? '' : installed.some((m) => m.name === v) ? v : PARAKEET + v })} />
            </Row>
            {missing.length > 0 && installed.length > 0 && !showMore && (
              <div className="flex justify-end pb-4 -mt-2">
                <button className="text-xs text-foreground hover:underline" onClick={() => setShowMore(true)}>Other models…</button>
              </div>
            )}
            {missing.length > 0 && (installed.length === 0 || showMore) && (
              <div className="flex flex-wrap justify-end gap-2 pb-4">
                {missing.map((m) => (
                  <Button key={m.name} variant="outline" size="sm" disabled={!!downloading} onClick={() => download(m)}>
                    {downloading === m.name ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                    {downloading === m.name ? 'Downloading…' : 'Download ' + m.label}
                  </Button>
                ))}
              </div>
            )}
            <Row title="Text clean-up with Claude Code" help={<>Mechanical work: Haiku is enough. Instructions: <code>transcript-cleanup.md</code>.</>}>
              <div className="flex items-center gap-2">
                <ClaudeModelSelect value={settings.cleanModel} recommended="haiku" onChange={(v) => save({ cleanModel: v })} />
                <Button variant="outline" size="icon" title="Open the instructions folder" onClick={() => openFolder('cleanup')}>
                  <FolderOpen className="w-4 h-4" />
                </Button>
              </div>
            </Row>
          </>
        )}

        <Row title="Write recap and tasks in Notion"
          help={<>Claude Code uses your claude.ai Notion connector. Fill in <code>.env</code> and adapt <code>meeting-to-notion.md</code> in the folder first.</>}>
          <Switch checked={settings.notionEnabled} onCheckedChange={(v) => save({ notionEnabled: v })} />
        </Row>
        {settings.notionEnabled && (
          <Row title="Recap model" help="Thinking work: Sonnet is the right balance.">
            <div className="flex items-center gap-2">
              <ClaudeModelSelect value={settings.recapModel} recommended="sonnet" onChange={(v) => save({ recapModel: v })} />
              <Button variant="outline" size="icon" title="Open the Notion agent folder" onClick={() => openFolder('notion')}>
                <FolderOpen className="w-4 h-4" />
              </Button>
            </div>
          </Row>
        )}
        {(on || settings.notionEnabled) && (
          <Row title="Status" help="Progress of each meeting, retries and the health check.">
            <Button variant="outline" size="sm" onClick={() => invoke('post_meeting_open_jobs')}>
              <Activity className="w-4 h-4" />Open
            </Button>
          </Row>
        )}
      </div>
    </>
  );
}

interface VoiceSettingsData {
  enabled: boolean;
  clusterThreshold: number;
  matchThreshold: number;
  minSeconds: number;
  maxVoices: number;
  modelPath: string;
  version: number;
}

/** A number field that saves on blur or Enter, clamped to [min, max]. */
function NumberField({ value, min, max, step, unit, onSave, placeholder }: {
  value: number; min: number; max: number; step?: number; unit?: string; placeholder?: string;
  onSave: (n: number) => void;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(placeholder && value === 0 ? '' : String(value)), [value, placeholder]);
  const commit = () => {
    const parsed = parseFloat(text);
    const n = text.trim() === '' && placeholder ? 0 : Number.isFinite(parsed) ? Math.max(min, Math.min(max, parsed)) : value;
    setText(placeholder && n === 0 ? '' : String(n));
    if (n !== value) onSave(n);
  };
  return (
    <div className="flex items-center gap-2">
      <Input type="number" min={min} max={max} step={step} value={text} placeholder={placeholder}
        onChange={(e) => setText(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} className="w-20 text-right" />
      {unit && <span className="w-4 text-sm text-muted-foreground">{unit}</span>}
    </div>
  );
}
interface KnownVoice { name: string; samples: number; updated: string }

/** Transcription tab: recognise remote voices by name (local WeSpeaker voiceprints). */
export function VoiceRecognitionSettings() {
  const [settings, setSettings] = useState<VoiceSettingsData | null>(null);
  const [voices, setVoices] = useState<KnownVoice[]>([]);
  const reload = useCallback(() => {
    invoke<KnownVoice[]>('voiceprint_list').then(setVoices).catch(() => setVoices([]));
  }, []);
  useEffect(() => {
    invoke<VoiceSettingsData>('voiceprint_settings_get').then(setSettings).catch(() => setSettings(null));
    reload();
  }, [reload]);
  if (!settings) return null;

  const toggle = async (enabled: boolean) => {
    try {
      await invoke('voiceprint_set_enabled', { enabled });
      setSettings({ ...settings, enabled });
    } catch (e) {
      toast.error('Could not save the setting', { description: String(e) });
    }
  };
  const saveGrouping = async (patch: Partial<VoiceSettingsData>) => {
    try {
      const next = await invoke<VoiceSettingsData>('voiceprint_set_settings', { settings: { ...settings, ...patch } });
      setSettings(next);
      if ('modelPath' in patch) reload();
    } catch (e) {
      toast.error('Could not save the setting', { description: String(e) });
      setSettings({ ...settings });
    }
  };
  const remove = async (name: string) => {
    try {
      await invoke('voiceprint_delete', { name });
      reload();
    } catch (e) {
      toast.error('Could not delete the voice', { description: String(e) });
    }
  };

  return (
    <div className={CARD + ' mt-6'}>
      <h3 className="text-lg font-semibold text-foreground mb-4">Voice recognition</h3>
      <Row
        title="Recognise remote voices"
        help="After each meeting, groups the other people's voices and names the ones you already know. Name a new voice from Meeting details, Speakers. Everything stays on this PC; the voice model (about 26 MB) downloads the first time."
      >
        <Switch checked={settings.enabled} onCheckedChange={toggle} />
      </Row>
      <Row title="Voice grouping threshold"
        help="How alike two parts of speech must be to count as one person (0.05 to 0.95). Lower gives fewer voices. Applies the next time a meeting is analysed.">
        <NumberField value={settings.clusterThreshold} min={0.05} max={0.95} step={0.05} onSave={(n) => saveGrouping({ clusterThreshold: n })} />
      </Row>
      <Row title="Minimum speech per voice"
        help="A voice with less speech than this joins the most similar voice, so a cough or a short laugh never becomes a new person.">
        <NumberField value={settings.minSeconds} min={0} max={300} step={1} unit="s" onSave={(n) => saveGrouping({ minSeconds: n })} />
      </Row>
      <Row title="Most voices per meeting"
        help="Empty finds the number by itself. Set it when you know how many people spoke: the most similar voices are merged until it holds.">
        <NumberField value={settings.maxVoices} min={0} max={50} step={1} placeholder="auto" onSave={(n) => saveGrouping({ maxVoices: Math.round(n) })} />
      </Row>
      <ModelPathRow value={settings.modelPath} onSave={(modelPath) => saveGrouping({ modelPath })} />
      <div className="pt-4 border-t border-border">
        <div className="font-medium text-foreground">Known voices</div>
        {voices.length === 0 ? (
          <div className="text-sm text-muted-foreground mt-0.5">None yet. They appear here once you name a voice in a meeting.</div>
        ) : (
          <div className="mt-2 divide-y divide-border rounded-md border border-border">
            {voices.map((v) => (
              <div key={v.name} className="flex items-center gap-3 px-3 h-10">
                <span className="flex-1 min-w-0 truncate text-sm text-foreground">{v.name}</span>
                <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                  {v.samples} {v.samples === 1 ? 'meeting' : 'meetings'}
                </span>
                <button
                  type="button"
                  aria-label={`Forget ${v.name}`}
                  title="Forget this voice"
                  onClick={() => remove(v.name)}
                  className="h-7 w-7 inline-flex items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-raised"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** Custom speaker embedding model: path to an .onnx file, empty for the built-in one. */
function ModelPathRow({ value, onSave }: { value: string; onSave: (path: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const commit = () => { if (text.trim() !== value) onSave(text.trim()); };
  return (
    <Row title="Voice model"
      help="Empty uses the built-in WeSpeaker ResNet34. Or the full path of another .onnx speaker model with 80-band fbank input (WeSpeaker export). Voices you named are kept per model.">
      <Input value={text} placeholder="Built-in" spellCheck={false} onChange={(e) => setText(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} className="w-64 font-mono text-xs" />
    </Row>
  );
}

/** General tab: keep Meetily out of screen sharing. */
export function PrivacySettings() {
  const { settings, save } = useSettings<{ hideFromCapture: boolean }>('privacy_settings_get', 'privacy_settings_set');
  if (!settings) return null;
  return (
    <div className={CARD + ' mt-6'}>
      <h3 className="text-lg font-semibold text-foreground mb-4">Privacy</h3>
      <Row
        title="Hide Meetily when you share the screen"
        help="Teams, Zoom, screenshots and screen recordings see a black area instead of Meetily's windows. You keep seeing them normally."
      >
        <Switch checked={settings.hideFromCapture} onCheckedChange={(v) => save({ hideFromCapture: v })} />
      </Row>
    </div>
  );
}

interface DictationSnippet {
  trigger: string;
  text: string;
}

interface DictationSettingsData {
  enabled: boolean;
  shortcut: string;
  restoreClipboard: boolean;
  removeFillers: boolean;
  snippets: DictationSnippet[];
}

interface DictationEntry {
  at: string;
  text: string;
  seconds: number;
}

/** General tab: local dictation in any app (shortcut, snippets, cleanup, history). */
export function DictationSettings() {
  const { settings, save } = useSettings<DictationSettingsData>('dictation_settings_get', 'dictation_settings_set');
  const [shortcut, setShortcut] = useState('');
  const [trigger, setTrigger] = useState('');
  const [expansion, setExpansion] = useState('');
  const [history, setHistory] = useState<DictationEntry[]>([]);

  useEffect(() => {
    if (settings) setShortcut(settings.shortcut);
  }, [settings]);

  const loadHistory = useCallback(() => {
    invoke<DictationEntry[]>('dictation_history').then(setHistory).catch(() => {});
  }, []);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  if (!settings) return null;

  const onShortcutKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Tab') return;
    e.preventDefault();
    if (e.key === 'Backspace' || e.key === 'Delete') {
      setShortcut('');
      save({ shortcut: '' });
      return;
    }
    if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return;
    const value = shortcutFromKey(e);
    if (!value) {
      toast.error('Use at least Ctrl or Alt');
      return;
    }
    setShortcut(value);
    save({ shortcut: value });
  };

  const addSnippet = async () => {
    const t = trigger.trim();
    const x = expansion.trim();
    if (!t || !x) return;
    const next = [...settings.snippets.filter((s) => s.trigger.toLowerCase() !== t.toLowerCase()), { trigger: t, text: x }];
    await save({ snippets: next });
    setTrigger('');
    setExpansion('');
  };

  const removeSnippet = (index: number) => {
    save({ snippets: settings.snippets.filter((_, i) => i !== index) });
  };

  const clearHistory = async () => {
    try {
      await invoke('dictation_history_clear');
      setHistory([]);
      toast.success('Dictation history cleared');
    } catch (e) {
      toast.error('Could not clear history', { description: String(e) });
    }
  };

  return (
    <div className={CARD + ' mt-6'}>
      <h3 className="text-lg font-semibold text-foreground mb-4">Dictation</h3>
      <Row
        title="Dictate in any app"
        help="Tap the shortcut to start and tap again to paste at the cursor, or hold to talk and release to paste. Tap right after starting to cancel. Runs locally with your transcription model, glossary and learned corrections."
      >
        <Switch checked={settings.enabled} onCheckedChange={(v) => save({ enabled: v })} />
      </Row>
      <Row title="Dictation shortcut" help="Works from any app. Click the field and press the keys; Delete removes it.">
        <Input value={shortcut} readOnly onKeyDown={onShortcutKey} placeholder="none" className="w-40 text-center font-mono" />
      </Row>
      <Row
        title="Clean up fillers and line breaks"
        help="Removes filler words (e.g. ehm, uhm) and turns spoken 'a capo' or 'new line' into a line break."
      >
        <Switch checked={settings.removeFillers} onCheckedChange={(v) => save({ removeFillers: v })} />
      </Row>
      <Row title="Restore clipboard after pasting" help="Puts your previous clipboard text back once the dictated text is pasted.">
        <Switch checked={settings.restoreClipboard} onCheckedChange={(v) => save({ restoreClipboard: v })} />
      </Row>

      <div className="py-4 border-t border-border">
        <div className="font-medium text-foreground">Snippets</div>
        <div className="text-sm text-muted-foreground mt-0.5">
          Spoken shortcuts that expand automatically (e.g. &ldquo;my email&rdquo; → &ldquo;name@company.com&rdquo;).
        </div>
        <div className="mt-3 flex items-center gap-2">
          <Input
            value={trigger}
            onChange={(e) => setTrigger(e.target.value)}
            placeholder="Trigger phrase"
            className="w-44"
          />
          <ArrowRight className="w-4 h-4 text-muted-foreground shrink-0" />
          <Input
            value={expansion}
            onChange={(e) => setExpansion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') addSnippet();
            }}
            placeholder="Expanded text"
            className="flex-1"
          />
          <Button type="button" variant="outline" size="sm" onClick={addSnippet} disabled={!trigger.trim() || !expansion.trim()}>
            Add
          </Button>
        </div>
        {settings.snippets.length > 0 && (
          <div className="mt-3 divide-y divide-border rounded-md border border-border">
            {settings.snippets.map((s, idx) => (
              <div key={`${s.trigger}-${idx}`} className="flex items-center gap-3 px-3 py-2 text-sm">
                <span className="font-mono text-xs text-foreground shrink-0">{s.trigger}</span>
                <ArrowRight className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                <span className="flex-1 min-w-0 truncate text-muted-foreground">{s.text}</span>
                <button
                  type="button"
                  aria-label={`Remove ${s.trigger}`}
                  onClick={() => removeSnippet(idx)}
                  className="h-7 w-7 inline-flex items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-raised"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="pt-4 border-t border-border">
        <div className="flex items-center justify-between gap-4">
          <div>
            <div className="font-medium text-foreground">Recent dictations</div>
            <div className="text-sm text-muted-foreground mt-0.5">Keeps the last 50 dictations locally.</div>
          </div>
          {history.length > 0 && (
            <Button type="button" variant="outline" size="sm" onClick={clearHistory}>
              Clear
            </Button>
          )}
        </div>
        {history.length === 0 ? (
          <p className="text-xs text-muted-foreground mt-2">No dictations yet.</p>
        ) : (
          <div className="mt-3 max-h-56 overflow-y-auto divide-y divide-border rounded-md border border-border">
            {history.map((entry, idx) => (
              <div key={`${entry.at}-${idx}`} className="flex items-start gap-3 px-3 py-2 text-sm">
                <div className="flex-1 min-w-0">
                  <p className="text-foreground whitespace-pre-wrap break-words">{entry.text}</p>
                  <p className="text-[11px] font-mono text-muted-foreground mt-0.5">
                    {new Date(entry.at).toLocaleString()} · {entry.seconds.toFixed(1)}s
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Copy dictation"
                  title="Copy"
                  onClick={() => {
                    navigator.clipboard?.writeText(entry.text);
                    toast.success('Copied to clipboard');
                  }}
                  className="h-7 w-7 shrink-0 inline-flex items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-raised"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
