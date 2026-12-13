'use client';

// Fork: post-meeting state machine & multi-stage progress in the sidebar
// (src-tauri/src/post_meeting/progress.rs). Supports single/dual transcription display
// and 1-click "Skip -> Haiku" to jump straight to Haiku cleanup + Notion recap.

import React, { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Check, SkipForward } from 'lucide-react';
import { toast } from 'sonner';

export type PostMeetingStep = 'preparing' | 'transcribing' | 'secondOpinion' | 'cleanup' | 'recap';
type Step = PostMeetingStep;

export interface PostMeetingProgress {
  meetingId: string;
  step: Step;
  model: string | null;
  done: number;
  total: number;
  audioSeconds: number | null;
  audioTotalSeconds: number | null;
  stepStarted: string;
  jobStarted: string;
}
type Progress = PostMeetingProgress;

export interface PostMeetingStatus {
  current: Progress | null;
  steps: Step[];
  queued: number;
  recording: boolean;
}
type Status = PostMeetingStatus;

const LABELS: Record<Step, string> = {
  preparing: 'Preparing audio',
  transcribing: 'Main model',
  secondOpinion: 'Second model',
  cleanup: 'Haiku clean-up',
  recap: 'Recap in Notion',
};

const SHORT_LABELS: Record<Step, string> = {
  preparing: 'Prep',
  transcribing: '1. Main',
  secondOpinion: '2. Dual',
  cleanup: 'Haiku',
  recap: 'Notion',
};

const POLL_MS = 2500;

function minutes(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
}

function timeLeft(p: Progress): string | null {
  if (p.total <= 0 || p.done < 2) return null;
  const elapsed = (Date.now() - new Date(p.stepStarted).getTime()) / 1000;
  const left = (elapsed / p.done) * (p.total - p.done);
  if (!isFinite(left) || left < 0) return null;
  return left < 60 ? '<1m left' : `~${Math.round(left / 60)}m left`;
}

function shortModel(model: string | null): string | null {
  if (!model) return null;
  return model.replace(/^custom-/, '').replace(/^parakeet:/, '');
}

export function usePostMeetingProgress(): PostMeetingProgress | null {
  const [current, setCurrent] = useState<PostMeetingProgress | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () =>
      invoke<Status>('post_meeting_progress').then(
        (s) => alive && setCurrent(s?.current ?? null),
        () => alive && setCurrent(null),
      );
    load();
    const timer = setInterval(load, POLL_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);
  return current;
}

export function formatMeetingProgressBadge(p: PostMeetingProgress): { label: string; title: string; isSecond: boolean } {
  const pct = p.total > 0 ? Math.min(100, Math.round((p.done / p.total) * 100)) : null;
  const model = shortModel(p.model);
  const left = timeLeft(p);
  const label =
    p.step === 'secondOpinion'
      ? pct != null ? `2nd ${pct}%` : '2nd…'
      : p.step === 'transcribing'
        ? pct != null ? `1st ${pct}%` : '1st…'
        : p.step === 'preparing'
          ? 'Prep…'
          : p.step === 'cleanup'
            ? 'Haiku…'
            : 'Notion…';
  const title = [LABELS[p.step], model, pct != null ? `${pct}%` : null, left].filter(Boolean).join(' · ');
  return { label, title, isSecond: p.step === 'secondOpinion' };
}

export function ProgressCard() {
  const [status, setStatus] = useState<Status | null>(null);
  const [skipping, setSkipping] = useState(false);

  useEffect(() => {
    let alive = true;
    const load = () =>
      invoke<Status>('post_meeting_progress').then(
        (s) => {
          if (!alive) return;
          setStatus(s);
          if (!s.current || (s.current.step !== 'preparing' && s.current.step !== 'transcribing' && s.current.step !== 'secondOpinion')) {
            setSkipping(false);
          }
        },
        () => alive && setStatus(null),
      );
    load();
    const timer = setInterval(load, POLL_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  if (!status || (!status.current && status.queued === 0)) return null;
  const p = status.current;
  const open = () => invoke('post_meeting_open_jobs').catch(() => undefined);

  if (!p) {
    return (
      <button onClick={open} className="w-full mb-1.5 px-2.5 py-2 text-left rounded-lg border border-border bg-card hover:bg-raised/70 transition-colors">
        <div className="text-xs font-medium text-foreground">Post-meeting queue</div>
        <div className="text-[11px] text-muted-foreground mt-0.5 font-mono tabular-nums">
          {status.queued} {status.queued === 1 ? 'meeting' : 'meetings'} waiting
          {status.recording ? ' · after stop' : ''}
        </div>
      </button>
    );
  }

  const fraction = p.total > 0 ? Math.min(1, p.done / p.total) : null;
  const pct = fraction != null ? Math.round(fraction * 100) : null;
  const where =
    p.audioSeconds != null && p.audioTotalSeconds
      ? `${minutes(p.audioSeconds)} / ${minutes(p.audioTotalSeconds)}`
      : p.total > 0
        ? `${p.done} / ${p.total}`
        : null;
  const left = timeLeft(p);
  const steps = status.steps.length ? status.steps : [p.step];
  const currentStepKey: Step = p.step === 'preparing' ? 'transcribing' : p.step;
  const index = steps.indexOf(currentStepKey);
  const others = status.queued - 1;
  const isDual = steps.includes('secondOpinion');
  const canSkipToHaiku = p.step === 'preparing' || p.step === 'transcribing' || p.step === 'secondOpinion';

  const handleSkip = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (skipping) return;
    setSkipping(true);
    try {
      await invoke('post_meeting_skip_to_cleanup');
      toast.info('Skipping re-transcription → Haiku & Notion');
    } catch (err) {
      setSkipping(false);
      toast.error('Could not skip step', { description: String(err) });
    }
  };

  return (
    <div
      onClick={open}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') open(); }}
      title="Open post-meeting jobs"
      className="w-full mb-1.5 px-2.5 py-2 text-left rounded-lg border border-border bg-card hover:bg-raised/70 transition-colors cursor-pointer"
    >
      {/* Header: Current state + Dual/Single badge + Step counter */}
      <div className="flex items-center justify-between gap-1.5">
        <span className="text-xs font-medium text-foreground truncate">{LABELS[p.step]}</span>
        <div className="flex items-center gap-1 flex-shrink-0">
          <span className="px-1 py-0 text-[9.5px] font-mono rounded bg-raised text-muted-foreground border border-border">
            {isDual ? '2x' : '1x'}
          </span>
          {index >= 0 && (
            <span className="text-[10.5px] font-mono text-muted-foreground tabular-nums">
              {index + 1}/{steps.length}
            </span>
          )}
        </div>
      </div>

      {/* State-machine visual stepper */}
      <div className="flex items-center gap-1 mt-1.5">
        {steps.map((s, i) => {
          const done = index > i;
          const active = index === i;
          return (
            <div
              key={s}
              className={`flex-1 flex items-center justify-center gap-0.5 px-1 py-0.5 rounded text-[9.5px] font-medium truncate border ${
                done
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/25'
                  : active
                    ? 'bg-primary/15 text-foreground border-foreground/30'
                    : 'bg-background/60 text-muted-foreground/70 border-border'
              }`}
              title={LABELS[s]}
            >
              {done && <Check className="w-2.5 h-2.5 shrink-0" strokeWidth={2.5} />}
              <span className="truncate">{SHORT_LABELS[s]}</span>
            </div>
          );
        })}
      </div>

      {shortModel(p.model) && (
        <div className="text-[10.5px] font-mono text-muted-foreground truncate mt-1" title={p.model ?? undefined}>
          {shortModel(p.model)}
        </div>
      )}

      {/* Progress bar */}
      <div className="mt-1.5 h-1.5 w-full rounded-full bg-raised overflow-hidden">
        {fraction != null ? (
          <div
            className="h-full bg-foreground transition-[width] duration-300"
            style={{ width: `${Math.max(4, Math.round(fraction * 100))}%` }}
          />
        ) : (
          <div className="h-full w-1/3 bg-foreground/70 animate-pulse rounded-full" />
        )}
      </div>

      {/* Footer: metrics + Skip -> Haiku button */}
      <div className="flex items-center justify-between gap-1.5 mt-1.5">
        <span className="text-[10.5px] font-mono tabular-nums text-muted-foreground truncate">
          {pct != null ? `${pct}%` : ''}
          {where ? `${pct != null ? ' · ' : ''}${where}` : ''}
          {left ? ` · ${left}` : ''}
          {others > 0 ? ` · +${others}` : ''}
        </span>
        {canSkipToHaiku && (
          <button
            type="button"
            disabled={skipping}
            onClick={handleSkip}
            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-medium bg-background border border-border text-foreground hover:bg-raised disabled:opacity-50 shrink-0 transition-colors"
            title="Salta trascrizione locale e passa subito a pulizia Haiku + Notion"
          >
            <SkipForward className="w-2.5 h-2.5" strokeWidth={2} />
            <span>{skipping ? 'Skipping…' : 'Skip → Haiku'}</span>
          </button>
        )}
      </div>
    </div>
  );
}
