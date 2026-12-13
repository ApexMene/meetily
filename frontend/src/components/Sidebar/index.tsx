'use client';

import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { motion } from 'framer-motion';
import { ChevronDown, ChevronRight, CheckSquare, FileText, Settings, PanelLeftClose, PanelLeftOpen, Calendar, StickyNote, Home, Trash2, Mic, Square, Plus, Search, Pencil, NotebookPen, SearchIcon, X, Upload, Sun, Moon, Star, Archive, Tag } from 'lucide-react';
import {
  loadMeetingMeta,
  toggleMeetingStar,
  toggleMeetingArchive,
  toggleMeetingTag,
  collectAllTags,
  MEETING_META_EVENT,
  type MeetingMetaStore,
} from '@/lib/meetingMeta';
import { useTheme } from '@/contexts/ThemeContext';
import { useRouter, usePathname } from 'next/navigation';
import { useSidebar } from './SidebarProvider';
import type { CurrentMeeting } from '@/components/Sidebar/SidebarProvider';
import { ConfirmationModal } from '../ConfirmationModel/confirmation-modal';
import { ModelConfig } from '@/components/ModelSettingsModal';
import { SettingTabs } from '../SettingTabs';
import { TranscriptModelProps } from '@/components/TranscriptSettings';
import Analytics from '@/lib/analytics';
import { invoke } from '@tauri-apps/api/core';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { toast } from 'sonner';
import { MergeBar } from '@/components/MeetingEdit/MergeBar'; // Fork: merge meetings
import { ProgressCard, usePostMeetingProgress, formatMeetingProgressBadge } from '@/components/PostMeeting/ProgressCard'; // Fork: after-meeting progress
import { useRecordingState } from '@/contexts/RecordingStateContext';
import { useImportDialog } from '@/contexts/ImportDialogContext';
import { useConfig } from '@/contexts/ConfigContext';

import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogTitle,
} from "@/components/ui/dialog"
import { VisuallyHidden } from "@/components/ui/visually-hidden"

import { MessageToast } from '../MessageToast';
import Logo from '../Logo';
import { MeetilyMark } from '../MeetilyMark';
import FeedbackLink from '../FeedbackLink';
import { ComplianceNotification } from '../ComplianceNotification';
import { Input } from '../ui/input';
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '../ui/input-group';

interface SidebarItem {
  id: string;
  title: string;
  type: 'folder' | 'file';
  children?: SidebarItem[];
}

const Sidebar: React.FC = () => {
  const router = useRouter();
  const pathname = usePathname();
  const {
    currentMeeting,
    setCurrentMeeting,
    sidebarItems,
    isCollapsed,
    sidebarWidth,
    setSidebarWidth,
    isResizingSidebar,
    setIsResizingSidebar,
    doodlePath,
    doodleDate,
    toggleCollapse,
    handleRecordingToggle,
    searchTranscripts,
    searchResults,
    isSearching,
    meetings,
    setMeetings,
    serverAddress,
    refetchMeetings, // Fork: merge meetings
  } = useSidebar();

  // Get recording state from RecordingStateContext (single source of truth)
  const { isRecording, isPaused, activeDuration } = useRecordingState();
  const activePostMeeting = usePostMeetingProgress(); // Fork: per-meeting transcribe/second-model % badge
  const [meetingMeta, setMeetingMeta] = useState<MeetingMetaStore>(() => loadMeetingMeta());
  const [starredOnly, setStarredOnly] = useState(false);
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [tagMenuMeetingId, setTagMenuMeetingId] = useState<string | null>(null);

  useEffect(() => {
    const sync = () => setMeetingMeta(loadMeetingMeta());
    window.addEventListener(MEETING_META_EVENT, sync);
    return () => window.removeEventListener(MEETING_META_EVENT, sync);
  }, []);

  const allTags = useMemo(() => collectAllTags(meetingMeta), [meetingMeta]);
  const archivedCount = useMemo(() => Object.keys(meetingMeta.archived).length, [meetingMeta.archived]);

  // Never trap the user inside an empty archive view after restoring the last archived meeting
  useEffect(() => {
    if (showArchived && archivedCount === 0) {
      setShowArchived(false);
    }
  }, [showArchived, archivedCount]);

  // Drag-to-resize sidebar (200..420px, double-click resets to 256px)
  const handleResizeStart = useCallback((e: React.MouseEvent) => {
    if (isCollapsed) return;
    e.preventDefault();
    setIsResizingSidebar(true);
    const startX = e.clientX;
    const startWidth = sidebarWidth;
    const onMove = (ev: MouseEvent) => {
      setSidebarWidth(startWidth + (ev.clientX - startX));
    };
    const onUp = () => {
      setIsResizingSidebar(false);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }, [isCollapsed, sidebarWidth, setSidebarWidth, setIsResizingSidebar]);

  const formattedLiveTimer = (() => {
    if (activeDuration == null || activeDuration < 0) return '';
    const total = Math.floor(activeDuration);
    const mins = Math.floor(total / 60);
    const secs = total % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  })();
  const { openImportDialog } = useImportDialog();
  const { betaFeatures } = useConfig();
  const { theme, toggleTheme } = useTheme();
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set(['meetings']));
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [showModelSettings, setShowModelSettings] = useState(false);
  const [modelConfig, setModelConfig] = useState<ModelConfig>({
    provider: 'ollama',
    model: '',
    whisperModel: '',
    apiKey: null,
    ollamaEndpoint: null
  });
  const [transcriptModelConfig, setTranscriptModelConfig] = useState<TranscriptModelProps>({
    provider: 'parakeet',
    model: 'parakeet-tdt-0.6b-v3-int8',
  });
  const [settingsSaveSuccess, setSettingsSaveSuccess] = useState<boolean | null>(null);

  // State for edit modal
  const [editModalState, setEditModalState] = useState<{ isOpen: boolean; meetingId: string | null; currentTitle: string }>({
    isOpen: false,
    meetingId: null,
    currentTitle: ''
  });
  const [editingTitle, setEditingTitle] = useState<string>('');

  // Ensure 'meetings' folder is always expanded
  useEffect(() => {
    if (!expandedFolders.has('meetings')) {
      const newExpanded = new Set(expandedFolders);
      newExpanded.add('meetings');
      setExpandedFolders(newExpanded);
    }
  }, [expandedFolders]);

  // useEffect(() => {
  //   if (settingsSaveSuccess !== null) {
  //     const timer = setTimeout(() => {
  //       setSettingsSaveSuccess(null);
  //     }, 3000);
  //   }
  // }, [settingsSaveSuccess]);


  const [mergeSelection, setMergeSelection] = useState<string[]>([]); // Fork: Ctrl/Cmd+clicked meetings to merge
  const [deleteModalState, setDeleteModalState] = useState<{ isOpen: boolean; itemId: string | null }>({ isOpen: false, itemId: null });

  useEffect(() => {
    // Note: Don't set hardcoded defaults - let DB be the source of truth
    const fetchModelConfig = async () => {
      // Only make API call if serverAddress is loaded
      if (!serverAddress) {
        console.log('Waiting for server address to load before fetching model config');
        return;
      }

      try {
        const data = await invoke('api_get_model_config') as any;
        if (data && data.provider !== null) {
          // Fetch API key if not included and provider requires it
          if (data.provider !== 'ollama' && !data.apiKey) {
            try {
              const apiKeyData = await invoke('api_get_api_key', {
                provider: data.provider
              }) as string;
              data.apiKey = apiKeyData;
            } catch (err) {
              console.error('Failed to fetch API key:', err);
            }
          }
          setModelConfig(data);
        }
      } catch (error) {
        console.error('Failed to fetch model config:', error);
      }
    };

    fetchModelConfig();
  }, [serverAddress]);


  useEffect(() => {
    // Note: Don't set hardcoded defaults - let DB be the source of truth
    const fetchTranscriptSettings = async () => {
      // Only make API call if serverAddress is loaded
      if (!serverAddress) {
        console.log('Waiting for server address to load before fetching transcript settings');
        return;
      }

      try {
        const data = await invoke('api_get_transcript_config') as any;
        if (data && data.provider !== null) {
          setTranscriptModelConfig(data);
        }
      } catch (error) {
        console.error('Failed to fetch transcript settings:', error);
      }
    };
    fetchTranscriptSettings();
  }, [serverAddress]);

  // Listen for model config updates from other components
  useEffect(() => {
    const setupListener = async () => {
      const { listen } = await import('@tauri-apps/api/event');
      const unlisten = await listen<ModelConfig>('model-config-updated', (event) => {
        console.log('Sidebar received model-config-updated event:', event.payload);
        setModelConfig(event.payload);
      });

      return unlisten;
    };

    let cleanup: (() => void) | undefined;
    setupListener().then(fn => cleanup = fn);

    return () => {
      cleanup?.();
    };
  }, []);



  // Handle model config save
  const handleSaveModelConfig = async (config: ModelConfig) => {
    try {
      await invoke('api_save_model_config', {
        provider: config.provider,
        model: config.model,
        whisperModel: config.whisperModel,
        apiKey: config.apiKey,
        ollamaEndpoint: config.ollamaEndpoint,
      });

      setModelConfig(config);
      console.log('Model config saved successfully');
      setSettingsSaveSuccess(true);

      // Emit event to sync other components
      const { emit } = await import('@tauri-apps/api/event');
      await emit('model-config-updated', config);

      // Track settings change
      await Analytics.trackSettingsChanged('model_config', `${config.provider}_${config.model}`);
    } catch (error) {
      console.error('Error saving model config:', error);
      setSettingsSaveSuccess(false);
    }
  };

  const handleSaveTranscriptConfig = async (updatedConfig?: TranscriptModelProps) => {
    try {
      const configToSave = updatedConfig || transcriptModelConfig;
      const payload = {
        provider: configToSave.provider,
        model: configToSave.model,
        apiKey: configToSave.apiKey ?? null
      };
      console.log('Saving transcript config with payload:', payload);

      await invoke('api_save_transcript_config', {
        provider: payload.provider,
        model: payload.model,
        apiKey: payload.apiKey,
      });


      setSettingsSaveSuccess(true);

      // Track settings change
      const transcriptConfigToSave = updatedConfig || transcriptModelConfig;
      await Analytics.trackSettingsChanged('transcript_config', `${transcriptConfigToSave.provider}_${transcriptConfigToSave.model}`);
    } catch (error) {
      console.error('Failed to save transcript config:', error);
      setSettingsSaveSuccess(false);
    }
  };

  // Handle search input changes
  const handleSearchChange = useCallback(async (value: string) => {
    setSearchQuery(value);

    // If search query is empty, just return to normal view
    if (!value.trim()) return;

    // Search through transcripts
    await searchTranscripts(value);

    // Make sure the meetings folder is expanded when searching
    if (!expandedFolders.has('meetings')) {
      const newExpanded = new Set(expandedFolders);
      newExpanded.add('meetings');
      setExpandedFolders(newExpanded);
    }
  }, [expandedFolders, searchTranscripts]);

  // Hide short calls (<2 min) state backed by SQLite meeting_list_short_ids
  const [hideShortCalls, setHideShortCalls] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.localStorage.getItem('meetily.sidebar.hide_short_calls') === 'true';
  });
  const [shortMeetingIds, setShortMeetingIds] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (!hideShortCalls) return;
    if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return;
    invoke<string[]>('meeting_list_short_ids', { maxDurationSecs: 120 })
      .then((ids) => setShortMeetingIds(new Set(ids || [])))
      .catch(() => {});
  }, [hideShortCalls, meetings]);

  const toggleHideShortCalls = useCallback(() => {
    setHideShortCalls((prev) => {
      const next = !prev;
      if (typeof window !== 'undefined') {
        window.localStorage.setItem('meetily.sidebar.hide_short_calls', next ? 'true' : 'false');
      }
      return next;
    });
  }, []);

  // Combine search results with sidebar items + Starred/Tag/Archive/<2m filters & pin-to-top
  const filteredSidebarItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const matchedMeetingIds = searchResults.length > 0 ? new Set(searchResults.map(r => r.id)) : null;

    const filterAndSortChildren = (children: SidebarItem[]) => {
      const kept = children.filter(item => {
        const isMeeting = item.id.includes('-') && !item.id.startsWith('intro-call');
        if (isMeeting) {
          const isArch = !!meetingMeta.archived[item.id];
          if (showArchived ? !isArch : isArch) return false;
          if (hideShortCalls && shortMeetingIds.has(item.id)) return false;
          if (starredOnly && !meetingMeta.starred[item.id]) return false;
          if (selectedTag && !(meetingMeta.tags[item.id] || []).includes(selectedTag)) return false;
        }
        if (!q) return true;
        if (matchedMeetingIds && matchedMeetingIds.has(item.id)) return true;
        if (item.title.toLowerCase().includes(q)) return true;
        if ((meetingMeta.tags[item.id] || []).some(t => t.toLowerCase().includes(q))) return true;
        return false;
      });
      // Pin starred meetings to top while preserving relative recency order
      return [...kept].sort((a, b) => {
        const sa = meetingMeta.starred[a.id] ? 1 : 0;
        const sb = meetingMeta.starred[b.id] ? 1 : 0;
        return sb - sa;
      });
    };

    return sidebarItems
      .map(folder => {
        if (folder.type === 'folder') {
          if (!folder.children) return folder;
          return { ...folder, children: filterAndSortChildren(folder.children) };
        }
        if (!q) return folder;
        return (matchedMeetingIds?.has(folder.id) || folder.title.toLowerCase().includes(q)) ? folder : undefined;
      })
      .filter((item): item is SidebarItem => item !== undefined);
  }, [sidebarItems, searchQuery, searchResults, expandedFolders, meetingMeta, starredOnly, selectedTag, showArchived, hideShortCalls, shortMeetingIds]);


  const handleDelete = async (itemId: string) => {
    console.log('Deleting item:', itemId);
    const payload = {
      meetingId: itemId
    };

    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('api_delete_meeting', {
        meetingId: itemId,
      });
      console.log('Meeting deleted successfully');
      const updatedMeetings = meetings.filter((m: CurrentMeeting) => m.id !== itemId);
      setMeetings(updatedMeetings);

      // Track meeting deletion
      Analytics.trackMeetingDeleted(itemId);

      // Show success toast
      toast.success("Meeting deleted successfully", {
        description: "All associated data has been removed"
      });

      // If deleting the active meeting, navigate to home
      if (currentMeeting?.id === itemId) {
        setCurrentMeeting({ id: 'intro-call', title: '+ New Call' });
        router.push('/');
      }
    } catch (error) {
      console.error('Failed to delete meeting:', error);
      toast.error("Failed to delete meeting", {
        description: error instanceof Error ? error.message : String(error)
      });
    }
  };

  const handleDeleteConfirm = () => {
    if (deleteModalState.itemId) {
      handleDelete(deleteModalState.itemId);
    }
    setDeleteModalState({ isOpen: false, itemId: null });
  };

  // Handle modal editing of meeting names
  const handleEditStart = (meetingId: string, currentTitle: string) => {
    setEditModalState({
      isOpen: true,
      meetingId: meetingId,
      currentTitle: currentTitle
    });
    setEditingTitle(currentTitle);
  };

  const handleEditConfirm = async () => {
    const newTitle = editingTitle.trim();
    const meetingId = editModalState.meetingId;

    if (!meetingId) return;

    // Prevent empty titles
    if (!newTitle) {
      toast.error("Meeting title cannot be empty");
      return;
    }

    try {
      await invoke('api_save_meeting_title', {
        meetingId: meetingId,
        title: newTitle,
      });

      // Update local state
      const updatedMeetings = meetings.map((m: CurrentMeeting) =>
        m.id === meetingId ? { ...m, title: newTitle } : m
      );
      setMeetings(updatedMeetings);

      // Update current meeting if it's the one being edited
      if (currentMeeting?.id === meetingId) {
        setCurrentMeeting({ id: meetingId, title: newTitle });
      }

      // Track the edit
      Analytics.trackButtonClick('edit_meeting_title', 'sidebar');

      toast.success("Meeting title updated successfully");

      // Close modal and reset state
      setEditModalState({ isOpen: false, meetingId: null, currentTitle: '' });
      setEditingTitle('');
    } catch (error) {
      console.error('Failed to update meeting title:', error);
      toast.error("Failed to update meeting title", {
        description: error instanceof Error ? error.message : String(error)
      });
    }
  };

  const handleEditCancel = () => {
    setEditModalState({ isOpen: false, meetingId: null, currentTitle: '' });
    setEditingTitle('');
  };

  const toggleFolder = (folderId: string) => {
    // Normal toggle behavior for all folders
    const newExpanded = new Set(expandedFolders);
    if (newExpanded.has(folderId)) {
      newExpanded.delete(folderId);
    } else {
      newExpanded.add(folderId);
    }
    setExpandedFolders(newExpanded);
  };

  // Expose setShowModelSettings to window for Rust tray to call
  useEffect(() => {
    (window as any).openSettings = () => {
      setShowModelSettings(true);
    };

    // Cleanup on unmount
    return () => {
      delete (window as any).openSettings;
    };
  }, []);

  const renderCollapsedIcons = () => {
    if (!isCollapsed) return null;

    const isHomePage = pathname === '/';
    const isMeetingPage = pathname?.includes('/meeting-details');
    const isSettingsPage = pathname === '/settings';

    return (
      <TooltipProvider>
        <div className="flex flex-col items-center justify-between flex-1 py-2">
          <div className="flex flex-col items-center gap-1.5">
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={() => {
                    if (isRecording) {
                      router.push('/');
                    } else {
                      handleRecordingToggle();
                    }
                  }}
                  className={`w-8 h-8 flex items-center justify-center rounded-md active:scale-[0.96] transition-[background-color,color,transform] duration-150 ${
                    isRecording
                      ? 'bg-rec/15 text-rec border border-rec/25 hover:bg-rec/25 cursor-pointer'
                      : 'bg-primary text-primary-foreground hover:bg-rec hover:text-rec-foreground'
                  }`}
                >
                  {isRecording ? (
                    <span className={`w-2.5 h-2.5 rounded-full bg-rec ${!isPaused ? 'rec-dot-live' : 'opacity-60'}`} />
                  ) : (
                    <Mic className="w-4 h-4" strokeWidth={1.5} />
                  )}
                </button>
              </TooltipTrigger>
              <TooltipContent side="right">
                <p>
                  {isRecording
                    ? pathname !== '/'
                      ? `Return to live transcript${formattedLiveTimer ? ` (${formattedLiveTimer})` : ''}`
                      : `Recording live${formattedLiveTimer ? ` (${formattedLiveTimer})` : ''}`
                    : 'New recording'}
                </p>
              </TooltipContent>
            </Tooltip>

            <div className="w-6 h-px bg-border my-1" />

            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={() => router.push('/')}
                  className={`w-8 h-8 flex items-center justify-center rounded-md transition-colors ${
                    isHomePage ? 'bg-raised text-foreground' : 'text-muted-foreground hover:text-foreground hover:bg-raised/60'
                  }`}
                >
                  <Home className="w-4 h-4" strokeWidth={1.5} />
                </button>
              </TooltipTrigger>
              <TooltipContent side="right">
                <p>Overview</p>
              </TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={() => {
                    if (isCollapsed) toggleCollapse();
                    toggleFolder('meetings');
                  }}
                  className={`w-8 h-8 flex items-center justify-center rounded-md transition-colors ${
                    isMeetingPage ? 'bg-raised text-foreground' : 'text-muted-foreground hover:text-foreground hover:bg-raised/60'
                  }`}
                >
                  <FileText className="w-4 h-4" strokeWidth={1.5} />
                </button>
              </TooltipTrigger>
              <TooltipContent side="right">
                <p>Meetings</p>
              </TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={() => router.push('/tasks')}
                  className={`w-8 h-8 flex items-center justify-center rounded-md transition-colors ${
                    pathname === '/tasks' ? 'bg-raised text-foreground' : 'text-muted-foreground hover:text-foreground hover:bg-raised/60'
                  }`}
                >
                  <CheckSquare className="w-4 h-4" strokeWidth={1.5} />
                </button>
              </TooltipTrigger>
              <TooltipContent side="right">
                <p>Tasks</p>
              </TooltipContent>
            </Tooltip>

            {betaFeatures.importAndRetranscribe && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={() => openImportDialog()}
                    className="w-8 h-8 flex items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-raised/60 transition-colors"
                  >
                    <Upload className="w-4 h-4" strokeWidth={1.5} />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="right">
                  <p>Import audio</p>
                </TooltipContent>
              </Tooltip>
            )}

            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={() => pathname === '/feedback' ? router.replace('/settings') : router.push('/settings')}
                  className={`w-8 h-8 flex items-center justify-center rounded-md transition-colors ${
                    isSettingsPage ? 'bg-raised text-foreground' : 'text-muted-foreground hover:text-foreground hover:bg-raised/60'
                  }`}
                >
                  <Settings className="w-4 h-4" strokeWidth={1.5} />
                </button>
              </TooltipTrigger>
              <TooltipContent side="right">
                <p>Settings</p>
              </TooltipContent>
            </Tooltip>
          </div>

          <div className="flex flex-col items-center gap-1.5">
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={toggleTheme}
                  className="w-8 h-8 flex items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-raised/60 transition-colors"
                >
                  {theme === 'dark' ? (
                    <Sun className="w-4 h-4" strokeWidth={1.5} />
                  ) : (
                    <Moon className="w-4 h-4" strokeWidth={1.5} />
                  )}
                </button>
              </TooltipTrigger>
              <TooltipContent side="right">
                <p>{theme === 'dark' ? 'Light mode' : 'Dark mode'}</p>
              </TooltipContent>
            </Tooltip>
          </div>
        </div>
      </TooltipProvider>
    );
  };

  // Find matching transcript snippet for a meeting item
  const findMatchingSnippet = (itemId: string) => {
    if (!searchQuery.trim() || !searchResults.length) return null;
    return searchResults.find(result => result.id === itemId);
  };

  const renderItem = (item: SidebarItem, depth = 0) => {
    const isExpanded = expandedFolders.has(item.id);
    const paddingLeft = `${depth * 12 + 12}px`;
    const isActive = item.type === 'file' && currentMeeting?.id === item.id;
    const isMeetingItem = item.id.includes('-') && !item.id.startsWith('intro-call');

    // Check if this item has a matching transcript snippet
    const matchingResult = isMeetingItem ? findMatchingSnippet(item.id) : null;
    const hasTranscriptMatch = !!matchingResult;

    if (isCollapsed) return null;

    return (
      <div key={item.id}>
        <div
          className={`flex items-center transition-colors duration-150 group ${item.type === 'folder' && depth === 0
            ? 'px-2.5 py-1.5 text-xs font-medium text-muted-foreground mt-4 mb-1'
            : `px-2.5 py-1.5 my-0.5 rounded-lg text-[13.5px] leading-5 ${
                mergeSelection.includes(item.id)
                  ? 'bg-raised ring-1 ring-foreground/20 text-foreground' /* Fork: merge */
                  : isActive
                    ? 'bg-raised text-foreground font-medium'
                    : hasTranscriptMatch
                      ? 'bg-raised/70 text-foreground'
                      : 'text-foreground/80 hover:bg-raised/60 hover:text-foreground'
              } cursor-pointer`
            }`}
          style={item.type === 'folder' && depth === 0 ? {} : { paddingLeft: '10px' }}
          onClick={(event) => {
            // Fork: Ctrl/Cmd+click selects meetings to merge.
            if (isMeetingItem && (event.ctrlKey || event.metaKey)) {
              setMergeSelection(selection => selection.includes(item.id) ? selection.filter(id => id !== item.id) : [...selection, item.id]);
              return;
            }
            if (item.type === 'folder') {
              toggleFolder(item.id);
            } else {
              setCurrentMeeting({ id: item.id, title: item.title });
              const basePath = item.id.startsWith('intro-call') ? '/' :
                item.id.includes('-') ? `/meeting-details?id=${item.id}` : `/notes/${item.id}`;
              router.push(basePath);
            }
          }}
        >
          {item.type === 'folder' ? (
            <>
              <span className="flex-1">{item.title}</span>
              <div className="ml-auto">
                {isExpanded ? (
                  <ChevronDown className="w-3.5 h-3.5 text-muted-foreground" strokeWidth={1.5} />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 text-muted-foreground" strokeWidth={1.5} />
                )}
              </div>
              {searchQuery && item.id === 'meetings' && isSearching && (
                <span className="ml-2 text-xs text-muted-foreground">Searching…</span>
              )}
            </>
          ) : (
            <div className="flex flex-col w-full min-w-0">
              <div className="flex items-center gap-1.5 w-full min-w-0">
                {isMeetingItem && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setMeetingMeta(toggleMeetingStar(item.id));
                    }}
                    className={`shrink-0 p-0.5 rounded transition-opacity ${
                      meetingMeta.starred[item.id]
                        ? 'text-amber-500 opacity-100'
                        : 'text-muted-foreground opacity-0 group-hover:opacity-60 hover:!opacity-100'
                    }`}
                    aria-label={meetingMeta.starred[item.id] ? 'Unstar meeting' : 'Star meeting'}
                    title={meetingMeta.starred[item.id] ? 'Remove from favorites' : 'Pin to favorites'}
                  >
                    <Star
                      className="w-3 h-3"
                      strokeWidth={1.75}
                      fill={meetingMeta.starred[item.id] ? 'currentColor' : 'none'}
                    />
                  </button>
                )}
                {!isMeetingItem && (
                  <span className={`w-1.5 h-1.5 rounded-full shrink-0 transition-opacity ${isActive ? 'bg-foreground opacity-100' : 'bg-muted-foreground opacity-0 group-hover:opacity-40'}`} />
                )}
                <span className="flex-1 truncate">{item.title}</span>
                {isMeetingItem && activePostMeeting?.meetingId === item.id && (() => {
                  const b = formatMeetingProgressBadge(activePostMeeting);
                  return (
                    <span
                      title={b.title}
                      className={`shrink-0 group-hover:hidden px-1.5 py-0.5 rounded text-[10px] font-mono tabular-nums border ${
                        b.isSecond
                          ? 'bg-sky-500/15 text-sky-600 dark:text-sky-400 border-sky-500/30'
                          : 'bg-raised text-muted-foreground border-border'
                      }`}
                    >
                      {b.label}
                    </span>
                  );
                })()}
                {isMeetingItem && (
                  <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity duration-150 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setTagMenuMeetingId(prev => prev === item.id ? null : item.id);
                      }}
                      className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-background/80 transition-colors"
                      aria-label="Tag meeting"
                      title="Tags"
                    >
                      <Tag className="w-3.5 h-3.5" strokeWidth={1.5} />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setMeetingMeta(toggleMeetingArchive(item.id));
                      }}
                      className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-background/80 transition-colors"
                      aria-label={meetingMeta.archived[item.id] ? 'Unarchive meeting' : 'Archive meeting'}
                      title={meetingMeta.archived[item.id] ? 'Restore from archive' : 'Archive'}
                    >
                      <Archive className="w-3.5 h-3.5" strokeWidth={1.5} />
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleEditStart(item.id, item.title);
                      }}
                      className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-background/80 transition-colors"
                      aria-label="Rename meeting"
                      title="Rename"
                    >
                      <Pencil className="w-3.5 h-3.5" strokeWidth={1.5} />
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setDeleteModalState({ isOpen: true, itemId: item.id });
                      }}
                      className="p-1 rounded-md text-muted-foreground hover:text-destructive hover:bg-background/80 transition-colors"
                      aria-label="Delete meeting"
                      title="Delete"
                    >
                      <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                    </button>
                  </div>
                )}
              </div>

              {/* Project tags */}
              {isMeetingItem && (meetingMeta.tags[item.id]?.length ?? 0) > 0 && (
                <div className="flex flex-wrap gap-1 mt-1 ml-5">
                  {meetingMeta.tags[item.id].map(tag => (
                    <span
                      key={tag}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedTag(prev => prev === tag ? null : tag);
                      }}
                      className="px-1.5 py-0 text-[10px] leading-4 rounded bg-background/80 border border-border text-muted-foreground hover:text-foreground"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              )}

              {/* Inline quick tag picker */}
              {isMeetingItem && tagMenuMeetingId === item.id && (
                <div
                  className="mt-1.5 ml-5 p-1.5 rounded-md bg-popover border border-border flex flex-wrap gap-1"
                  onClick={(e) => e.stopPropagation()}
                >
                  {allTags.map(tag => {
                    const active = (meetingMeta.tags[item.id] || []).includes(tag);
                    return (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => setMeetingMeta(toggleMeetingTag(item.id, tag))}
                        className={`px-1.5 py-0.5 text-[10.5px] rounded border transition-colors ${
                          active
                            ? 'bg-primary text-primary-foreground border-primary'
                            : 'bg-background text-muted-foreground border-border hover:text-foreground'
                        }`}
                      >
                        {tag}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Show transcript match snippet if available */}
              {hasTranscriptMatch && (
                <div className="mt-1 ml-6 text-xs text-muted-foreground bg-card px-2 py-1 rounded-md border border-border line-clamp-2">
                  {matchingResult.matchContext}
                </div>
              )}
            </div>
          )}
        </div>
        {item.type === 'folder' && isExpanded && item.children && (
          <div>
            {item.children.map(child => renderItem(child, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="fixed top-0 left-0 h-screen z-40">
      <div
        style={{ width: isCollapsed ? 64 : sidebarWidth }}
        className={`relative h-screen bg-sidebar border-r border-border flex flex-col ${
          isResizingSidebar ? '' : 'transition-[width] duration-200'
        }`}
      >
        {!isCollapsed && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize sidebar"
            title="Drag to resize sidebar (double-click to reset)"
            onMouseDown={handleResizeStart}
            onDoubleClick={() => setSidebarWidth(256)}
            className="absolute top-0 right-0 bottom-0 w-1.5 cursor-col-resize z-50 group flex justify-end"
          >
            <div className={`w-px h-full transition-colors ${isResizingSidebar ? 'bg-foreground/40' : 'bg-transparent group-hover:bg-foreground/25'}`} />
          </div>
        )}
        {/* Header: brand + collapse toggle (when collapsed: app icon morphs to expand on hover) */}
        <div className={`flex-shrink-0 px-3 pt-3 pb-2 flex items-center ${isCollapsed ? 'justify-center' : 'justify-between'}`}>
          {!isCollapsed && <Logo isCollapsed={isCollapsed} />}
          {isCollapsed ? (
            <button
              type="button"
              onClick={toggleCollapse}
              className="group relative w-8 h-8 flex items-center justify-center rounded-lg hover:bg-raised transition-colors"
              aria-label="Expand sidebar"
              title="Open sidebar"
            >
              <MeetilyMark className="w-6 h-6 transition-[opacity,transform] duration-150 group-hover:opacity-0 group-hover:scale-90" />
              <PanelLeftOpen
                className="w-4 h-4 text-foreground absolute opacity-0 scale-90 transition-[opacity,transform] duration-150 group-hover:opacity-100 group-hover:scale-100"
                strokeWidth={1.5}
              />
            </button>
          ) : (
            <button
              type="button"
              onClick={toggleCollapse}
              className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-raised transition-colors"
              aria-label="Collapse sidebar"
              title="Collapse sidebar"
            >
              <PanelLeftClose className="w-4 h-4" strokeWidth={1.5} />
            </button>
          )}
        </div>

        {/* Top primary action + Search */}
        {!isCollapsed && (
          <div className="flex-shrink-0 px-3 pb-2 space-y-2">
            <button
              onClick={() => {
                if (isRecording) {
                  router.push('/');
                } else {
                  handleRecordingToggle();
                }
              }}
              className={`group w-full h-9 flex items-center justify-center gap-2 px-3 text-[13.5px] font-medium rounded-lg active:scale-[0.98] transition-[background-color,color,transform] duration-150 ${
                isRecording
                  ? 'bg-rec/15 text-rec hover:bg-rec/25 border border-rec/25 cursor-pointer'
                  : 'bg-primary text-primary-foreground hover:bg-rec hover:text-rec-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]'
              }`}
            >
              {isRecording ? (
                <>
                  <span className={`w-2 h-2 rounded-full bg-rec flex-shrink-0 ${!isPaused ? 'rec-dot-live' : 'opacity-60'}`} />
                  <span className="truncate">{pathname !== '/' ? 'Return to live' : isPaused ? 'Recording paused' : 'Recording live'}</span>
                  <span className="ml-auto flex items-center gap-1.5 flex-shrink-0">
                    {!isPaused && (
                      <span className="inline-flex items-end gap-[2px] h-3 opacity-80" aria-hidden="true">
                        <span className="w-[2px] h-full rounded-full bg-rec rec-eq-bar" />
                        <span className="w-[2px] h-full rounded-full bg-rec rec-eq-bar rec-eq-bar-2" />
                        <span className="w-[2px] h-full rounded-full bg-rec rec-eq-bar rec-eq-bar-3" />
                      </span>
                    )}
                    {formattedLiveTimer && (
                      <span className="text-[11.5px] font-mono tabular-nums opacity-90">
                        {formattedLiveTimer}
                      </span>
                    )}
                  </span>
                </>
              ) : (
                <>
                  <span className="w-2 h-2 rounded-full bg-rec group-hover:bg-rec-foreground transition-colors duration-150" />
                  <span>New recording</span>
                </>
              )}
            </button>

            <div className="relative">
              <InputGroup className="bg-background/70 border-border rounded-lg h-8">
                <InputGroupInput
                  placeholder="Search meetings"
                  className="text-[13px] placeholder:text-muted-foreground"
                  value={searchQuery}
                  onChange={(e) => handleSearchChange(e.target.value)}
                />
                <InputGroupAddon>
                  <SearchIcon className="w-3.5 h-3.5 text-muted-foreground" strokeWidth={1.5} />
                </InputGroupAddon>
                {searchQuery && (
                  <InputGroupAddon align={'inline-end'}>
                    <InputGroupButton onClick={() => handleSearchChange('')}>
                      <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                    </InputGroupButton>
                  </InputGroupAddon>
                )}
              </InputGroup>
            </div>

            {/* Compact filter strip: Starred / Project tags / Archived */}
            <div className="flex items-center gap-1 flex-wrap pt-0.5">
              <button
                type="button"
                onClick={() => setStarredOnly(v => !v)}
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] border transition-colors ${
                  starredOnly
                    ? 'bg-amber-500/15 text-amber-500 border-amber-500/30'
                    : 'bg-background/60 text-muted-foreground border-border hover:text-foreground'
                }`}
                title="Filter favorite meetings"
              >
                <Star className="w-2.5 h-2.5" fill={starredOnly ? 'currentColor' : 'none'} />
                <span>Starred</span>
              </button>

              {selectedTag && (
                <button
                  type="button"
                  onClick={() => setSelectedTag(null)}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] bg-primary text-primary-foreground border border-primary"
                  title="Clear tag filter"
                >
                  <span>{selectedTag}</span>
                  <X className="w-2.5 h-2.5" />
                </button>
              )}

              {(archivedCount > 0 || showArchived) && (
                <button
                  type="button"
                  onClick={() => setShowArchived(v => !v)}
                  className={`ml-auto inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] border transition-colors ${
                    showArchived
                      ? 'bg-raised text-foreground border-foreground/25 font-medium'
                      : 'bg-background/60 text-muted-foreground border-border hover:text-foreground'
                  }`}
                  title={showArchived ? 'Return to active meetings' : 'Show archived meetings'}
                >
                  <Archive className="w-3 h-3" strokeWidth={1.5} />
                  <span>{showArchived ? 'Back to active' : `Archive ${archivedCount}`}</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Main content - separated Linear zones: Workspace Nav + Meetings */}
        <div className="flex-1 flex flex-col min-h-0">
          {renderCollapsedIcons()}

          {/* Workspace navigation */}
          {!isCollapsed && (
            <div className="flex-shrink-0 px-3 pt-1 pb-2 space-y-0.5">
              <button
                type="button"
                onClick={() => router.push('/')}
                className={`relative w-full flex items-center gap-2 px-2.5 h-8 rounded-md text-[13px] font-medium transition-colors ${
                  pathname === '/'
                    ? 'text-foreground'
                    : 'text-foreground/75 hover:bg-raised/60 hover:text-foreground'
                }`}
              >
                {pathname === '/' && (
                  <motion.span
                    layoutId="sidebar-nav-pill"
                    transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                    className="absolute inset-0 rounded-md bg-raised -z-0"
                  />
                )}
                <Home className="w-4 h-4 text-muted-foreground relative z-10" strokeWidth={1.5} />
                <span className="relative z-10">Overview</span>
              </button>

              <button
                type="button"
                onClick={() => router.push('/tasks')}
                className={`relative w-full flex items-center gap-2 px-2.5 h-8 rounded-md text-[13px] font-medium transition-colors ${
                  pathname === '/tasks'
                    ? 'text-foreground'
                    : 'text-foreground/75 hover:bg-raised/60 hover:text-foreground'
                }`}
              >
                {pathname === '/tasks' && (
                  <motion.span
                    layoutId="sidebar-nav-pill"
                    transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                    className="absolute inset-0 rounded-md bg-raised -z-0"
                  />
                )}
                <CheckSquare className="w-4 h-4 text-muted-foreground relative z-10" strokeWidth={1.5} />
                <span className="relative z-10">Tasks</span>
              </button>

              {betaFeatures.importAndRetranscribe && (
                <button
                  type="button"
                  onClick={() => openImportDialog()}
                  className="w-full flex items-center gap-2 px-2.5 h-8 rounded-md text-[13px] font-medium text-foreground/75 hover:bg-raised/60 hover:text-foreground transition-colors"
                >
                  <Upload className="w-4 h-4 text-muted-foreground" strokeWidth={1.5} />
                  <span>Import audio</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => pathname === '/feedback' ? router.replace('/settings') : router.push('/settings')}
                className={`relative w-full flex items-center gap-2 px-2.5 h-8 rounded-md text-[13px] font-medium transition-colors ${
                  pathname === '/settings'
                    ? 'text-foreground'
                    : 'text-foreground/75 hover:bg-raised/60 hover:text-foreground'
                }`}
              >
                {pathname === '/settings' && (
                  <motion.span
                    layoutId="sidebar-nav-pill"
                    transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                    className="absolute inset-0 rounded-md bg-raised -z-0"
                  />
                )}
                <Settings className="w-4 h-4 text-muted-foreground relative z-10" strokeWidth={1.5} />
                <span className="relative z-10">Settings</span>
              </button>
            </div>
          )}

          {/* Hairline divider + Meetings section */}
          {!isCollapsed && (
            <div className="flex-1 flex flex-col min-h-0 border-t border-border pt-3">
              <div className="flex-shrink-0 px-3 pb-1.5">
                {filteredSidebarItems.filter(item => item.type === 'folder').map(item => (
                  <div key={item.id} className="flex items-center justify-between px-2.5">
                    <span className="text-[11.5px] font-medium text-muted-foreground">Meetings</span>
                    <div className="flex items-center gap-1.5">
                      {item.id === 'meetings' && (
                        <button
                          type="button"
                          onClick={toggleHideShortCalls}
                          title={hideShortCalls ? 'Mostra anche call brevi (<2 min)' : 'Nascondi call brevi (<2 min)'}
                          className={`px-1.5 py-0.5 rounded text-[10px] font-mono border transition-colors ${
                            hideShortCalls
                              ? 'border-foreground/40 bg-raised text-foreground'
                              : 'border-transparent text-muted-foreground/70 hover:text-foreground hover:bg-raised/60'
                          }`}
                        >
                          {hideShortCalls ? 'No <2m' : '<2m'}
                        </button>
                      )}
                      {searchQuery && item.id === 'meetings' && isSearching ? (
                        <span className="text-[11px] font-mono text-muted-foreground">Searching…</span>
                      ) : (
                        <span className="text-[11px] font-mono tabular-nums text-muted-foreground/80">
                          {item.children?.length ?? 0}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex-1 overflow-y-auto custom-scrollbar min-h-0 px-3 pb-2">
                {filteredSidebarItems
                  .filter(item => item.type === 'folder' && expandedFolders.has(item.id) && item.children)
                  .map(item => (
                    <div key={`${item.id}-children`}>
                      {/* Fork: merge meetings */}
                      {item.id === 'meetings' && mergeSelection.length > 0 && (
                        <MergeBar
                          selection={mergeSelection}
                          onCancel={() => setMergeSelection([])}
                          onMerged={async (meetingId) => {
                            setMergeSelection([]);
                            await refetchMeetings();
                            router.push(`/meeting-details?id=${meetingId}`);
                          }}
                        />
                      )}
                      {(() => {
                        const createdById = new Map(meetings.map((m) => [m.id, m.created_at]));
                        const now = new Date();
                        const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
                        const dayMs = 86400_000;

                        const getBucket = (id: string): string => {
                          const iso = createdById.get(id);
                          if (!iso) return 'Earlier';
                          const ts = new Date(iso).getTime();
                          if (Number.isNaN(ts)) return 'Earlier';
                          if (ts >= todayStart) return 'Today';
                          if (ts >= todayStart - dayMs) return 'Yesterday';
                          if (ts >= todayStart - 7 * dayMs) return 'Previous 7 days';
                          if (ts >= todayStart - 30 * dayMs) return 'Previous 30 days';
                          return new Date(ts).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
                        };

                        const groups: Array<{ label: string; items: SidebarItem[] }> = [];
                        for (const child of item.children!) {
                          const label = getBucket(child.id);
                          const existing = groups.find((g) => g.label === label);
                          if (existing) {
                            existing.items.push(child);
                          } else {
                            groups.push({ label, items: [child] });
                          }
                        }

                        // If no meeting has a date (e.g. search fallback), render flat
                        if (groups.length === 1 && groups[0].label === 'Earlier') {
                          return item.children!.map((child) => renderItem(child, 1));
                        }

                        return groups.map((group) => (
                          <div key={group.label} className="mb-2">
                            <div className="px-2.5 pt-2 pb-1 text-[10.5px] font-medium text-muted-foreground/70 select-none">
                              {group.label}
                            </div>
                            {group.items.map((child) => renderItem(child, 1))}
                          </div>
                        ));
                      })()}
                    </div>
                  ))}
              </div>
            </div>
          )}
        </div>

        {/* Minimal Linear footer: post-meeting progress + theme switch + version */}
        {!isCollapsed && (
          <div className="flex-shrink-0 px-3 py-2 border-t border-border space-y-1.5">
            <ProgressCard />
            <div className="flex items-center justify-between gap-2 px-1">
              <button
                type="button"
                onClick={toggleTheme}
                className="h-7 px-2 inline-flex items-center gap-1.5 rounded-md text-xs text-muted-foreground hover:text-foreground hover:bg-raised/70 transition-colors"
                aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              >
                {theme === 'dark' ? (
                  <>
                    <Sun className="w-3.5 h-3.5" strokeWidth={1.5} />
                    <span>Light</span>
                  </>
                ) : (
                  <>
                    <Moon className="w-3.5 h-3.5" strokeWidth={1.5} />
                    <span>Dark</span>
                  </>
                )}
              </button>
              <span className="text-[11px] font-mono tabular-nums text-muted-foreground/75">v0.5.0</span>
            </div>
          </div>
        )}
      </div>

      {/* Confirmation Modal for Delete */}
      <ConfirmationModal
        isOpen={deleteModalState.isOpen}
        text="Are you sure you want to delete this meeting? This action cannot be undone."
        onConfirm={handleDeleteConfirm}
        onCancel={() => setDeleteModalState({ isOpen: false, itemId: null })}
      />

      {/* Edit Meeting Title Modal */}
      <Dialog open={editModalState.isOpen} onOpenChange={(open) => {
        if (!open) handleEditCancel();
      }}>
        <DialogContent className="sm:max-w-[425px] bg-card border-border">
          <VisuallyHidden>
            <DialogTitle>Rename meeting</DialogTitle>
          </VisuallyHidden>
          <div className="py-2">
            <h3 className="text-base font-medium text-foreground mb-4">Rename meeting</h3>
            <div>
              <label htmlFor="meeting-title" className="block text-xs font-medium text-muted-foreground mb-1.5">
                Meeting title
              </label>
              <input
                id="meeting-title"
                type="text"
                value={editingTitle}
                onChange={(e) => setEditingTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    handleEditConfirm();
                  } else if (e.key === 'Escape') {
                    handleEditCancel();
                  }
                }}
                className="w-full h-9 px-3 text-sm bg-background text-foreground border border-border rounded-lg focus:outline-none focus:ring-1 focus:ring-ring"
                placeholder="Meeting title"
                autoFocus
              />
            </div>
          </div>
          <DialogFooter>
            <button
              onClick={handleEditCancel}
              className="h-8 px-3 text-xs font-medium text-foreground/80 bg-raised hover:bg-raised/80 rounded-lg transition-colors"
            >
              Cancel
            </button>
            <button
              onClick={handleEditConfirm}
              className="h-8 px-3 text-xs font-medium text-primary-foreground bg-primary hover:opacity-90 rounded-lg transition-colors"
            >
              Save
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default Sidebar;
