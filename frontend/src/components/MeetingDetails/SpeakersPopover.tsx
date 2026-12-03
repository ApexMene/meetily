'use client';

// Fork: the remote voices of a saved meeting (voiceprint groups). Name one once and Meetily
// recognises that person in the next meetings, live and after the meeting. A click on a voice
// jumps to its first line. A name already used (here or for another voice in earlier meetings)
// is never merged without asking: two people can share a first name.

import { useCallback, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import { Loader2, ScanSearch } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

interface Voice { id: number; label: string; name?: string | null; seconds: number; first?: number | null }
interface NameCheck { sameMeeting?: string | null; knownElsewhere: boolean }
interface Ask { id: number; name: string; other?: string | null }

const fmt = (s: number) => {
  const m = Math.floor(s / 60);
  return m > 0 ? `${m}m ${Math.round(s % 60)}s` : `${Math.round(s)}s`;
};

export function SpeakersPopover({ meetingId, onChanged, onJump }: { meetingId: string; onChanged?: () => Promise<void> | void; onJump?: (seconds: number) => void }) {
  const [open, setOpen] = useState(false);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [hint, setHint] = useState<number | null>(null);
  const [voices, setVoices] = useState<Voice[] | null>(null);
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const list = await invoke<Voice[]>('voiceprint_meeting_speakers', { meetingId });
      setVoices(list);
      setDrafts(Object.fromEntries(list.map((v) => [v.id, v.name ?? ''])));
    } catch {
      setVoices([]);
    }
  }, [meetingId]);

  useEffect(() => { if (open) load(); }, [open, load]);

  const analyze = async () => {
    setBusy(true);
    try {
      const list = await invoke<Voice[]>('voiceprint_analyze', { meetingId });
      setVoices(list);
      setDrafts(Object.fromEntries(list.map((v) => [v.id, v.name ?? ''])));
      await onChanged?.();
      if (list.length === 0) toast.message('No remote voices long enough to recognise');
    } catch (e) {
      toast.error('Could not analyse the voices', { description: String(e) });
    } finally {
      setBusy(false);
    }
  };

  const commit = async (v: Voice, name: string, merge: boolean) => {
    setAsk(null);
    setHint(null);
    try {
      await invoke('voiceprint_name_cluster', { meetingId, group: v.id, name, merge });
      if (merge) await load();
      else setVoices((list) => list?.map((x) => (x.id === v.id ? { ...x, name } : x)) ?? null);
      await onChanged?.();
      toast.success(merge ? `${v.label} merged into ${name}` : `${v.label} is now ${name}`, { description: 'Recognised in the next meetings too' });
    } catch (e) {
      toast.error('Could not save the name', { description: String(e) });
    }
  };

  const save = async (v: Voice) => {
    const name = (drafts[v.id] ?? '').trim();
    if (!name || name === (v.name ?? '')) return;
    if (ask && ask.id === v.id && ask.name === name) return;
    try {
      const check = await invoke<NameCheck>('voiceprint_name_check', { meetingId, group: v.id, name });
      if (check.sameMeeting || check.knownElsewhere) {
        setHint(null);
        setAsk({ id: v.id, name, other: check.sameMeeting });
        return;
      }
    } catch {
      // No check possible: save as before.
    }
    await commit(v, name, false);
  };

  const differentPerson = (v: Voice) => {
    setAsk(null);
    setHint(v.id);
    setTimeout(() => document.getElementById(`voice-name-${v.id}`)?.focus(), 0);
  };

  const jump = (v: Voice) => {
    if (v.first == null || !onJump) return;
    setOpen(false);
    onJump(v.first);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className="text-xs text-muted-foreground hover:text-foreground transition-colors">
          Speakers…
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" collisionPadding={16} className="w-[min(320px,calc(100vw-32px))] p-0">
        <div className="px-4 pt-3 pb-2 border-b border-border">
          <div className="text-[13px] font-medium text-foreground">Speakers</div>
          <div className="text-xs text-muted-foreground mt-0.5">Name a voice once; Meetily recognises it in the next meetings. Click a voice to see its first line.</div>
        </div>
        <div className="max-h-[300px] overflow-y-auto px-2 py-2">
          {voices === null ? (
            <div className="flex justify-center py-6"><Loader2 className="w-4 h-4 animate-spin text-muted-foreground" /></div>
          ) : voices.length === 0 ? (
            <div className="px-2 py-4 text-xs text-muted-foreground">No voices found yet for this meeting.</div>
          ) : (
            voices.map((v) => (
              <div key={v.id}>
                <div className="flex items-center gap-2 px-2 h-10">
                  {onJump && v.first != null ? (
                    <button
                      type="button"
                      onClick={() => jump(v)}
                      title="Go to the first line of this voice"
                      className="w-16 shrink-0 text-left text-xs text-muted-foreground hover:text-foreground hover:underline underline-offset-2 truncate transition-colors"
                    >
                      {v.label}
                    </button>
                  ) : (
                    <span className="w-16 shrink-0 text-xs text-muted-foreground truncate">{v.label}</span>
                  )}
                  <input
                    id={`voice-name-${v.id}`}
                    value={drafts[v.id] ?? ''}
                    onChange={(e) => { const value = e.target.value; setDrafts((d) => ({ ...d, [v.id]: value })); if (ask?.id === v.id) setAsk(null); }}
                    onBlur={() => save(v)}
                    onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                    placeholder="Name Surname"
                    spellCheck={false}
                    className="flex-1 min-w-0 h-7 rounded-md border border-border bg-background px-2 text-[13px] text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-1 focus:ring-ring"
                  />
                  <span className="w-14 shrink-0 text-right font-mono text-[11px] tabular-nums text-muted-foreground">{fmt(v.seconds)}</span>
                </div>
                {ask?.id === v.id && (
                  <div className="mx-2 mb-2 rounded-md border border-border bg-card px-2.5 py-2">
                    <div className="text-xs text-foreground">
                      {ask.other
                        ? <>{ask.other} in this meeting is already called {ask.name}. Same person?</>
                        : <>A voice from earlier meetings is already called {ask.name}, and this one sounds different. Same person?</>}
                    </div>
                    <div className="flex items-center gap-2 mt-2">
                      <button
                        type="button"
                        onClick={() => commit(v, ask.name, !!ask.other)}
                        className="h-6 px-2 rounded-md text-xs font-medium text-foreground bg-background border border-border hover:bg-raised"
                      >
                        {ask.other ? 'Same person, merge' : 'Same person'}
                      </button>
                      <button
                        type="button"
                        onClick={() => differentPerson(v)}
                        className="h-6 px-2 rounded-md text-xs text-muted-foreground hover:text-foreground hover:bg-raised"
                      >
                        Different person
                      </button>
                    </div>
                  </div>
                )}
                {hint === v.id && (
                  <div className="mx-2 mb-2 px-0.5 text-[11px] text-muted-foreground">
                    Add a detail so the two stay apart, for example {(drafts[v.id] ?? '').trim() || 'Marco'} Rossi or {(drafts[v.id] ?? '').trim() || 'Marco'} (Sales).
                  </div>
                )}
              </div>
            ))
          )}
        </div>
        <div className="px-4 py-2.5 border-t border-border flex items-center justify-between gap-3">
          <span className="text-[11px] text-muted-foreground">Runs on this PC, a few seconds per minute of audio</span>
          <button
            type="button"
            onClick={analyze}
            disabled={busy}
            className="h-7 px-2.5 inline-flex items-center gap-1.5 rounded-md text-xs font-medium text-foreground/85 bg-card border border-border hover:bg-raised disabled:opacity-50"
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ScanSearch className="w-3.5 h-3.5" />}
            {voices && voices.length > 0 ? 'Analyse again' : 'Analyse voices'}
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
