'use client';

import React, { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { CornerDownLeft, Loader2, Sparkles, History, X } from 'lucide-react';
import { TranscriptSegmentData } from '@/types';
import { speakerLabel } from '@/lib/speakers';

interface AskTranscriptBarProps {
  segments: TranscriptSegmentData[];
  mode: 'live' | 'post';
}

function fmt(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60).toString().padStart(2, '0')}:${(s % 60).toString().padStart(2, '0')}`;
}

function serializeSegments(segments: TranscriptSegmentData[], onlyLastSeconds?: number): string {
  let slice = segments;
  if (onlyLastSeconds && segments.length > 0) {
    const lastTs = segments[segments.length - 1].timestamp;
    const cutoff = Math.max(0, lastTs - onlyLastSeconds);
    const recent = segments.filter((s) => s.timestamp >= cutoff);
    slice = recent.length > 0 ? recent : segments.slice(-15);
  }
  return slice
    .map((s) => `[${fmt(s.timestamp)}] ${speakerLabel(s.speaker, s.speakerName)}: ${s.text}`)
    .join('\n');
}

export const AskTranscriptBar: React.FC<AskTranscriptBarProps> = ({ segments, mode }) => {
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [answer, setAnswer] = useState<string | null>(null);
  const [meta, setMeta] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const runAsk = async (q: string, onlyLastSeconds?: number) => {
    if (!q.trim() || loading || segments.length === 0) return;
    setLoading(true);
    setError(null);
    try {
      const ctx = serializeSegments(segments, onlyLastSeconds);
      const res = await invoke<{ answer: string; provider: string; model: string }>('api_ask_transcript', {
        question: q.trim(),
        transcriptContext: ctx,
      });
      setAnswer(res.answer);
      setMeta(`${res.provider} · ${res.model}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  if (segments.length === 0) return null;

  return (
    <div className="rounded-md border border-border bg-card/80 overflow-hidden">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void runAsk(question);
        }}
        className="flex items-center gap-1.5 px-2.5 h-8"
      >
        <Sparkles className="w-3.5 h-3.5 text-muted-foreground shrink-0" strokeWidth={1.6} />
        <input
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={mode === 'live' ? 'Ask AI on live transcript…' : 'Ask AI about this meeting…'}
          disabled={loading}
          className="flex-1 bg-transparent text-xs text-foreground placeholder:text-muted-foreground/70 focus:outline-none min-w-0"
        />
        {mode === 'live' && (
          <button
            type="button"
            disabled={loading}
            onClick={() => {
              const q = 'Riassumi in 3 bullet sintetici cosa è stato detto negli ultimi 3 minuti.';
              setQuestion(q);
              void runAsk(q, 180);
            }}
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10.5px] font-medium border border-border bg-background text-muted-foreground hover:text-foreground hover:bg-raised disabled:opacity-40 shrink-0 transition-colors"
            title="Riassunto flash ultimi 3 minuti"
          >
            <History className="w-3 h-3" strokeWidth={1.6} />
            <span>Catch-up 3m</span>
          </button>
        )}
        {(answer || error) && !loading && (
          <button
            type="button"
            onClick={() => { setAnswer(null); setError(null); setMeta(null); }}
            className="p-0.5 rounded text-muted-foreground hover:text-foreground"
            title="Close AI answer"
          >
            <X className="w-3 h-3" strokeWidth={1.5} />
          </button>
        )}
        <button
          type="submit"
          disabled={loading || !question.trim()}
          className="inline-flex items-center justify-center w-6 h-6 rounded border border-border bg-background text-foreground/85 hover:bg-raised disabled:opacity-40 shrink-0"
          title="Ask AI"
        >
          {loading ? <Loader2 className="w-3 h-3 animate-spin" /> : <CornerDownLeft className="w-3 h-3" />}
        </button>
      </form>

      {(answer || error) && (
        <div className="px-3 py-2 border-t border-border bg-background/70 text-xs">
          {error ? (
            <p className="text-destructive">{error}</p>
          ) : (
            <div className="space-y-1">
              <p className="text-foreground whitespace-pre-wrap leading-relaxed">{answer}</p>
              {meta && <div className="text-[10px] font-mono text-muted-foreground">{meta}</div>}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
