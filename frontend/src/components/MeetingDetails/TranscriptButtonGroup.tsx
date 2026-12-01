"use client";

import { useState, useCallback } from 'react';
import { Button } from '@/components/ui/button';
import { ButtonGroup } from '@/components/ui/button-group';
import { Copy, FolderOpen, RefreshCw } from 'lucide-react';
import Analytics from '@/lib/analytics';
import { RetranscribeDialog } from './RetranscribeDialog';
import { useConfig } from '@/contexts/ConfigContext';


interface TranscriptButtonGroupProps {
  transcriptCount: number;
  onCopyTranscript: () => void;
  onOpenMeetingFolder: () => Promise<void>;
  meetingId?: string;
  meetingFolderPath?: string | null;
  onRefetchTranscripts?: () => Promise<void>;
}


export function TranscriptButtonGroup({
  transcriptCount,
  onCopyTranscript,
  onOpenMeetingFolder,
  meetingId,
  meetingFolderPath,
  onRefetchTranscripts,
}: TranscriptButtonGroupProps) {
  const { betaFeatures } = useConfig();
  const [showRetranscribeDialog, setShowRetranscribeDialog] = useState(false);

  const handleRetranscribeComplete = useCallback(async () => {
    // Refetch transcripts to show the updated data
    if (onRefetchTranscripts) {
      await onRefetchTranscripts();
    }
  }, [onRefetchTranscripts]);

  return (
    <div className="flex items-center gap-1.5">
      <ButtonGroup>
        <Button
          variant="outline"
          size="sm"
          className="h-8 px-2.5 text-xs font-medium bg-background border-border text-foreground/85 hover:bg-raised hover:text-foreground"
          onClick={() => {
            Analytics.trackButtonClick('copy_transcript', 'meeting_details');
            onCopyTranscript();
          }}
          disabled={transcriptCount === 0}
          title={transcriptCount === 0 ? 'No transcript available' : 'Copy transcript'}
        >
          <Copy className="w-3.5 h-3.5 text-muted-foreground" strokeWidth={1.5} />
          <span className="hidden @[22rem]:inline ml-1.5">Copy</span>
        </Button>

        <Button
          size="sm"
          variant="outline"
          className="h-8 px-2.5 text-xs font-medium bg-background border-border text-foreground/85 hover:bg-raised hover:text-foreground"
          onClick={() => {
            Analytics.trackButtonClick('open_recording_folder', 'meeting_details');
            onOpenMeetingFolder();
          }}
          title="Open recording folder"
        >
          <FolderOpen className="w-3.5 h-3.5 text-muted-foreground" strokeWidth={1.5} />
          <span className="hidden @[22rem]:inline ml-1.5">Audio</span>
        </Button>

        {betaFeatures.importAndRetranscribe && meetingId && meetingFolderPath && (
          <Button
            size="sm"
            variant="outline"
            className="h-8 px-2.5 text-xs font-medium bg-background border-border text-foreground/85 hover:bg-raised hover:text-foreground"
            onClick={() => {
              Analytics.trackButtonClick('enhance_transcript', 'meeting_details');
              setShowRetranscribeDialog(true);
            }}
            title="Retranscribe to enhance recorded audio"
          >
            <RefreshCw className="w-3.5 h-3.5 text-muted-foreground" strokeWidth={1.5} />
            <span className="hidden @[22rem]:inline ml-1.5">Enhance</span>
          </Button>
        )}
      </ButtonGroup>

      {betaFeatures.importAndRetranscribe && meetingId && meetingFolderPath && (
        <RetranscribeDialog
          open={showRetranscribeDialog}
          onOpenChange={setShowRetranscribeDialog}
          meetingId={meetingId}
          meetingFolderPath={meetingFolderPath}
          onComplete={handleRetranscribeComplete}
        />
      )}
    </div>
  );
}
