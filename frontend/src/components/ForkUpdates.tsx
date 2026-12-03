'use client';

// Fork: periodic update checks (every 6 hours) and optional background download
// + idle auto-install (never during a recording).

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Update } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import { Switch } from '@/components/ui/switch';
import { useUpdateCheckContext } from '@/components/UpdateCheckProvider';
import { RecordingStatus, useRecordingState } from '@/contexts/RecordingStateContext';
import { forkCheck } from '@/lib/forkUpdateCheck'; // Fork: updater through the proxy

const AUTO_INSTALL_KEY = 'fork.autoInstallUpdates';
const AUTO_INSTALL_EVENT = 'fork-auto-install-updates-changed';
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6 hours
const IDLE_INSTALL_MS = 10 * 60 * 1000; // 10 minutes
const IDLE_POLL_MS = 30 * 1000; // 30 seconds

const CARD = 'bg-card rounded-lg border border-border p-6 shadow-sm';

function Row({ title, help, children }: { title: string; help?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-6 py-4 border-t border-border first:border-t-0 first:pt-0">
      <div className="flex-1 min-w-0">
        <div className="font-medium text-foreground">{title}</div>
        {help && <div className="text-sm text-muted-foreground mt-0.5">{help}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function readAutoInstallSetting(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(AUTO_INSTALL_KEY) === '1';
  } catch {
    return false;
  }
}

function writeAutoInstallSetting(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(AUTO_INSTALL_KEY, enabled ? '1' : '0');
    window.dispatchEvent(new CustomEvent(AUTO_INSTALL_EVENT, { detail: enabled }));
  } catch (err) {
    console.log('[ForkUpdates] Failed to save auto-install setting:', err);
  }
}

/** True while a meeting is being processed after the recording (re-transcription, voices, recap). */
async function postMeetingBusy(): Promise<boolean> {
  try {
    const s = await invoke<{ current: unknown | null; recording: boolean }>('post_meeting_progress');
    return s.current != null || s.recording;
  } catch {
    return false;
  }
}

function isWindowIdle(): boolean {
  if (typeof document === 'undefined') return false;
  return document.hidden || !document.hasFocus();
}

export function ForkUpdateWatcher() {
  const { updateInfo, checkForUpdates } = useUpdateCheckContext();
  const { isRecording, status } = useRecordingState();
  // Busy from the start of a recording until it is saved, not only while audio is captured.
  const busy = isRecording || ![RecordingStatus.IDLE, RecordingStatus.COMPLETED, RecordingStatus.ERROR].includes(status);
  const [autoInstall, setAutoInstall] = useState(false);

  const isRecordingRef = useRef(busy);
  const autoInstallRef = useRef(autoInstall);
  const checkForUpdatesRef = useRef(checkForUpdates);

  const notifiedVersionRef = useRef<string | null>(null);
  const downloadingVersionRef = useRef<string | null>(null);
  const downloadedUpdateRef = useRef<{ version: string; update: Update } | null>(null);
  const toastedDownloadedVersionRef = useRef<string | null>(null);
  const installingRef = useRef(false);
  const idleSinceRef = useRef<number | null>(null);
  const unmountedRef = useRef(false);

  useEffect(() => {
    isRecordingRef.current = busy;
  }, [busy]);

  useEffect(() => {
    autoInstallRef.current = autoInstall;
  }, [autoInstall]);

  useEffect(() => {
    checkForUpdatesRef.current = checkForUpdates;
  }, [checkForUpdates]);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
    };
  }, []);

  // Load and stay in sync with the localStorage auto-install setting.
  useEffect(() => {
    setAutoInstall(readAutoInstallSetting());

    const handleCustomEvent = () => {
      setAutoInstall(readAutoInstallSetting());
    };
    const handleStorage = (e: StorageEvent) => {
      if (e.key === AUTO_INSTALL_KEY) {
        setAutoInstall(readAutoInstallSetting());
      }
    };

    window.addEventListener(AUTO_INSTALL_EVENT, handleCustomEvent);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(AUTO_INSTALL_EVENT, handleCustomEvent);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  const installDownloaded = useCallback(async (fromUser: boolean) => {
    const entry = downloadedUpdateRef.current;
    if (!entry) return;

    if (isRecordingRef.current) {
      console.log('[ForkUpdates] Delaying install because a recording is active');
      if (fromUser) {
        toast.error('Cannot install during a recording. Meetily will wait for the recording to end.');
      }
      return;
    }

    if (installingRef.current) return;
    installingRef.current = true;

    if (await postMeetingBusy()) {
      installingRef.current = false;
      console.log('[ForkUpdates] Delaying install because a meeting is being processed');
      if (fromUser) {
        toast.error('A meeting is still being processed. The update installs when it is done.');
      }
      return;
    }

    try {
      console.log(`[ForkUpdates] Installing update ${entry.version}`);
      await entry.update.install();
      console.log(`[ForkUpdates] Update ${entry.version} installed, relaunching`);
      await relaunch();
    } catch (err) {
      installingRef.current = false;
      console.log('[ForkUpdates] Failed to install update:', err);
      if (fromUser) {
        toast.error('Failed to install update');
      }
    }
  }, []);

  const downloadUpdateInBackground = useCallback(async (expectedVersion?: string, preloadedUpdate?: Update) => {
    if (!autoInstallRef.current) return;
    if (expectedVersion && downloadedUpdateRef.current?.version === expectedVersion) return;
    if (expectedVersion && downloadingVersionRef.current === expectedVersion) return;
    if (downloadingVersionRef.current !== null) return;

    const tag = expectedVersion ?? 'pending';
    downloadingVersionRef.current = tag;

    try {
      const update = preloadedUpdate ?? await forkCheck() /* Fork: proxy */;
      if (unmountedRef.current) return;

      if (!update?.available) {
        console.log('[ForkUpdates] No update available to download');
        return;
      }

      if (downloadedUpdateRef.current?.version === update.version) {
        return;
      }

      downloadingVersionRef.current = update.version;
      console.log(`[ForkUpdates] Downloading update ${update.version} in background`);
      await update.download();
      if (unmountedRef.current) return;

      downloadedUpdateRef.current = { version: update.version, update };
      console.log(`[ForkUpdates] Update ${update.version} downloaded`);

      if (toastedDownloadedVersionRef.current !== update.version) {
        toastedDownloadedVersionRef.current = update.version;
        toast.info(
          `Update ${update.version} downloaded. It installs when Meetily is idle`,
          {
            duration: 15000,
            action: {
              label: 'Install now',
              onClick: () => {
                void installDownloaded(true);
              },
            },
          }
        );
      }
    } catch (err) {
      console.log('[ForkUpdates] Background download failed:', err);
    } finally {
      downloadingVersionRef.current = null;
    }
  }, [installDownloaded]);

  // Track notified versions from UpdateCheckProvider and start background download when enabled.
  useEffect(() => {
    if (!updateInfo?.available || !updateInfo.version) return;

    notifiedVersionRef.current = updateInfo.version;
    if (autoInstall) {
      void downloadUpdateInBackground(updateInfo.version);
    }
  }, [updateInfo, autoInstall, downloadUpdateInBackground]);

  // Periodic update check every 6 hours while the app is open.
  useEffect(() => {
    const runPeriodicCheck = async () => {
      if (isRecordingRef.current) {
        console.log('[ForkUpdates] Skipping periodic update check during recording');
        return;
      }

      try {
        if (notifiedVersionRef.current) {
          // Avoid showing the same version's toast again; only delegate to the provider
          // if a newer version is available.
          console.log('[ForkUpdates] Checking for a newer update');
          const update = await forkCheck() /* Fork: proxy */;
          if (unmountedRef.current) return;

          if (!update?.available) {
            console.log('[ForkUpdates] No update available');
            return;
          }

          if (update.version === notifiedVersionRef.current) {
            console.log(`[ForkUpdates] Update ${update.version} already notified in this session`);
            if (autoInstallRef.current && downloadedUpdateRef.current?.version !== update.version) {
              void downloadUpdateInBackground(update.version, update);
            }
            return;
          }

          notifiedVersionRef.current = update.version;
          await checkForUpdatesRef.current(true);
        } else {
          console.log('[ForkUpdates] Running periodic update check');
          await checkForUpdatesRef.current(true);
        }
      } catch (err) {
        console.log('[ForkUpdates] Periodic update check failed:', err);
      }
    };

    const intervalId = window.setInterval(() => {
      void runPeriodicCheck();
    }, CHECK_INTERVAL_MS);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [downloadUpdateInBackground]);

  // Track continuous window idle time (hidden or unfocused) and auto-install after 10 minutes.
  useEffect(() => {
    const syncIdleState = () => {
      if (isWindowIdle()) {
        if (idleSinceRef.current === null) {
          idleSinceRef.current = Date.now();
        }
      } else {
        idleSinceRef.current = null;
      }
    };

    syncIdleState();

    const handleVisibilityChange = () => syncIdleState();
    const handleBlur = () => syncIdleState();
    const handleFocus = () => syncIdleState();

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', handleBlur);
    window.addEventListener('focus', handleFocus);

    const pollId = window.setInterval(() => {
      syncIdleState();

      if (
        !downloadedUpdateRef.current ||
        !autoInstallRef.current ||
        installingRef.current ||
        isRecordingRef.current ||
        idleSinceRef.current === null
      ) {
        return;
      }

      if (Date.now() - idleSinceRef.current >= IDLE_INSTALL_MS) {
        console.log('[ForkUpdates] App idle for 10 minutes, installing downloaded update');
        void installDownloaded(false);
      }
    }, IDLE_POLL_MS);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('focus', handleFocus);
      window.clearInterval(pollId);
    };
  }, [installDownloaded]);

  return null;
}

/** General tab: automatic background download and idle installation of updates. */
export function AutoUpdateSettings() {
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    setEnabled(readAutoInstallSetting());
  }, []);

  const toggle = (next: boolean) => {
    writeAutoInstallSetting(next);
    setEnabled(next);
    toast.success('Setting saved');
  };

  return (
    <div className={CARD + ' mt-6'}>
      <h3 className="text-lg font-semibold text-foreground mb-4">Updates</h3>
      <Row
        title="Install updates automatically"
        help="Meetily checks for updates every 6 hours. When this is on, a new version downloads in the background and installs once Meetily has been in the background for 10 minutes, never during a recording or while a meeting is being processed. When it is off you get a notification and install from it."
      >
        <Switch checked={enabled} onCheckedChange={toggle} />
      </Row>
    </div>
  );
}
