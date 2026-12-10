'use client';

import React, { useMemo, useState } from 'react';
import { TranscriptSegmentData } from '@/types';
import type { TranscriptNote } from '@/lib/transcriptNotes';
import { speakerLabel } from '@/lib/speakers';

interface MeetingTimelineProps {
  segments: TranscriptSegmentData[];
  notes?: TranscriptNote[];
  duration: number;
  currentTime: number;
  onSeek: (seconds: number) => void;
}

function fmt(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

export const MeetingTimeline: React.FC<MeetingTimelineProps> = ({
  segments,
  notes = [],
  duration,
  currentTime,
  onSeek,
}) => {
  const [hoverInfo, setHoverInfo] = useState<{ pct: number; time: number; label: string; preview: string } | null>(null);

  const totalDuration = useMemo(() => {
    if (duration > 0) return duration;
    const last = segments[segments.length - 1];
    return Math.max(1, (last?.endTime ?? last?.timestamp ?? 0) + 1);
  }, [duration, segments]);

  const bookmarks = useMemo(
    () => segments.filter((s) => s.text.trim().startsWith('[BOOKMARK]')),
    [segments]
  );

  const findSegmentAt = (t: number) =>
    segments.find((s) => s.timestamp <= t + 0.25 && (s.endTime ?? s.timestamp + 3) >= t) ??
    segments.find((s) => s.timestamp >= t);

  const handlePointer = (e: React.MouseEvent<HTMLDivElement>, doSeek: boolean) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const t = pct * totalDuration;
    if (doSeek) {
      onSeek(t);
      return;
    }
    const seg = findSegmentAt(t);
    setHoverInfo({
      pct: pct * 100,
      time: t,
      label: seg ? speakerLabel(seg.speaker, seg.speakerName) : '',
      preview: seg ? seg.text.replace(/\[BOOKMARK\]\s*/i, '').slice(0, 72) : '',
    });
  };

  if (segments.length === 0) return null;

  const playheadPct = Math.max(0, Math.min(100, (currentTime / totalDuration) * 100));

  return (
    <div className="relative pt-1 pb-0.5 select-none">
      {hoverInfo && (
        <div
          style={{ left: `${Math.max(12, Math.min(88, hoverInfo.pct))}%` }}
          className="pointer-events-none absolute -top-11 -translate-x-1/2 z-20 px-2 py-1 rounded bg-popover border border-border shadow-md text-[11px] whitespace-nowrap max-w-[260px] truncate"
        >
          <span className="font-mono text-muted-foreground mr-1.5">{fmt(hoverInfo.time)}</span>
          {hoverInfo.label && <span className="font-medium text-foreground mr-1.5">{hoverInfo.label}:</span>}
          <span className="text-muted-foreground">{hoverInfo.preview}</span>
        </div>
      )}

      <div
        role="slider"
        aria-label="Meeting audio timeline"
        aria-valuemin={0}
        aria-valuemax={Math.round(totalDuration)}
        aria-valuenow={Math.round(currentTime)}
        tabIndex={0}
        onClick={(e) => handlePointer(e, true)}
        onMouseMove={(e) => handlePointer(e, false)}
        onMouseLeave={() => setHoverInfo(null)}
        className="relative h-5 w-full rounded bg-background border border-border overflow-hidden cursor-pointer"
      >
        {/* Speaker activity blocks */}
        {segments.map((seg) => {
          const startPct = Math.max(0, Math.min(100, (seg.timestamp / totalDuration) * 100));
          const endSec = seg.endTime && seg.endTime > seg.timestamp ? seg.endTime : seg.timestamp + 2;
          const widthPct = Math.max(0.6, Math.min(100 - startPct, ((endSec - seg.timestamp) / totalDuration) * 100));
          const color =
            seg.speaker === 'mic'
              ? 'bg-rec/55'
              : seg.speaker === 'both'
                ? 'bg-amber-500/55'
                : 'bg-sky-500/45';
          return (
            <span
              key={seg.id}
              style={{ left: `${startPct}%`, width: `${widthPct}%` }}
              className={`absolute top-1.5 bottom-1.5 rounded-[1px] ${color}`}
            />
          );
        })}

        {/* Bookmark pins */}
        {bookmarks.map((bm) => {
          const pct = Math.max(0, Math.min(100, (bm.timestamp / totalDuration) * 100));
          return (
            <span
              key={`bm-${bm.id}`}
              style={{ left: `${pct}%` }}
              title={`Bookmark at ${fmt(bm.timestamp)}`}
              className="absolute top-0 bottom-0 w-[2px] bg-rec z-10"
            />
          );
        })}

        {/* Contextual note pins */}
        {notes.map((n) => {
          const pct = Math.max(0, Math.min(100, (n.timestamp / totalDuration) * 100));
          return (
            <span
              key={`note-${n.id}`}
              style={{ left: `${pct}%` }}
              title={`Note (${fmt(n.timestamp)}): ${n.text}`}
              className="absolute top-0 bottom-0 w-[2.5px] bg-amber-400 z-10"
            />
          );
        })}

        {/* Live playhead */}
        <span
          style={{ left: `${playheadPct}%` }}
          className="absolute top-0 bottom-0 w-[2px] bg-foreground z-20 pointer-events-none"
        />
      </div>
    </div>
  );
};
