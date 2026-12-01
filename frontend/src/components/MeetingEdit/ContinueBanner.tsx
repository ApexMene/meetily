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
    <div className="flex items-center justify-between gap-3 px-6 py-2 text-xs bg-rec/10 text-foreground border-b border-rec/20">
      <span className="flex items-center gap-2 truncate">
        <span className="w-1.5 h-1.5 rounded-full bg-rec shrink-0" aria-hidden="true" />
        <span className="truncate">
          Continuing <span className="font-medium">{target.title}</span> — new transcript and audio will be appended on stop
        </span>
      </span>
      <button
        type="button"
        className="shrink-0 font-medium text-muted-foreground hover:text-foreground underline underline-offset-2 transition-colors"
        onClick={() => clearContinueTarget()}
        title="Detach from the previous meeting and save this recording as a new meeting instead"
      >
        Save as new instead
      </button>
    </div>
  );
}
