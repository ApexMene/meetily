"use client";

// Fork: subtle banner shown on the Home recording page while continuing an existing meeting.

import { useEffect, useState } from 'react';
import {
  CONTINUE_TARGET_EVENT,
  ContinueTarget,
  clearContinueTarget,
  getContinueTarget,
} from './continueRecording';

export function ContinueBanner() {
  const [target, setTarget] = useState<ContinueTarget | null>(() => getContinueTarget());

  useEffect(() => {
    const sync = () => setTarget(getContinueTarget());
    sync();
    window.addEventListener(CONTINUE_TARGET_EVENT, sync);
    return () => window.removeEventListener(CONTINUE_TARGET_EVENT, sync);
  }, []);

  if (!target) return null;

  return (
    <div className="flex items-center justify-between gap-3 px-4 py-2 text-xs bg-blue-50 text-blue-900 border-b border-blue-200">
      <span className="truncate">
        Continuing <strong className="font-semibold">{target.title}</strong> — new transcript and audio will be appended when you stop.
      </span>
      <button
        type="button"
        className="shrink-0 font-medium text-blue-700 hover:text-blue-900 underline"
        onClick={() => clearContinueTarget()}
        title="Detach from the previous meeting and save this recording as a new meeting instead"
      >
        Save as new instead
      </button>
    </div>
  );
}
