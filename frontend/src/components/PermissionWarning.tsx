import React from 'react';
import { RefreshCw } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { useIsLinux } from '@/hooks/usePlatform';

interface PermissionWarningProps {
  hasMicrophone: boolean;
  hasSystemAudio: boolean;
  onRecheck: () => void;
  isRechecking?: boolean;
}

export function PermissionWarning({
  hasMicrophone,
  hasSystemAudio,
  onRecheck,
  isRechecking = false,
}: PermissionWarningProps) {
  const isLinux = useIsLinux();

  if (isLinux) return null;
  if (hasMicrophone && hasSystemAudio) return null;

  // Outside Tauri runtime (browser UI preview), native audio permissions don't exist.
  if (typeof window !== 'undefined' && !('__TAURI_INTERNALS__' in window)) {
    return null;
  }

  const isMacOS = typeof navigator !== 'undefined' && navigator.userAgent.includes('Mac');

  const openMicrophoneSettings = async () => {
    if (!isMacOS) return;
    try {
      await invoke('open_system_settings', { preferencePane: 'Privacy_Microphone' });
    } catch (error) {
      console.error('Failed to open microphone settings:', error);
    }
  };

  const openScreenRecordingSettings = async () => {
    if (!isMacOS) return;
    try {
      await invoke('open_system_settings', { preferencePane: 'Privacy_ScreenCapture' });
    } catch (error) {
      console.error('Failed to open screen recording settings:', error);
    }
  };

  const label =
    !hasMicrophone && !hasSystemAudio
      ? 'Microphone and system audio unavailable'
      : !hasMicrophone
        ? 'Microphone unavailable'
        : 'System audio capture unavailable';

  const detail =
    !hasMicrophone
      ? 'Check that a microphone is connected and permitted in system settings.'
      : 'Microphone is ready, but computer audio will not be captured.';

  return (
    <div
      role="alert"
      className="w-full max-w-[1160px] rounded-lg border border-border bg-card px-4 py-2.5 flex items-center justify-between gap-4"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" aria-hidden="true" />
        <div className="min-w-0 flex flex-wrap items-baseline gap-x-2">
          <span className="text-xs font-medium text-foreground">{label}</span>
          <span className="text-xs text-muted-foreground truncate">{detail}</span>
        </div>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        {isMacOS && !hasMicrophone && (
          <button
            type="button"
            onClick={openMicrophoneSettings}
            className="h-7 px-2.5 rounded-md text-xs font-medium text-foreground bg-raised border border-border hover:bg-raised/80 transition-colors"
          >
            Mic settings
          </button>
        )}
        {isMacOS && !hasSystemAudio && (
          <button
            type="button"
            onClick={openScreenRecordingSettings}
            className="h-7 px-2.5 rounded-md text-xs font-medium text-foreground bg-raised border border-border hover:bg-raised/80 transition-colors"
          >
            Audio settings
          </button>
        )}
        <button
          type="button"
          onClick={onRecheck}
          disabled={isRechecking}
          className="h-7 px-2.5 inline-flex items-center gap-1.5 rounded-md text-xs font-medium text-foreground bg-raised border border-border hover:bg-raised/80 disabled:opacity-50 transition-colors"
        >
          <RefreshCw className={`w-3 h-3 text-muted-foreground ${isRechecking ? 'animate-spin' : ''}`} strokeWidth={1.5} />
          <span>Recheck</span>
        </button>
      </div>
    </div>
  );
}
