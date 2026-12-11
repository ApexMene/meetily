'use client';

import React from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { ArrowRight } from 'lucide-react';
import { useSidebar } from '@/components/Sidebar/SidebarProvider';
import { useRecordingState } from '@/contexts/RecordingStateContext';

interface MainContentProps {
  children: React.ReactNode;
}

function formatLiveDuration(seconds: number | null): string {
  if (seconds == null || seconds < 0) return '00:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

const MainContent: React.FC<MainContentProps> = ({ children }) => {
  const { isCollapsed, sidebarWidth, isResizingSidebar } = useSidebar();
  const { isRecording, isPaused, activeDuration } = useRecordingState();
  const pathname = usePathname();
  const router = useRouter();

  const showLiveBanner = isRecording && pathname !== '/';

  return (
    <main
      style={{ marginLeft: isCollapsed ? 64 : sidebarWidth }}
      className={`h-screen flex flex-col flex-1 min-w-0 overflow-hidden ${
        isResizingSidebar ? '' : 'transition-[margin] duration-200'
      }`}
    >
      {showLiveBanner && (
        <div className="shrink-0 w-full bg-card border-b border-border">
          <div className="px-4 sm:px-6 py-1.5 min-h-10 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="relative flex h-2 w-2 shrink-0">
                {!isPaused && (
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rec opacity-50" />
                )}
                <span className={`relative inline-flex rounded-full h-2 w-2 ${isPaused ? 'bg-amber-500' : 'bg-rec'}`} />
              </span>
              <span className="text-[13px] font-medium text-foreground truncate">
                {isPaused ? 'Recording paused' : 'Recording'}
              </span>
              <span className="text-xs font-mono tabular-nums text-muted-foreground">
                {formatLiveDuration(activeDuration)}
              </span>
            </div>

            <button
              type="button"
              onClick={() => router.push('/')}
              className="h-7 px-2.5 inline-flex items-center gap-1.5 rounded-md text-xs font-medium text-foreground/85 bg-background border border-border hover:text-foreground hover:bg-raised transition-colors shrink-0"
            >
              <span>Back to live transcript</span>
              <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.5} />
            </button>
          </div>
        </div>
      )}

      <div className="flex-1 min-h-0 min-w-0 w-full max-w-full overflow-hidden">
        {children}
      </div>
    </main>
  );
};

export default MainContent;
