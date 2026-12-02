'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { invoke } from '@tauri-apps/api/core';
import { ArrowUpRight, CornerDownLeft, Loader2, MessageSquare, X } from 'lucide-react';
import { useSidebar } from '@/components/Sidebar/SidebarProvider';

interface AskCitation {
  meeting_id: string;
  meeting_title: string;
  timestamp_secs: number;
  timestamp_label: string;
  speaker?: string | null;
  snippet: string;
}

interface AskMeetingsResponse {
  answer: string;
  citations: AskCitation[];
  provider: string;
  model: string;
}

export function AskMeetingsCard() {
  const router = useRouter();
  const { setCurrentMeeting } = useSidebar();
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AskMeetingsResponse | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = question.trim();
    if (!q || loading) return;

    setLoading(true);
    setError(null);
    try {
      const res = await invoke<AskMeetingsResponse>('api_ask_meetings', { question: q });
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const openCitation = (c: AskCitation) => {
    setCurrentMeeting({ id: c.meeting_id, title: c.meeting_title });
    const secs = Math.max(0, Math.floor(c.timestamp_secs));
    router.push(`/meeting-details?id=${encodeURIComponent(c.meeting_id)}&t=${secs}`);
  };

  return (
    <div className="rounded-lg border border-border bg-card overflow-hidden">
      <form onSubmit={handleSubmit} className="flex items-center gap-2.5 px-4 h-11">
        <MessageSquare className="w-4 h-4 text-muted-foreground shrink-0" strokeWidth={1.5} />
        <input
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask across all your meetings (e.g. what did we decide about deploy with Alessandro?)"
          className="flex-1 bg-transparent text-[13px] text-foreground placeholder:text-muted-foreground/75 focus:outline-none min-w-0"
          disabled={loading}
        />
        {result && !loading && (
          <button
            type="button"
            onClick={() => {
              setResult(null);
              setError(null);
              setQuestion('');
            }}
            className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-raised transition-colors shrink-0"
            title="Clear answer"
          >
            <X className="w-3.5 h-3.5" strokeWidth={1.5} />
          </button>
        )}
        <button
          type="submit"
          disabled={loading || !question.trim()}
          className="h-7 px-2.5 inline-flex items-center gap-1.5 rounded-md border border-border bg-background text-xs font-medium text-foreground/85 hover:text-foreground hover:bg-raised disabled:opacity-40 active:scale-[0.98] transition-[color,background-color,border-color,opacity,transform] shrink-0"
        >
          {loading ? (
            <>
              <Loader2 className="w-3 h-3 animate-spin text-muted-foreground" strokeWidth={1.75} />
              <span>Thinking</span>
            </>
          ) : (
            <>
              <span>Ask</span>
              <CornerDownLeft className="w-3 h-3 text-muted-foreground" strokeWidth={1.5} />
            </>
          )}
        </button>
      </form>

      {error && (
        <div className="px-4 py-3 border-t border-border bg-background/40 text-xs text-muted-foreground">
          {error}
        </div>
      )}

      {result && (
        <div className="px-4 py-3.5 border-t border-border bg-background/40 space-y-3">
          <div className="text-[13.5px] leading-relaxed text-foreground whitespace-pre-wrap">
            {result.answer}
          </div>

          {result.citations.length > 0 && (
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                <span>Sources</span>
                <span className="font-mono text-[10.5px]">
                  {result.provider} / {result.model}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {result.citations.map((c, idx) => (
                  <button
                    key={`${c.meeting_id}-${c.timestamp_secs}-${idx}`}
                    type="button"
                    onClick={() => openCitation(c)}
                    title={c.snippet}
                    className="group inline-flex items-center gap-1.5 max-w-[280px] h-7 px-2.5 rounded-md border border-border bg-card hover:bg-raised text-xs text-foreground/85 hover:text-foreground active:scale-[0.98] transition-[color,background-color,border-color,opacity,transform]"
                  >
                    <span className="font-mono text-[10.5px] tabular-nums text-muted-foreground shrink-0">
                      [{c.timestamp_label}]
                    </span>
                    <span className="truncate">{c.meeting_title}</span>
                    <ArrowUpRight className="w-3 h-3 text-muted-foreground group-hover:text-foreground shrink-0" strokeWidth={1.5} />
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
