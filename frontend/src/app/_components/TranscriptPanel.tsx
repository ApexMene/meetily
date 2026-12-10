import { VirtualizedTranscriptView } from '@/components/VirtualizedTranscriptView';
import { AskTranscriptBar } from '@/components/AskTranscriptBar';
import { PermissionWarning } from '@/components/PermissionWarning';
import { HomeDashboard } from './HomeDashboard';
import { Button } from '@/components/ui/button';
import { Bookmark, Copy, GlobeIcon } from 'lucide-react';
import { useTranscripts } from '@/contexts/TranscriptContext';
import { useConfig } from '@/contexts/ConfigContext';
import { useRecordingState } from '@/contexts/RecordingStateContext';
import { usePermissionCheck } from '@/hooks/usePermissionCheck';
import { ModalType } from '@/hooks/useModalState';
import { useIsLinux } from '@/hooks/usePlatform';
import { useCallback, useEffect, useMemo } from 'react';
import { toast } from 'sonner';
import { clearImportant, hasImportant, replaceWords, tagImportant } from '@/lib/transcriptTags';
import { invoke } from '@tauri-apps/api/core';

interface TranscriptPanelProps {
  isProcessingStop: boolean;
  isStopping: boolean;
  showModal: (name: ModalType, message?: string) => void;
  onStartRecording: () => void;
  isRecordingDisabled: boolean;
}

export function TranscriptPanel({
  isProcessingStop,
  isStopping,
  showModal,
  onStartRecording,
  isRecordingDisabled,
}: TranscriptPanelProps) {
  const { transcripts, transcriptContainerRef, copyTranscript, addTranscript, updateTranscriptText } = useTranscripts();
  const { transcriptModelConfig } = useConfig();
  const { isRecording, isPaused, isStartingRecording } = useRecordingState();
  const { checkPermissions, isChecking, hasSystemAudio, hasMicrophone } = usePermissionCheck();
  const isLinux = useIsLinux();

  const handleAddBookmark = useCallback(() => {
    const last = transcripts[transcripts.length - 1];
    const nowSecs = last?.audio_end_time ?? last?.audio_start_time ?? 0;
    const now = new Date();
    const wall = `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}:${now.getSeconds().toString().padStart(2, '0')}`;
    addTranscript({
      text: '[BOOKMARK] Key moment marked',
      timestamp: wall,
      source: 'Bookmark',
      sequence_id: -Date.now(),
      chunk_start_time: nowSecs,
      is_partial: false,
      confidence: 1.0,
      audio_start_time: nowSecs,
      audio_end_time: nowSecs,
      duration: 0,
    });
    const mins = Math.floor(nowSecs / 60).toString().padStart(2, '0');
    const secs = Math.floor(nowSecs % 60).toString().padStart(2, '0');
    toast.success('Moment bookmarked', { description: `Marked at [${mins}:${secs}]` });
  }, [transcripts, addTranscript]);

  const handleToggleImportant = useCallback((id: string, phrase?: string) => {
    const t = transcripts.find(x => x.id === id);
    if (!t) return;
    if (!phrase && hasImportant(t.text)) {
      updateTranscriptText(id, clearImportant(t.text));
      return;
    }
    updateTranscriptText(id, tagImportant(t.text, phrase));
    toast.success('Tagged as important', { description: 'The summary will give it priority' });
  }, [transcripts, updateTranscriptText]);

  // Fork: fix a word in the live line and teach it, so the next lines come out right.
  const handleCorrect = useCallback((id: string, wrong: string, right: string, line: string) => {
    updateTranscriptText(id, replaceWords(line, wrong, right));
    invoke('glossary_learn', { wrong, right, line })
      .then(() => toast.success(`Learned: ${wrong} → ${right}`, { description: 'Applied to the next lines when the topic matches' }))
      .catch((e) => toast.error('Could not learn the correction', { description: String(e) }));
  }, [updateTranscriptText]);

  // Global Ctrl+M / Cmd+M live bookmark shortcut while recording
  useEffect(() => {
    if (!isRecording) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        handleAddBookmark();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isRecording, handleAddBookmark]);

  const segments = useMemo(() =>
    transcripts.map(t => ({
      id: t.id,
      timestamp: t.audio_start_time ?? 0,
      endTime: t.audio_end_time,
      text: t.text,
      confidence: t.confidence,
      speaker: t.speaker,
      speakerName: t.speaker_name,
    })),
    [transcripts]
  );

  const showLiveSession = isRecording || isProcessingStop || isStopping || segments.length > 0;

  if (!showLiveSession) {
    return (
      <div ref={transcriptContainerRef} className="w-full bg-background flex flex-col overflow-hidden">
        {!isChecking && !isLinux && (
          <div className="flex justify-center px-8 pt-4">
            <PermissionWarning
              hasMicrophone={hasMicrophone}
              hasSystemAudio={hasSystemAudio}
              onRecheck={checkPermissions}
              isRechecking={isChecking}
            />
          </div>
        )}
        <HomeDashboard
          onStartRecording={onStartRecording}
          isStarting={isStartingRecording}
          isDisabled={isRecordingDisabled}
        />
      </div>
    );
  }

  return (
    <div ref={transcriptContainerRef} className="w-full bg-background flex flex-col overflow-y-auto custom-scrollbar">
      {/* Sticky header bar */}
      <div className="sticky top-0 z-10 min-h-12 py-2 px-4 sm:px-6 border-b border-border bg-background/95 backdrop-blur-sm flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className={`w-2 h-2 rounded-full shrink-0 ${isPaused ? 'bg-amber-500' : 'bg-rec'}`} />
          <span className="text-[13.5px] font-medium text-foreground truncate">
            {isPaused ? 'Recording paused' : 'Live transcript'}
          </span>
          {segments.length > 0 && (
            <span className="text-xs font-mono tabular-nums text-muted-foreground shrink-0">
              {segments.length} {segments.length === 1 ? 'segment' : 'segments'}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isRecording && (
            <Button
              variant="outline"
              size="sm"
              className="h-8 px-2.5 text-xs font-medium bg-card border-border hover:bg-raised"
              onClick={handleAddBookmark}
              title="Bookmark key moment (Ctrl+M)"
            >
              <Bookmark className="w-3.5 h-3.5 mr-1.5 text-rec" strokeWidth={1.5} />
              <span>Bookmark</span>
              <kbd className="hidden sm:inline-block ml-1.5 px-1 py-0.5 text-[10px] font-mono text-muted-foreground bg-background border border-border rounded">
                Ctrl M
              </kbd>
            </Button>
          )}
          {transcripts?.length > 0 && (
            <Button
              variant="outline"
              size="sm"
              className="h-8 px-2.5 text-xs font-medium bg-card border-border hover:bg-raised"
              onClick={copyTranscript}
              title="Copy transcript"
            >
              <Copy className="w-3.5 h-3.5 mr-1.5 text-muted-foreground" strokeWidth={1.5} />
              <span>Copy</span>
            </Button>
          )}
          {transcriptModelConfig.provider === "localWhisper" && (
            <Button
              variant="outline"
              size="sm"
              className="h-8 px-2.5 text-xs font-medium bg-card border-border hover:bg-raised"
              onClick={() => showModal('languageSettings')}
              title="Transcription language"
            >
              <GlobeIcon className="w-3.5 h-3.5 mr-1.5 text-muted-foreground" strokeWidth={1.5} />
              <span>Language</span>
            </Button>
          )}
        </div>
      </div>

      {/* Transcript content */}
      <div className="flex-1 px-6 pt-4 pb-28">
        <div className="mx-auto w-full max-w-[740px] space-y-4">
          <AskTranscriptBar segments={segments} mode="live" />
          <VirtualizedTranscriptView
            segments={segments}
            isRecording={isRecording}
            isPaused={isPaused}
            isProcessing={isProcessingStop}
            isStopping={isStopping}
            enableStreaming={isRecording}
            showConfidence={true}
            onToggleImportant={handleToggleImportant}
            onCorrect={handleCorrect}
          />
        </div>
      </div>
    </div>
  );
}
