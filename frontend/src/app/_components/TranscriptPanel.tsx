import { VirtualizedTranscriptView } from '@/components/VirtualizedTranscriptView';
import { PermissionWarning } from '@/components/PermissionWarning';
import { HomeDashboard } from './HomeDashboard';
import { Button } from '@/components/ui/button';
import { Copy, GlobeIcon } from 'lucide-react';
import { useTranscripts } from '@/contexts/TranscriptContext';
import { useConfig } from '@/contexts/ConfigContext';
import { useRecordingState } from '@/contexts/RecordingStateContext';
import { usePermissionCheck } from '@/hooks/usePermissionCheck';
import { ModalType } from '@/hooks/useModalState';
import { useIsLinux } from '@/hooks/usePlatform';
import { useMemo } from 'react';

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
  const { transcripts, transcriptContainerRef, copyTranscript } = useTranscripts();
  const { transcriptModelConfig } = useConfig();
  const { isRecording, isPaused, isStartingRecording } = useRecordingState();
  const { checkPermissions, isChecking, hasSystemAudio, hasMicrophone } = usePermissionCheck();
  const isLinux = useIsLinux();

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
      <div className="sticky top-0 z-10 h-12 px-6 border-b border-border bg-background/95 backdrop-blur-sm flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className={`w-2 h-2 rounded-full shrink-0 ${isPaused ? 'bg-amber-500' : 'bg-rec'}`} />
          <span className="text-[13.5px] font-medium text-foreground truncate">
            {isPaused ? 'Recording paused' : 'Live transcript'}
          </span>
          {segments.length > 0 && (
            <span className="text-xs font-mono tabular-nums text-muted-foreground">
              {segments.length} {segments.length === 1 ? 'segment' : 'segments'}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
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
      <div className="flex-1 px-6 pt-6 pb-28">
        <div className="mx-auto w-full max-w-[740px]">
          <VirtualizedTranscriptView
            segments={segments}
            isRecording={isRecording}
            isPaused={isPaused}
            isProcessing={isProcessingStop}
            isStopping={isStopping}
            enableStreaming={isRecording}
            showConfidence={true}
          />
        </div>
      </div>
    </div>
  );
}
