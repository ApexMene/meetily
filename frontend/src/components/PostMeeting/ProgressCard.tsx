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
      <button onClick={open} className="w-full mb-2 px-3 py-2 text-left rounded-lg border border-gray-200 bg-gray-50 hover:bg-gray-100 transition-colors">
        <div className="text-xs font-medium text-gray-700">After the meeting</div>
        <div className="text-xs text-gray-500 mt-0.5">
          {status.queued} {status.queued === 1 ? 'meeting' : 'meetings'} waiting
          {status.recording ? ' · starts when the recording ends' : ''}
        </div>
      </button>
    );
  }

  const fraction = p.total > 0 ? Math.min(1, p.done / p.total) : null;
  const where =
    p.audioSeconds != null && p.audioTotalSeconds
      ? `${minutes(p.audioSeconds)} of ${minutes(p.audioTotalSeconds)}`
      : p.total > 0
        ? `${p.done} of ${p.total}`
        : null;
  const left = timeLeft(p);
  const steps = status.steps.length ? status.steps : [p.step];
  const index = steps.indexOf(p.step === 'preparing' ? 'transcribing' : p.step);
  const others = status.queued - 1;

  return (
    <button
      onClick={open}
      title="Open the after-the-meeting window"
      className="w-full mb-2 px-3 py-2 text-left rounded-lg border border-gray-200 bg-gray-50 hover:bg-gray-100 transition-colors"
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs font-medium text-gray-800 truncate">{LABELS[p.step]}</span>
        {index >= 0 && (
          <span className="text-[11px] text-gray-500 tabular-nums flex-shrink-0">
            step {index + 1} of {steps.length}
          </span>
        )}
      </div>
      {shortModel(p.model) && (
        <div className="text-[11px] text-gray-500 truncate" title={p.model ?? undefined}>
          {shortModel(p.model)}
        </div>
      )}
      <div className="mt-2 h-1 rounded-full bg-gray-200 overflow-hidden">
        {fraction != null ? (
          <div className="h-full bg-blue-600 transition-[width] duration-500" style={{ width: `${Math.max(2, fraction * 100)}%` }} />
        ) : (
          <div className="h-full w-1/3 bg-blue-600/60 animate-pulse" />
        )}
      </div>
      <div className="mt-1.5 flex justify-between gap-2 text-[11px] text-gray-500 tabular-nums">
        <span>{where ?? 'working'}</span>
        {left && <span>{left}</span>}
      </div>
      {others > 0 && <div className="mt-1 text-[11px] text-gray-500">then {others} more {others === 1 ? 'meeting' : 'meetings'}</div>}
    </button>
  );
}
