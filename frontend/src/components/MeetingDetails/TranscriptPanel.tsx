"use client";

import { Transcript, TranscriptSegmentData } from '@/types';
import { TranscriptView } from '@/components/TranscriptView';
import { VirtualizedTranscriptView } from '@/components/VirtualizedTranscriptView';
import { TranscriptButtonGroup } from './TranscriptButtonGroup';
import { useMemo, useState } from 'react';
import { TrimSegments } from '@/components/MeetingEdit/TrimSegments'; // Fork: remove parts of a meeting
import { ContinueButton } from '@/components/MeetingEdit/ContinueButton'; // Fork: continue recording a meeting

interface TranscriptPanelProps {
  transcripts: Transcript[];
  customPrompt: string;
  onPromptChange: (value: string) => void;
  onCopyTranscript: () => void;
  onOpenMeetingFolder: () => Promise<void>;
  isRecording: boolean;
  disableAutoScroll?: boolean;

  // Optional pagination props (when using virtualization)
  usePagination?: boolean;
  segments?: TranscriptSegmentData[];
  hasMore?: boolean;
  isLoadingMore?: boolean;
  totalCount?: number;
  loadedCount?: number;
  onLoadMore?: () => void;

  // Retranscription props
  meetingId?: string;
  meetingTitle?: string; // Fork: continue recording a meeting
  meetingFolderPath?: string | null;
  onRefetchTranscripts?: () => Promise<void>;
}

export function TranscriptPanel({
  transcripts,
  customPrompt,
  onPromptChange,
  onCopyTranscript,
  onOpenMeetingFolder,
  isRecording,
  disableAutoScroll = false,
  usePagination = false,
  segments,
  hasMore,
  isLoadingMore,
  totalCount,
  loadedCount,
  onLoadMore,
  meetingId,
  meetingTitle,
  meetingFolderPath,
  onRefetchTranscripts,
}: TranscriptPanelProps) {
  // Convert transcripts to segments if pagination is not used but we want virtualization
  const convertedSegments = useMemo(() => {
    if (usePagination && segments) {
      return segments;
    }
    // Convert transcripts to segments for virtualization
    return transcripts.map(t => ({
      id: t.id,
      timestamp: t.audio_start_time ?? 0,
      endTime: t.audio_end_time,
      text: t.text,
      confidence: t.confidence,
      speaker: t.speaker,
    }));
  }, [transcripts, usePagination, segments]);
  const [trimming, setTrimming] = useState(false); // Fork: remove parts of a meeting

  return (
    <div className="flex h-full min-w-0 w-full bg-background flex-col relative @container">
      {/* Header bar */}
      <div className="px-4 py-3 border-b border-border bg-card/60 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[13.5px] font-medium text-foreground">Transcript</span>
            <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
              {usePagination ? (totalCount ?? convertedSegments.length) : (transcripts?.length || 0)}
            </span>
          </div>
          <TranscriptButtonGroup
            transcriptCount={usePagination ? (totalCount ?? convertedSegments.length) : (transcripts?.length || 0)}
            onCopyTranscript={onCopyTranscript}
            onOpenMeetingFolder={onOpenMeetingFolder}
            meetingId={meetingId}
            meetingFolderPath={meetingFolderPath}
            onRefetchTranscripts={onRefetchTranscripts}
          />
        </div>
        {/* Fork: continue recording or remove parts of a meeting */}
        {!isRecording && meetingId && !trimming && (
          <div className="flex items-center justify-between gap-3 pt-0.5">
            <ContinueButton meetingId={meetingId} meetingTitle={meetingTitle} />
            {convertedSegments.length > 0 && (
              <button
                type="button"
                className="text-xs text-muted-foreground hover:text-foreground transition-colors"
                onClick={() => setTrimming(true)}
              >
                Remove parts…
              </button>
            )}
          </div>
        )}
      </div>

      {/* Fork: segment picker while removing parts */}
      {trimming && meetingId ? (
        <TrimSegments
          meetingId={meetingId}
          segments={convertedSegments}
          hasAudio={!!meetingFolderPath}
          hasMore={hasMore}
          onLoadMore={onLoadMore}
          onClose={() => setTrimming(false)}
          onTrimmed={onRefetchTranscripts}
        />
      ) : (
      /* Transcript content - use virtualized view for better performance */
      <div className="flex-1 overflow-hidden px-2 pb-4">
        <VirtualizedTranscriptView
          segments={convertedSegments}
          isRecording={isRecording}
          isPaused={false}
          isProcessing={false}
          isStopping={false}
          enableStreaming={false}
          showConfidence={true}
          disableAutoScroll={disableAutoScroll}
          hasMore={hasMore}
          isLoadingMore={isLoadingMore}
          totalCount={totalCount}
          loadedCount={loadedCount}
          onLoadMore={onLoadMore}
        />
      </div>
      )}

      {/* Custom prompt input at bottom of transcript section */}
      {!isRecording && convertedSegments.length > 0 && (
        <div className="p-3 border-t border-border bg-card/50">
          <textarea
            placeholder="Add context for summary (participants, goals, key terms)"
            className="w-full px-3 py-2 border border-border rounded-lg text-[13px] bg-background text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring min-h-[72px] resize-y"
            value={customPrompt}
            onChange={(e) => onPromptChange(e.target.value)}
          />
        </div>
      )}
    </div>
  );
}
