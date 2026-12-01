"use client";

// Fork: bar shown over the meeting list while meetings are Ctrl/Cmd+clicked for merging.

import { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';

interface MergeBarProps {
  selection: string[];
  onCancel: () => void;
  /** Called with the id of the new meeting. */
  onMerged: (meetingId: string) => Promise<void> | void;
}

export function MergeBar({ selection, onCancel, onMerged }: MergeBarProps) {
  const [merging, setMerging] = useState(false);

  const merge = async () => {
    setMerging(true);
    try {
      const meetingId = await invoke<string>('meeting_edit_merge', { meetingIds: selection });
      toast.success('Meetings merged', { description: 'The original meetings are unchanged' });
      await onMerged(meetingId);
    } catch (error) {
      toast.error('Could not merge the meetings', { description: String(error) });
    } finally {
      setMerging(false);
    }
  };

  return (
    <div className="flex items-center gap-3 my-1 px-2.5 py-2 text-xs text-muted-foreground bg-card border border-border rounded-lg">
      <span className="flex-1 font-mono tabular-nums text-foreground">{selection.length} selected</span>
      <button className="text-muted-foreground hover:text-foreground transition-colors" onClick={onCancel} disabled={merging}>
        Cancel
      </button>
      <button
        className="font-medium text-foreground hover:opacity-80 disabled:text-muted-foreground transition-opacity"
        disabled={selection.length < 2 || merging}
        title={selection.length < 2 ? 'Ctrl+click at least two meetings' : undefined}
        onClick={merge}
      >
        {merging ? 'Merging…' : 'Merge'}
      </button>
    </div>
  );
}
