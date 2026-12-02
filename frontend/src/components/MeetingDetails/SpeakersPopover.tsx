'use client';

// Fork: the remote voices of a saved meeting (voiceprint groups). Name one once and Meetily
// recognises that person in the next meetings, live and after the meeting.

import { useCallback, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import { Loader2, ScanSearch } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

interface Voice { id: number; label: string; name?: string | null; seconds: number }

const fmt = (s: number) => {
  const m = Math.floor(s / 60);
  return m > 0 ? `${m}m ${Math.round(s % 60)}s` : `${Math.round(s)}s`;
};

export function SpeakersPopover({ meetingId, onChanged }: { meetingId: string; onChanged?: () => Promise<void> | void }) {
  const [open, setOpen] = useState(false);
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

  const save = async (v: Voice) => {
    const name = (drafts[v.id] ?? '').trim();
    if (!name || name === (v.name ?? '')) return;
    try {
      await invoke('voiceprint_name_cluster', { meetingId, group: v.id, name });
      setVoices((list) => list?.map((x) => (x.id === v.id ? { ...x, name } : x)) ?? null);
      await onChanged?.();
      toast.success(`${v.label} is now ${name}`, { description: 'Recognised in the next meetings too' });
    } catch (e) {
      toast.error('Could not save the name', { description: String(e) });
    }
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
          <div className="text-xs text-muted-foreground mt-0.5">Name a voice once; Meetily recognises it in the next meetings. Same name on two voices merges them.</div>
        </div>
        <div className="max-h-[300px] overflow-y-auto px-2 py-2">
          {voices === null ? (
            <div className="flex justify-center py-6"><Loader2 className="w-4 h-4 animate-spin text-muted-foreground" /></div>
          ) : voices.length === 0 ? (
            <div className="px-2 py-4 text-xs text-muted-foreground">No voices found yet for this meeting.</div>
          ) : (
            voices.map((v) => (
              <div key={v.id} className="flex items-center gap-2 px-2 h-10">
                <span className="w-16 shrink-0 text-xs text-muted-foreground truncate">{v.label}</span>
                <input
                  value={drafts[v.id] ?? ''}
                  onChange={(e) => setDrafts((d) => ({ ...d, [v.id]: e.target.value }))}
                  onBlur={() => save(v)}
                  onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                  placeholder="Name Surname"
                  spellCheck={false}
                  className="flex-1 min-w-0 h-7 rounded-md border border-border bg-background px-2 text-[13px] text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-1 focus:ring-ring"
                />
                <span className="w-14 shrink-0 text-right font-mono text-[11px] tabular-nums text-muted-foreground">{fmt(v.seconds)}</span>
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
