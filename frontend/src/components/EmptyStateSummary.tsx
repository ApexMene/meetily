'use client';

import { FileText } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';

interface EmptyStateSummaryProps {
  onGenerate: () => void;
  hasModel: boolean;
  isGenerating?: boolean;
  error?: string | null;
}

export function EmptyStateSummary({
  onGenerate,
  hasModel,
  isGenerating = false,
  error = null,
}: EmptyStateSummaryProps) {
  return (
    <div className="flex flex-col items-center justify-center h-full p-8 text-center">
      <div className="w-10 h-10 rounded-lg bg-raised border border-border flex items-center justify-center mb-4">
        <FileText className="w-5 h-5 text-muted-foreground" strokeWidth={1.5} />
      </div>
      <h3 className="text-sm font-medium text-foreground mb-1">
        No summary yet
      </h3>
      <p className="text-xs text-muted-foreground mb-5 max-w-xs leading-relaxed">
        Generate structured notes, decisions, and action items from this transcript.
      </p>

      {error && (
        <p role="alert" className="mb-4 max-w-md rounded-md bg-rec/10 border border-rec/20 px-3 py-2 text-xs text-rec">
          {error}
        </p>
      )}

      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>
            <div>
              <Button
                onClick={onGenerate}
                disabled={!hasModel || isGenerating}
                size="sm"
                className="h-8 px-3.5 text-xs font-medium"
              >
                {isGenerating ? 'Generating…' : error ? 'Retry summary' : 'Generate summary'}
              </Button>
            </div>
          </TooltipTrigger>
          {!hasModel && (
            <TooltipContent>
              <p>Select a summary model in Settings first</p>
            </TooltipContent>
          )}
        </Tooltip>
      </TooltipProvider>

      {!hasModel && (
        <p className="text-xs text-muted-foreground mt-3">
          Select a summary model in Settings first
        </p>
      )}
    </div>
  );
}
