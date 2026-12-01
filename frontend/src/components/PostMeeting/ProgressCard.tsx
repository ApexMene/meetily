'use client';

// Fork: after-meeting progress in the sidebar (src-tauri/src/post_meeting/progress.rs).
// Shows the step running now, the minute of the recording it reached and the time left.

import React, { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';

type Step = 'preparing' | 'transcribing' | 'secondOpinion' | 'cleanup' | 'recap';

interface Progress {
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

interface Status {
  current: Progress | null;
  steps: Step[];
  queued: number;
  recording: boolean;
}

const LABELS: Record<Step, string> = {
  preparing: 'Preparing audio',
  transcribing: 'Main model',
  secondOpinion: 'Second model',
  cleanup: 'Merge and clean-up',
  recap: 'Recap in Notion',
};

const POLL_MS = 3000;

function minutes(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
}

/** Time left in the current step, from the pace so far. Null until there is enough to measure. */
function timeLeft(p: Progress): string | null {
  if (p.total <= 0 || p.done < 2) return null;
  const elapsed = (Date.now() - new Date(p.stepStarted).getTime()) / 1000;
  const left = (elapsed / p.done) * (p.total - p.done);
  if (!isFinite(left) || left < 0) return null;
  return left < 60 ? 'under a minute left' : `about ${Math.round(left / 60)} min left`;
}

/** Model names can be long folder names: keep the readable part. */
function shortModel(model: string | null): string | null {
  if (!model) return null;
  return model.replace(/^custom-/, '').replace(/^parakeet:/, '');
}

export function ProgressCard() {
  const [status, setStatus] = useState<Status | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () =>
      invoke<Status>('post_meeting_progress').then(
        (s) => alive && setStatus(s),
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
  const where =
    p.audioSeconds != null && p.audioTotalSeconds
      ? `${minutes(p.audioSeconds)} / ${minutes(p.audioTotalSeconds)}`
      : p.total > 0
        ? `${p.done} / ${p.total}`
        : null;
  const left = timeLeft(p);
  const steps = status.steps.length ? status.steps : [p.step];
  const index = steps.indexOf(p.step === 'preparing' ? 'transcribing' : p.step);
  const others = status.queued - 1;

  return (
    <button
      onClick={open}
      title="Open post-meeting jobs"
      className="w-full mb-1.5 px-2.5 py-2 text-left rounded-lg border border-border bg-card hover:bg-raised/70 transition-colors"
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs font-medium text-foreground truncate">{LABELS[p.step]}</span>
        {index >= 0 && (
          <span className="text-[10.5px] font-mono text-muted-foreground tabular-nums flex-shrink-0">
            {index + 1}/{steps.length}
          </span>
        )}
      </div>
      {shortModel(p.model) && (
        <div className="text-[11px] font-mono text-muted-foreground truncate mt-0.5" title={p.model ?? undefined}>
          {shortModel(p.model)}
        </div>
      )}
      <div className="mt-2 h-1 rounded-full bg-raised overflow-hidden">
        {fraction != null ? (
          <div className="h-full bg-foreground transition-[width] duration-500" style={{ width: `${Math.max(4, fraction * 100)}%` }} />
        ) : (
          <div className="h-full w-1/3 bg-foreground/60" />
        )}
      </div>
      <div className="mt-1.5 flex justify-between gap-2 text-[10.5px] font-mono text-muted-foreground tabular-nums">
        <span>{where ?? 'working'}</span>
        {left && <span>{left}</span>}
      </div>
      {others > 0 && <div className="mt-1 text-[10.5px] text-muted-foreground">+{others} queued</div>}
    </button>
  );
}
