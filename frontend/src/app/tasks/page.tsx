'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { motion } from 'framer-motion';
import { invoke } from '@tauri-apps/api/core';
import { writeTextFile } from '@tauri-apps/plugin-fs';
import { toast } from 'sonner';
import {
  ArrowUpRight,
  BookOpen,
  Check,
  CheckSquare,
  ExternalLink,
  Loader2,
  RefreshCw,
  Send,
} from 'lucide-react';
import { useSidebar } from '@/components/Sidebar/SidebarProvider';
import { getObsidianVaultPath } from '@/lib/obsidian';

interface ActionItem {
  id: string;
  meeting_id: string;
  meeting_title: string;
  meeting_date: string;
  text: string;
  completed: boolean;
  owner?: string | null;
}

interface NotionOutcome {
  status: string;
  summary_url?: string | null;
  tasks_created?: number | null;
  tasks_existing?: number | null;
  note?: string | null;
}

const DONE_STORAGE_KEY = 'meetily_action_items_done';
const NOTION_URLS_KEY = 'meetily_meeting_notion_urls';

function loadDoneMap(): Record<string, boolean> {
  if (typeof window === 'undefined') return {};
  try {
    return JSON.parse(localStorage.getItem(DONE_STORAGE_KEY) || '{}');
  } catch {
    return {};
  }
}

function loadNotionUrlMap(): Record<string, string> {
  if (typeof window === 'undefined') return {};
  try {
    return JSON.parse(localStorage.getItem(NOTION_URLS_KEY) || '{}');
  } catch {
    return {};
  }
}

export default function TasksPage() {
  const router = useRouter();
  const { setCurrentMeeting } = useSidebar();
  const [items, setItems] = useState<ActionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'open' | 'completed' | 'all'>('open');
  const [doneMap, setDoneMap] = useState<Record<string, boolean>>({});
  const [notionUrls, setNotionUrls] = useState<Record<string, string>>({});
  const [syncingMeetingId, setSyncingMeetingId] = useState<string | null>(null);

  const fetchItems = useCallback(async () => {
    setLoading(true);
    try {
      if (typeof window !== 'undefined' && !('__TAURI_INTERNALS__' in window)) {
        setItems([]);
        return;
      }
      const data = await invoke<ActionItem[]>('api_list_action_items');
      setItems(data || []);
    } catch (err) {
      console.error('Failed to load action items:', err);
      toast.error('Failed to load action items');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setDoneMap(loadDoneMap());
    setNotionUrls(loadNotionUrlMap());
    void fetchItems();
  }, [fetchItems]);

  const isItemDone = useCallback(
    (item: ActionItem) => (item.id in doneMap ? doneMap[item.id] : item.completed),
    [doneMap]
  );

  const toggleItem = (item: ActionItem) => {
    const next = !isItemDone(item);
    const updated = { ...doneMap, [item.id]: next };
    setDoneMap(updated);
    try {
      localStorage.setItem(DONE_STORAGE_KEY, JSON.stringify(updated));
    } catch {
      // Ignore storage errors
    }
  };

  const filteredItems = useMemo(() => {
    return items.filter((item) => {
      const done = isItemDone(item);
      if (filter === 'open') return !done;
      if (filter === 'completed') return done;
      return true;
    });
  }, [items, filter, isItemDone]);

  const groupedByMeeting = useMemo(() => {
    const map = new Map<
      string,
      { meeting_id: string; meeting_title: string; meeting_date: string; tasks: ActionItem[] }
    >();
    for (const item of filteredItems) {
      let group = map.get(item.meeting_id);
      if (!group) {
        group = {
          meeting_id: item.meeting_id,
          meeting_title: item.meeting_title,
          meeting_date: item.meeting_date,
          tasks: [],
        };
        map.set(item.meeting_id, group);
      }
      group.tasks.push(item);
    }
    return Array.from(map.values());
  }, [filteredItems]);

  const openCount = useMemo(() => items.filter((i) => !isItemDone(i)).length, [items, isItemDone]);

  const handleSyncNotion = async (meetingId: string) => {
    setSyncingMeetingId(meetingId);
    try {
      const outcome = await invoke<NotionOutcome>('api_sync_meeting_to_notion', { meetingId });
      if (outcome.summary_url) {
        const updated = { ...notionUrls, [meetingId]: outcome.summary_url };
        setNotionUrls(updated);
        try {
          localStorage.setItem(NOTION_URLS_KEY, JSON.stringify(updated));
        } catch {
          // Ignore storage errors
        }
        toast.success('Synced to Notion', {
          description:
            outcome.tasks_created != null
              ? `${outcome.tasks_created} tasks created in Notion`
              : 'Recap and tasks published to Notion',
        });
      } else {
        toast.info('Notion sync finished', {
          description: outcome.note || outcome.status,
        });
      }
    } catch (err) {
      toast.error('Notion sync failed', {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSyncingMeetingId(null);
    }
  };

  const handleOpenExternal = async (url: string) => {
    try {
      await invoke('open_external_url', { url });
    } catch {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  };

  const handleExportObsidianTasks = async () => {
    const vault = getObsidianVaultPath();
    if (!vault) {
      toast.error('Obsidian vault not configured', {
        description: 'Set your Obsidian vault folder in Settings -> General first.',
      });
      return;
    }
    try {
      const cleaned = vault.trim().replace(/[\\/]+$/, '');
      const sep = cleaned.includes('\\') ? '\\' : '/';
      const filePath = `${cleaned}${sep}Meetily Action Items.md`;
      const lines = [
        '---',
        'title: "Meetily Action Items"',
        'type: tasks',
        'source: meetily',
        '---',
        '',
        '# Action Items',
        '',
      ];
      for (const group of groupedByMeeting) {
        const dateStr = group.meeting_date ? new Date(group.meeting_date).toISOString().slice(0, 10) : '';
        lines.push(`## ${group.meeting_title}${dateStr ? ` (${dateStr})` : ''}`);
        for (const t of group.tasks) {
          const mark = isItemDone(t) ? 'x' : ' ';
          lines.push(`- [${mark}] ${t.text}`);
        }
        lines.push('');
      }
      await writeTextFile(filePath, lines.join('\n'));
      toast.success('Exported to Obsidian Tasks', { description: 'Meetily Action Items.md' });
    } catch (err) {
      toast.error('Failed to export Obsidian Tasks', {
        description: err instanceof Error ? err.message : String(err),
      });
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0.98, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
      className="h-screen overflow-y-auto custom-scrollbar bg-background text-foreground"
    >
      <div className="mx-auto max-w-[960px] px-8 py-8 space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-[22px] font-medium tracking-[-0.02em] text-foreground">
                Action Items
              </h1>
              <span className="font-mono text-xs tabular-nums px-2 py-0.5 rounded-md bg-card border border-border text-muted-foreground">
                {openCount} open
              </span>
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              Tasks extracted across your meeting summaries, ready for Notion or Obsidian Tasks.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleExportObsidianTasks}
              className="h-8 px-3 inline-flex items-center gap-1.5 rounded-md border border-border bg-card text-xs font-medium text-foreground/85 hover:text-foreground hover:bg-raised active:scale-[0.98] transition-all"
            >
              <BookOpen className="w-3.5 h-3.5 text-muted-foreground" strokeWidth={1.5} />
              <span>Export Obsidian</span>
            </button>
            <button
              type="button"
              onClick={() => void fetchItems()}
              disabled={loading}
              className="h-8 w-8 inline-flex items-center justify-center rounded-md border border-border bg-card text-muted-foreground hover:text-foreground hover:bg-raised active:scale-[0.98] transition-all"
              title="Refresh action items"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} strokeWidth={1.5} />
            </button>
          </div>
        </div>

        {/* Filter bar */}
        <div className="inline-flex items-center p-0.5 rounded-lg bg-card border border-border">
          {(['open', 'completed', 'all'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setFilter(tab)}
              className={`h-7 px-3 rounded-md text-xs font-medium capitalize transition-colors ${
                filter === tab
                  ? 'bg-raised text-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {tab}
            </button>
          ))}
        </div>

        {/* Grouped Task Lists */}
        {loading ? (
          <div className="space-y-3">
            <div className="h-24 rounded-lg bg-card border border-border animate-pulse" />
            <div className="h-24 rounded-lg bg-card border border-border animate-pulse" />
          </div>
        ) : groupedByMeeting.length === 0 ? (
          <div className="rounded-lg border border-border bg-card px-6 py-16 text-center space-y-2">
            <CheckSquare className="w-6 h-6 text-muted-foreground mx-auto" strokeWidth={1.5} />
            <p className="text-sm font-medium text-foreground">No {filter === 'all' ? '' : filter} action items</p>
            <p className="text-xs text-muted-foreground max-w-sm mx-auto">
              Generate a summary for any recorded meeting and its action items will appear here automatically.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {groupedByMeeting.map((group) => {
              const notionUrl = notionUrls[group.meeting_id];
              const isSyncing = syncingMeetingId === group.meeting_id;
              return (
                <div
                  key={group.meeting_id}
                  className="rounded-lg border border-border bg-card overflow-hidden"
                >
                  <div className="flex items-center justify-between gap-3 px-4 h-10 border-b border-border bg-background/40">
                    <button
                      type="button"
                      onClick={() => {
                        setCurrentMeeting({ id: group.meeting_id, title: group.meeting_title });
                        router.push(`/meeting-details?id=${encodeURIComponent(group.meeting_id)}`);
                      }}
                      className="group/m inline-flex items-center gap-2 min-w-0 text-left"
                    >
                      <span className="text-xs font-medium text-foreground truncate group-hover/m:underline">
                        {group.meeting_title}
                      </span>
                      {group.meeting_date && (
                        <span className="font-mono text-[10.5px] tabular-nums text-muted-foreground shrink-0">
                          {new Date(group.meeting_date).toLocaleDateString('en-US', {
                            month: 'short',
                            day: 'numeric',
                          })}
                        </span>
                      )}
                      <ArrowUpRight className="w-3 h-3 text-muted-foreground opacity-0 group-hover/m:opacity-100 transition-opacity shrink-0" strokeWidth={1.5} />
                    </button>

                    <div className="flex items-center gap-2 shrink-0">
                      {notionUrl ? (
                        <button
                          type="button"
                          onClick={() => void handleOpenExternal(notionUrl)}
                          className="h-6 px-2 inline-flex items-center gap-1 rounded border border-border bg-background text-[11px] font-medium text-foreground hover:bg-raised transition-colors"
                        >
                          <span>Open in Notion</span>
                          <ExternalLink className="w-3 h-3 text-muted-foreground" strokeWidth={1.5} />
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleSyncNotion(group.meeting_id)}
                          disabled={isSyncing}
                          className="h-6 px-2 inline-flex items-center gap-1 rounded border border-border bg-background text-[11px] font-medium text-muted-foreground hover:text-foreground hover:bg-raised disabled:opacity-50 transition-colors"
                          title="Create recap & tasks for this meeting in Notion"
                        >
                          {isSyncing ? (
                            <Loader2 className="w-3 h-3 animate-spin" strokeWidth={1.75} />
                          ) : (
                            <Send className="w-3 h-3" strokeWidth={1.5} />
                          )}
                          <span>{isSyncing ? 'Syncing...' : 'Sync to Notion'}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="divide-y divide-border">
                    {group.tasks.map((task) => {
                      const done = isItemDone(task);
                      return (
                        <div
                          key={task.id}
                          onClick={() => toggleItem(task)}
                          className="flex items-start gap-3 px-4 py-2.5 hover:bg-raised/40 cursor-pointer transition-colors"
                        >
                          <span
                            className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors ${
                              done
                                ? 'bg-foreground border-foreground text-background'
                                : 'border-border bg-background'
                            }`}
                          >
                            {done && <Check className="w-3 h-3" strokeWidth={2.5} />}
                          </span>
                          <span
                            className={`flex-1 text-[13px] leading-relaxed ${
                              done ? 'line-through text-muted-foreground' : 'text-foreground'
                            }`}
                          >
                            {task.text}
                          </span>
                          {task.owner && (
                            <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-background border border-border text-muted-foreground shrink-0">
                              {task.owner}
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </motion.div>
  );
}
