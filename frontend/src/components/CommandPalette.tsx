'use client';

import React, { useEffect, useMemo, useState, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import { Search, Mic, Home, Settings, Sun, Moon, Upload, FileText, CornerDownLeft, MessageSquareText, Sparkles, Loader2 } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { useSidebar } from '@/components/Sidebar/SidebarProvider';
import { useTheme } from '@/contexts/ThemeContext';
import { useImportDialog } from '@/contexts/ImportDialogContext';
import { useConfig } from '@/contexts/ConfigContext';
import { useRecordingState } from '@/contexts/RecordingStateContext';

interface CommandItem {
  id: string;
  label: string;
  subtitle?: string;
  section: 'AI' | 'Meetings' | 'Transcripts' | 'Actions';
  meta?: string;
  icon: React.ReactNode;
  run: () => void;
}

interface TranscriptMatch {
  id: string;
  title: string;
  matchContext: string;
  timestamp: string;
}

export const OPEN_COMMAND_PALETTE_EVENT = 'meetily-open-command-palette';

export function openCommandPalette() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(OPEN_COMMAND_PALETTE_EVENT));
  }
}

export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [transcriptMatches, setTranscriptMatches] = useState<TranscriptMatch[]>([]);
  const [searchingTranscripts, setSearchingTranscripts] = useState(false);
  const [aiAnswer, setAiAnswer] = useState<string | null>(null);
  const [askingAi, setAskingAi] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const router = useRouter();
  const { meetings, setCurrentMeeting, handleRecordingToggle } = useSidebar();
  const { theme, toggleTheme } = useTheme();
  const { openImportDialog } = useImportDialog();
  const { betaFeatures } = useConfig();
  const { isRecording } = useRecordingState();

  useEffect(() => {
    try {
      if (new URLSearchParams(window.location.search).get('palette') === '1') {
        setOpen(true);
      }
    } catch {
      // Ignore URL parse errors
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((prev) => !prev);
      } else if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener(OPEN_COMMAND_PALETTE_EVENT, onOpen);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener(OPEN_COMMAND_PALETTE_EVENT, onOpen);
    };
  }, []);

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelectedIndex(0);
      setTranscriptMatches([]);
      setAiAnswer(null);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  // Debounced cross-meeting transcript search
  useEffect(() => {
    const q = query.trim();
    if (!open || q.length < 2) {
      setTranscriptMatches([]);
      setSearchingTranscripts(false);
      return;
    }
    if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return;
    let cancelled = false;
    setSearchingTranscripts(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await invoke<TranscriptMatch[]>('api_search_transcripts', { query: q, authToken: null });
        if (!cancelled && Array.isArray(res)) {
          setTranscriptMatches(res.slice(0, 8));
        }
      } catch {
        if (!cancelled) setTranscriptMatches([]);
      } finally {
        if (!cancelled) setSearchingTranscripts(false);
      }
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, open]);

  const items = useMemo<CommandItem[]>(() => {
    const actions: CommandItem[] = [
      {
        id: 'action-record',
        label: isRecording ? 'Recording in progress' : 'Start new recording',
        section: 'Actions',
        meta: 'Record',
        icon: <Mic className="w-4 h-4 text-rec" strokeWidth={1.5} />,
        run: () => {
          if (!isRecording) handleRecordingToggle();
        },
      },
      {
        id: 'action-overview',
        label: 'Go to Overview',
        section: 'Actions',
        meta: 'Home',
        icon: <Home className="w-4 h-4 text-muted-foreground" strokeWidth={1.5} />,
        run: () => router.push('/'),
      },
      {
        id: 'action-settings',
        label: 'Open Settings',
        section: 'Actions',
        meta: 'Preferences',
        icon: <Settings className="w-4 h-4 text-muted-foreground" strokeWidth={1.5} />,
        run: () => router.push('/settings'),
      },
      {
        id: 'action-theme',
        label: theme === 'dark' ? 'Switch to Light theme' : 'Switch to Dark theme',
        section: 'Actions',
        meta: theme === 'dark' ? 'Light' : 'Dark',
        icon:
          theme === 'dark' ? (
            <Sun className="w-4 h-4 text-muted-foreground" strokeWidth={1.5} />
          ) : (
            <Moon className="w-4 h-4 text-muted-foreground" strokeWidth={1.5} />
          ),
        run: () => toggleTheme(),
      },
    ];

    if (betaFeatures.importAndRetranscribe) {
      actions.push({
        id: 'action-import',
        label: 'Import audio file',
        section: 'Actions',
        meta: 'Import',
        icon: <Upload className="w-4 h-4 text-muted-foreground" strokeWidth={1.5} />,
        run: () => openImportDialog(),
      });
    }

    const meetingItems: CommandItem[] = meetings.slice(0, 30).map((m) => ({
      id: `meeting-${m.id}`,
      label: m.title,
      section: 'Meetings',
      meta: m.created_at
        ? new Date(m.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
        : undefined,
      icon: <FileText className="w-4 h-4 text-muted-foreground" strokeWidth={1.5} />,
      run: () => {
        setCurrentMeeting({ id: m.id, title: m.title, created_at: m.created_at });
        router.push(`/meeting-details?id=${m.id}`);
      },
    }));

    const q = query.trim().toLowerCase();

    const aiItems: CommandItem[] = q.length >= 4 ? [{
      id: 'ai-ask-cross-meetings',
      label: `Chiedi all'AI su tutti i meeting: "${query.trim()}"`,
      section: 'AI',
      meta: 'Cross-meeting',
      icon: <Sparkles className="w-4 h-4 text-rec" strokeWidth={1.5} />,
      run: () => {
        if (askingAi) return;
        setAskingAi(true);
        setAiAnswer(null);
        invoke<{ answer: string }>('api_ask_meetings', { question: query.trim() })
          .then((res) => setAiAnswer(res.answer))
          .catch((e) => setAiAnswer(`Errore AI: ${String(e)}`))
          .finally(() => setAskingAi(false));
      },
    }] : [];

    const transcriptItems: CommandItem[] = transcriptMatches.map((m, idx) => ({
      id: `tx-${m.id}-${idx}`,
      label: m.title,
      subtitle: m.matchContext,
      section: 'Transcripts',
      meta: m.timestamp || undefined,
      icon: <MessageSquareText className="w-4 h-4 text-muted-foreground shrink-0" strokeWidth={1.5} />,
      run: () => {
        setCurrentMeeting({ id: m.id, title: m.title });
        router.push(`/meeting-details?id=${m.id}`);
      },
    }));

    if (!q) return [...actions, ...meetingItems].slice(0, 12);

    // Relevance ranking: prefix match > title contains > actions
    const rankedMeetings = meetings
      .filter((m) => (m.title || '').toLowerCase().includes(q))
      .sort((a, b) => {
        const aStarts = (a.title || '').toLowerCase().startsWith(q) ? 0 : 1;
        const bStarts = (b.title || '').toLowerCase().startsWith(q) ? 0 : 1;
        return aStarts - bStarts;
      })
      .slice(0, 10)
      .map<CommandItem>((m) => ({
        id: `meeting-${m.id}`,
        label: m.title,
        section: 'Meetings',
        meta: m.created_at
          ? new Date(m.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
          : undefined,
        icon: <FileText className="w-4 h-4 text-muted-foreground" strokeWidth={1.5} />,
        run: () => {
          setCurrentMeeting({ id: m.id, title: m.title, created_at: m.created_at });
          router.push(`/meeting-details?id=${m.id}`);
        },
      }));

    const matchedActions = actions.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        (item.meta && item.meta.toLowerCase().includes(q))
    );

    return [...aiItems, ...rankedMeetings, ...transcriptItems, ...matchedActions];
  }, [
    isRecording,
    handleRecordingToggle,
    router,
    theme,
    toggleTheme,
    betaFeatures.importAndRetranscribe,
    openImportDialog,
    meetings,
    setCurrentMeeting,
    query,
    transcriptMatches,
    askingAi,
  ]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  const execute = (item?: CommandItem) => {
    if (!item) return;
    if (item.section !== 'AI') setOpen(false);
    item.run();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((i) => (items.length ? (i + 1) % items.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((i) => (items.length ? (i - 1 + items.length) % items.length : 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      execute(items[selectedIndex]);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14 }}
          className="fixed inset-0 z-[100] flex items-start justify-center pt-[16vh] px-4 bg-primary/50 backdrop-blur-[2px]"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.98, y: -6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.98, y: -4 }}
            transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            className="w-full max-w-[540px] rounded-xl border border-border bg-card shadow-[0_16px_48px_rgba(0,0,0,0.45)] overflow-hidden"
          >
            {/* Search input */}
            <div className="flex items-center gap-2.5 px-3.5 h-12 border-b border-border">
              <Search className="w-4 h-4 text-muted-foreground shrink-0" strokeWidth={1.5} />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Cerca meeting, frasi nei transcript o chiedi all'AI…"
                className="flex-1 bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
              />
              {(searchingTranscripts || askingAi) && (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-muted-foreground shrink-0" />
              )}
              <kbd className="px-1.5 py-0.5 text-[10px] font-mono text-muted-foreground bg-raised border border-border rounded">
                ESC
              </kbd>
            </div>

            {/* Inline AI cross-meeting answer */}
            {aiAnswer && (
              <div className="px-3.5 py-2.5 border-b border-border bg-background/70 text-xs text-foreground whitespace-pre-wrap leading-relaxed max-h-40 overflow-y-auto custom-scrollbar">
                {aiAnswer}
              </div>
            )}

            {/* Results */}
            <div className="max-h-[340px] overflow-y-auto custom-scrollbar py-1.5">
              {items.length === 0 ? (
                <div className="px-4 py-8 text-center text-xs text-muted-foreground">
                  No matching commands or meetings
                </div>
              ) : (
                items.map((item, idx) => {
                  const prevSection = idx > 0 ? items[idx - 1].section : null;
                  const showHeader = item.section !== prevSection;
                  const active = idx === selectedIndex;

                  return (
                    <React.Fragment key={item.id}>
                      {showHeader && (
                        <div className="px-3.5 pt-2 pb-1 text-[11px] font-medium text-muted-foreground">
                          {item.section}
                        </div>
                      )}
                      <button
                        type="button"
                        onMouseEnter={() => setSelectedIndex(idx)}
                        onClick={() => execute(item)}
                        className={`w-full px-3.5 py-2 min-h-9 flex items-center gap-2.5 text-left text-[13px] transition-colors ${
                          active ? 'bg-raised text-foreground' : 'text-foreground/80 hover:bg-raised/60'
                        }`}
                      >
                        <span className="shrink-0">{item.icon}</span>
                        <div className="flex-1 min-w-0">
                          <div className="truncate">{item.label}</div>
                          {item.subtitle && (
                            <div className="text-[11px] text-muted-foreground truncate mt-0.5">
                              {item.subtitle}
                            </div>
                          )}
                        </div>
                        {item.meta && (
                          <span className="text-[11px] font-mono tabular-nums text-muted-foreground shrink-0">
                            {item.meta}
                          </span>
                        )}
                        {active && (
                          <CornerDownLeft className="w-3.5 h-3.5 text-muted-foreground shrink-0" strokeWidth={1.5} />
                        )}
                      </button>
                    </React.Fragment>
                  );
                })
              )}
            </div>

            {/* Footer hint */}
            <div className="flex items-center justify-between px-3.5 h-8 border-t border-border bg-sidebar/60 text-[11px] text-muted-foreground">
              <span className="flex items-center gap-2">
                <kbd className="font-mono">↑↓</kbd> Navigate
                <kbd className="font-mono ml-2">↵</kbd> Open
              </span>
              <span className="font-mono">Meetily</span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
