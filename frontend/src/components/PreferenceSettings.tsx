"use client"

import { useEffect, useState, useRef } from "react"
import { Switch } from "./ui/switch"
import { FolderOpen, BookOpen, Check } from "lucide-react"
import { invoke } from "@tauri-apps/api/core"
import Analytics from "@/lib/analytics"
import AnalyticsConsentSwitch from "./AnalyticsConsentSwitch"
import { useConfig, NotificationSettings } from "@/contexts/ConfigContext"
import {
  getObsidianVaultPath,
  setObsidianVaultPath,
  getObsidianAutoSave,
  setObsidianAutoSave,
} from "@/lib/obsidian"
import { toast } from "sonner"

export function PreferenceSettings() {
  const {
    notificationSettings,
    storageLocations,
    isLoadingPreferences,
    loadPreferences,
    updateNotificationSettings
  } = useConfig();

  const [notificationsEnabled, setNotificationsEnabled] = useState<boolean | null>(null);
  const [isInitialLoad, setIsInitialLoad] = useState(true);
  const [previousNotificationsEnabled, setPreviousNotificationsEnabled] = useState<boolean | null>(null);
  const [obsidianVault, setObsidianVault] = useState<string>('');
  const [obsidianAutoSave, setObsidianAutoSaveState] = useState<boolean>(false);
  const [obsidianSaved, setObsidianSaved] = useState(false);
  const hasTrackedViewRef = useRef(false);

  useEffect(() => {
    setObsidianVault(getObsidianVaultPath());
    setObsidianAutoSaveState(getObsidianAutoSave());
  }, []);

  const handleToggleObsidianAutoSave = (checked: boolean) => {
    setObsidianAutoSaveState(checked);
    setObsidianAutoSave(checked);
  };

  const handleSaveObsidianVault = () => {
    setObsidianVaultPath(obsidianVault);
    setObsidianSaved(true);
    setTimeout(() => setObsidianSaved(false), 1800);
    toast.success(
      obsidianVault.trim() ? 'Obsidian vault folder saved' : 'Obsidian vault cleared'
    );
  };

  // Lazy load preferences on mount (only loads if not already cached)
  useEffect(() => {
    loadPreferences();
    // Reset tracking ref on mount (every tab visit)
    hasTrackedViewRef.current = false;
  }, [loadPreferences]);

  // Track preferences viewed analytics on every tab visit (once per mount)
  useEffect(() => {
    if (hasTrackedViewRef.current) return;

    const trackPreferencesViewed = async () => {
      // Wait for notification settings to be available (either from cache or after loading)
      if (notificationSettings) {
        await Analytics.track('preferences_viewed', {
          notifications_enabled: notificationSettings.notification_preferences.show_recording_started ? 'true' : 'false'
        });
        hasTrackedViewRef.current = true;
      } else if (!isLoadingPreferences) {
        // If not loading and no settings available, track with default value
        await Analytics.track('preferences_viewed', {
          notifications_enabled: 'false'
        });
        hasTrackedViewRef.current = true;
      }
    };

    trackPreferencesViewed();
  }, [notificationSettings, isLoadingPreferences]);

  // Update notificationsEnabled when notificationSettings are loaded from global state
  useEffect(() => {
    if (notificationSettings) {
      // Notification enabled means both started and stopped notifications are enabled
      const enabled =
        notificationSettings.notification_preferences.show_recording_started &&
        notificationSettings.notification_preferences.show_recording_stopped;
      setNotificationsEnabled(enabled);
      if (isInitialLoad) {
        setPreviousNotificationsEnabled(enabled);
        setIsInitialLoad(false);
      }
    } else if (!isLoadingPreferences) {
      // If not loading and no settings, use default
      setNotificationsEnabled(true);
      if (isInitialLoad) {
        setPreviousNotificationsEnabled(true);
        setIsInitialLoad(false);
      }
    }
  }, [notificationSettings, isLoadingPreferences, isInitialLoad])

  useEffect(() => {
    // Skip update on initial load or if value hasn't actually changed
    if (isInitialLoad || notificationsEnabled === null || notificationsEnabled === previousNotificationsEnabled) return;
    if (!notificationSettings) return;

    const handleUpdateNotificationSettings = async () => {
      console.log("Updating notification settings to:", notificationsEnabled);

      try {
        // Update the notification preferences
        const updatedSettings: NotificationSettings = {
          ...notificationSettings,
          notification_preferences: {
            ...notificationSettings.notification_preferences,
            show_recording_started: notificationsEnabled,
            show_recording_stopped: notificationsEnabled,
          }
        };

        console.log("Calling updateNotificationSettings with:", updatedSettings);
        await updateNotificationSettings(updatedSettings);
        setPreviousNotificationsEnabled(notificationsEnabled);
        console.log("Successfully updated notification settings to:", notificationsEnabled);

        // Track notification preference change - only fires when user manually toggles
        await Analytics.track('notification_settings_changed', {
          notifications_enabled: notificationsEnabled.toString()
        });
      } catch (error) {
        console.error('Failed to update notification settings:', error);
      }
    };

    handleUpdateNotificationSettings();
  }, [notificationsEnabled, notificationSettings, isInitialLoad, previousNotificationsEnabled, updateNotificationSettings])

  const handleOpenFolder = async (folderType: 'database' | 'models' | 'recordings') => {
    try {
      switch (folderType) {
        case 'database':
          await invoke('open_database_folder');
          break;
        case 'models':
          await invoke('open_models_folder');
          break;
        case 'recordings':
          await invoke('open_recordings_folder');
          break;
      }

      // Track storage folder access
      await Analytics.track('storage_folder_opened', {
        folder_type: folderType
      });
    } catch (error) {
      console.error(`Failed to open ${folderType} folder:`, error);
    }
  };

  // Show loading only inside Tauri while initial preferences are being fetched
  const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
  if (isTauri && isLoadingPreferences && !notificationSettings && !storageLocations) {
    return <div className="max-w-2xl mx-auto p-6 text-xs text-muted-foreground">Loading preferences...</div>
  }

  // Ensure we have a boolean value for the Switch component
  const notificationsEnabledValue = notificationsEnabled ?? true;

  return (
    <div className="mt-6 rounded-xl border border-border bg-card divide-y divide-border">
      {/* Notifications Row */}
      <div className="flex items-center justify-between gap-6 px-5 py-4">
        <div>
          <h3 className="text-sm font-medium text-foreground">Notifications</h3>
          <p className="text-xs text-muted-foreground mt-0.5">Show system alerts when a recording starts or stops</p>
        </div>
        <Switch checked={notificationsEnabledValue} onCheckedChange={setNotificationsEnabled} />
      </div>

      {/* Recordings Folder Row */}
      <div className="flex items-center justify-between gap-6 px-5 py-4">
        <div className="min-w-0">
          <h3 className="text-sm font-medium text-foreground">Recordings folder</h3>
          <p className="text-xs font-mono text-muted-foreground mt-0.5 truncate">
            {storageLocations?.recordings || 'Local application data directory'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => handleOpenFolder('recordings')}
          className="h-8 px-3 shrink-0 inline-flex items-center gap-1.5 text-xs font-medium text-foreground bg-background border border-border rounded-lg hover:bg-raised transition-colors"
        >
          <FolderOpen className="w-3.5 h-3.5 text-muted-foreground" strokeWidth={1.5} />
          <span>Open</span>
        </button>
      </div>

      {/* Obsidian Vault Row */}
      <div className="px-5 py-4 space-y-2.5">
        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h3 className="text-sm font-medium text-foreground">Obsidian vault folder</h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              Optional local folder for 1-click Markdown + YAML frontmatter export (works alongside Notion)
            </p>
          </div>
          <BookOpen className="w-4 h-4 text-muted-foreground shrink-0" strokeWidth={1.5} />
        </div>
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={obsidianVault}
            onChange={(e) => setObsidianVault(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleSaveObsidianVault();
            }}
            placeholder="e.g. C:\Users\you\Documents\Obsidian\Meetings"
            className="flex-1 h-8 px-2.5 rounded-md bg-background border border-border font-mono text-xs text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:border-foreground/30 transition-colors"
          />
          <button
            type="button"
            onClick={handleSaveObsidianVault}
            className="h-8 px-3 shrink-0 inline-flex items-center gap-1.5 text-xs font-medium text-foreground bg-background border border-border rounded-md hover:bg-raised active:scale-[0.98] transition-[color,background-color,border-color,opacity,transform]"
          >
            {obsidianSaved && <Check className="w-3.5 h-3.5 text-foreground" strokeWidth={1.75} />}
            <span>{obsidianSaved ? 'Saved' : 'Save'}</span>
          </button>
        </div>
        <div className="flex items-center justify-between gap-4 pt-1">
          <span className="text-xs text-muted-foreground">
            Auto-save to Obsidian vault when a meeting summary completes
          </span>
          <Switch
            checked={obsidianAutoSave}
            onCheckedChange={handleToggleObsidianAutoSave}
            disabled={!obsidianVault.trim()}
          />
        </div>
      </div>

      {/* Analytics Row */}
      <div className="px-5 py-4">
        <AnalyticsConsentSwitch />
      </div>
    </div>
  )
}
