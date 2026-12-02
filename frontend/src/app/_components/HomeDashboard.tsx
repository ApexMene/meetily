'use client';

import { useEffect, useMemo, useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { invoke } from '@tauri-apps/api/core';
import { motion } from 'framer-motion';
import { ArrowUpRight, Mic, Volume2, Cpu, FileText, Upload, Search, RefreshCw, ChevronRight } from 'lucide-react';
import { useSidebar } from '@/components/Sidebar/SidebarProvider';
import { useConfig } from '@/contexts/ConfigContext';
import { useImportDialog } from '@/contexts/ImportDialogContext';
import { openCommandPalette } from '@/components/CommandPalette';
import { AskMeetingsCard } from '@/components/AskMeetingsCard';
import { MeetingsCalendarView } from '@/components/MeetingsCalendarView';
import {
  AudioDevice,
  fetchAudioDevices,
  encodeDeviceOption,
  decodeDeviceOption,
  deviceLabel,
} from '@/lib/audioDevices';

interface HomeDashboardProps {
  onStartRecording: () => void;
  isStarting: boolean;
  isDisabled: boolean;
}

function formatShortDate(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function formatShortTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

export function HomeDashboard({ onStartRecording, isStarting, isDisabled }: HomeDashboardProps) {
  const router = useRouter();
  const { meetings, setCurrentMeeting } = useSidebar();
  const { selectedDevices, setSelectedDevices, transcriptModelConfig, betaFeatures } = useConfig();
  const { openImportDialog } = useImportDialog();

  const [audioDevices, setAudioDevices] = useState<AudioDevice[]>([]);
  const [refreshingDevices, setRefreshingDevices] = useState(false);
  const [viewMode, setViewMode] = useState<'list' | 'calendar'>('list');

  const loadDevices = useCallback(async () => {
    if (typeof window !== 'undefined' && !('__TAURI_INTERNALS__' in window)) return;
    setRefreshingDevices(true);
    try {
      const list = await fetchAudioDevices();
      setAudioDevices(list);
    } catch {
      // Non-blocking when outside Tauri or audio backend busy
    } finally {
      setRefreshingDevices(false);
    }
  }, []);

  useEffect(() => {
    void loadDevices();
  }, [loadDevices]);

  const inputDevices = useMemo(
    () => audioDevices.filter((d) => d.device_type === 'Input'),
    [audioDevices]
  );
  const outputDevices = useMemo(
    () => audioDevices.filter((d) => d.device_type === 'Output'),
    [audioDevices]
  );

  const updateDevice = useCallback(
    async (kind: 'mic' | 'system', encoded: string) => {
      const decoded = decodeDeviceOption(encoded);
      if (decoded === undefined) return;
      const next = {
        micDevice: kind === 'mic' ? decoded : (selectedDevices?.micDevice ?? null),
        systemDevice: kind === 'system' ? decoded : (selectedDevices?.systemDevice ?? null),
      };
      setSelectedDevices(next);
      try {
        const current = await invoke<Record<string, unknown>>('get_recording_preferences');
        await invoke('set_recording_preferences', {
          preferences: {
            ...current,
            preferred_mic_device: next.micDevice,
            preferred_system_device: next.systemDevice,
          },
        });
      } catch {
        // Ignore persistence errors outside Tauri
      }
    },
    [selectedDevices, setSelectedDevices]
  );

  const stats = useMemo(() => {
    const now = Date.now();
    const weekMs = 7 * 24 * 60 * 60 * 1000;
    const monthMs = 30 * 24 * 60 * 60 * 1000;

    let thisWeek = 0;
    let thisMonth = 0;
    let lastRecorded: string | undefined;

    for (const m of meetings) {
      if (!m.created_at) continue;
      const t = new Date(m.created_at).getTime();
      if (Number.isNaN(t)) continue;
      if (!lastRecorded || t > new Date(lastRecorded).getTime()) {
        lastRecorded = m.created_at;
      }
      const diff = now - t;
      if (diff <= weekMs) thisWeek++;
      if (diff <= monthMs) thisMonth++;
    }

    const days: { key: string; label: string; count: number; isToday: boolean }[] = [];
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const countsByDay = new Map<string, number>();
    for (const m of meetings) {
      if (!m.created_at) continue;
      const d = new Date(m.created_at);
      if (Number.isNaN(d.getTime())) continue;
      const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
      countsByDay.set(key, (countsByDay.get(key) || 0) + 1);
    }
    for (let i = 13; i >= 0; i--) {
      const d = new Date(today.getTime() - i * 24 * 60 * 60 * 1000);
      const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
      days.push({
        key,
        label: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
        count: countsByDay.get(key) || 0,
        isToday: i === 0,
      });
    }
    const maxDay = Math.max(1, ...days.map((d) => d.count));

    return {
      thisWeek,
      thisMonth,
      total: meetings.length,
      lastRecorded,
      days,
      maxDay,
    };
  }, [meetings]);

  const recentMeetings = useMemo(() => meetings.slice(0, 8), [meetings]);

  const todayLabel = useMemo(() => {
    return new Date().toLocaleDateString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    });
  }, []);

  return (
    <div className="flex-1 overflow-y-auto custom-scrollbar">
      <motion.div
        initial={{ opacity: 0.99, y: 4 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
        className="mx-auto max-w-[1160px] px-8 py-7 space-y-6"
      >
        {/* Page title row */}
        <div className="flex items-end justify-between gap-4">
          <div>
            <h1 className="text-[22px] font-medium tracking-[-0.02em] text-foreground">
              Overview
            </h1>
            <p className="text-[13px] text-muted-foreground mt-0.5 font-mono tabular-nums">
              {todayLabel}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => openCommandPalette()}
              className="h-8 px-2.5 inline-flex items-center gap-2 rounded-md text-xs text-muted-foreground bg-card border border-border hover:text-foreground hover:bg-raised active:scale-[0.98] transition-[background-color,color,transform] duration-150"
              title="Open command palette (Ctrl+K)"
            >
              <Search className="w-3.5 h-3.5" strokeWidth={1.5} />
              <span className="hidden sm:inline">Search</span>
              <kbd className="px-1 py-0.5 text-[10px] font-mono bg-raised border border-border rounded text-muted-foreground">
                Ctrl K
              </kbd>
            </button>
            {betaFeatures.importAndRetranscribe && (
              <button
                type="button"
                onClick={() => openImportDialog()}
                className="h-8 px-3 inline-flex items-center gap-1.5 rounded-md text-xs font-medium text-foreground/85 bg-card border border-border hover:bg-raised active:scale-[0.98] transition-[background-color,transform] duration-150"
              >
                <Upload className="w-3.5 h-3.5 text-muted-foreground" strokeWidth={1.5} />
                <span>Import audio</span>
              </button>
            )}
            <button
              type="button"
              onClick={onStartRecording}
              disabled={isStarting || isDisabled}
              className="group h-8 px-3.5 inline-flex items-center gap-2 rounded-md text-xs font-medium bg-primary text-primary-foreground hover:!bg-rec hover:!text-white active:scale-[0.98] disabled:opacity-50 transition-[background-color,color,transform] duration-150 shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]"
            >
              <span className="w-2 h-2 rounded-full bg-rec group-hover:bg-white shrink-0 transition-colors duration-150" aria-hidden="true" />
              <span>{isStarting ? 'Starting…' : 'Record now'}</span>
            </button>
          </div>
        </div>

        {/* Metric strip: 3 clean Linear stat cells + 14-day activity cadence */}
        <div className="grid grid-cols-1 md:grid-cols-4 rounded-lg border border-border bg-card divide-y md:divide-y-0 md:divide-x divide-border">
          <div className="px-5 py-4 transition-colors hover:bg-raised/30">
            <div className="text-xs text-muted-foreground">This week</div>
            <div className="mt-1.5 text-[28px] leading-none font-medium tracking-[-0.02em] font-mono tabular-nums text-foreground">
              {stats.thisWeek}
            </div>
            <div className="mt-2 text-[11px] text-muted-foreground">Last 7 days</div>
          </div>

          <div className="px-5 py-4 transition-colors hover:bg-raised/30">
            <div className="text-xs text-muted-foreground">This month</div>
            <div className="mt-1.5 text-[28px] leading-none font-medium tracking-[-0.02em] font-mono tabular-nums text-foreground">
              {stats.thisMonth}
            </div>
            <div className="mt-2 text-[11px] text-muted-foreground">Last 30 days</div>
          </div>

          <div className="px-5 py-4 transition-colors hover:bg-raised/30">
            <div className="text-xs text-muted-foreground">Total meetings</div>
            <div className="mt-1.5 text-[28px] leading-none font-medium tracking-[-0.02em] font-mono tabular-nums text-foreground">
              {stats.total}
            </div>
            <div className="mt-2 text-[11px] text-muted-foreground font-mono tabular-nums">
              {stats.lastRecorded ? `Last ${formatShortDate(stats.lastRecorded)}` : 'No recordings yet'}
            </div>
          </div>

          <div className="px-5 py-4 flex flex-col justify-between transition-colors hover:bg-raised/30">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>14-day cadence</span>
              <span className="font-mono text-[10px] tabular-nums">Today</span>
            </div>
            <div className="mt-3 h-10 flex items-end gap-1">
              {stats.days.map((day) => {
                const pct = day.count === 0 ? 10 : Math.max(22, Math.round((day.count / stats.maxDay) * 100));
                return (
                  <div
                    key={day.key}
                    title={`${day.label}: ${day.count} ${day.count === 1 ? 'meeting' : 'meetings'}`}
                    className="flex-1 h-full flex items-end group/bar"
                  >
                    <div
                      className={`w-full rounded-[2px] transition-[height,background-color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                        day.isToday && day.count > 0
                          ? 'bg-rec'
                          : day.count > 0
                            ? 'bg-foreground/70 group-hover/bar:bg-foreground'
                            : 'bg-border group-hover/bar:bg-foreground/25'
                      }`}
                      style={{ height: `${pct}%` }}
                    />
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Ask Your Meetings — cross-meeting local Q&A */}
        <AskMeetingsCard />

        {/* Asymmetric Linear workspace: Recent meetings (List | Calendar) + Capture desk */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
          {/* Left: Recent meetings list or Notion-style Week/Month Calendar */}
          <div className={`${viewMode === 'calendar' ? 'lg:col-span-3' : 'lg:col-span-2'} rounded-lg border border-border bg-card overflow-hidden`}>
            <div className="flex items-center justify-between gap-3 px-4 h-10 border-b border-border">
              <div className="flex items-center gap-2.5">
                <span className="text-xs font-medium text-foreground">
                  {viewMode === 'calendar' ? 'Meetings calendar' : 'Recent meetings'}
                </span>
                <span className="text-[11px] font-mono tabular-nums text-muted-foreground">
                  {viewMode === 'calendar' ? meetings.length : `${recentMeetings.length} of ${meetings.length}`}
                </span>
              </div>
              <div className="inline-flex items-center p-0.5 rounded-md bg-background border border-border">
                <button
                  type="button"
                  onClick={() => setViewMode('list')}
                  className={`h-6 px-2 rounded text-[11px] font-medium transition-colors ${
                    viewMode === 'list' ? 'bg-raised text-foreground' : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  List
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('calendar')}
                  className={`h-6 px-2 rounded text-[11px] font-medium transition-colors ${
                    viewMode === 'calendar' ? 'bg-raised text-foreground' : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  Calendar
                </button>
              </div>
            </div>

            {viewMode === 'calendar' ? (
              <MeetingsCalendarView
                meetings={meetings}
                onSelectMeeting={(meeting) => {
                  setCurrentMeeting({ id: meeting.id, title: meeting.title, created_at: meeting.created_at });
                  router.push(`/meeting-details?id=${meeting.id}`);
                }}
              />
            ) : recentMeetings.length === 0 ? (
              <div className="px-6 py-12 text-center">
                <p className="text-sm font-medium text-foreground">No meetings recorded yet</p>
                <p className="text-xs text-muted-foreground mt-1">
                  Start a session on the right to capture microphone and system audio locally.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-border">
                {recentMeetings.map((meeting) => (
                  <button
                    key={meeting.id}
                    type="button"
                    onClick={() => {
                      setCurrentMeeting({ id: meeting.id, title: meeting.title, created_at: meeting.created_at });
                      router.push(`/meeting-details?id=${meeting.id}`);
                    }}
                    className="w-full px-4 h-10 flex items-center gap-3 text-left hover:bg-raised/60 active:bg-raised transition-colors duration-150 group"
                  >
                    <FileText className="w-4 h-4 text-muted-foreground group-hover:text-foreground transition-colors shrink-0" strokeWidth={1.5} />
                    <span className="flex-1 text-[13.5px] text-foreground truncate">
                      {meeting.title}
                    </span>
                    <span className="text-[11px] font-mono tabular-nums text-muted-foreground shrink-0">
                      {formatShortDate(meeting.created_at)} {formatShortTime(meeting.created_at)}
                    </span>
                    <ArrowUpRight
                      className="w-3.5 h-3.5 text-muted-foreground opacity-0 group-hover:opacity-100 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-[opacity,transform] duration-150 shrink-0"
                      strokeWidth={1.5}
                    />
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Right: Capture desk with live inline audio input/output switchers */}
          <div className="rounded-lg border border-border bg-card overflow-hidden">
            <div className="flex items-center justify-between px-4 h-10 border-b border-border">
              <span className="text-xs font-medium text-foreground">Capture</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void loadDevices()}
                  disabled={refreshingDevices}
                  className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-raised transition-colors"
                  title="Refresh audio devices"
                  aria-label="Refresh audio devices"
                >
                  <RefreshCw className={`w-3 h-3 ${refreshingDevices ? 'animate-spin' : ''}`} strokeWidth={1.5} />
                </button>
                <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-muted-foreground">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                  Ready
                </span>
              </div>
            </div>

            <div className="p-4 space-y-4">
              <button
                type="button"
                onClick={onStartRecording}
                disabled={isStarting || isDisabled}
                className="group w-full h-10 px-4 inline-flex items-center justify-center gap-2 rounded-lg text-[13.5px] font-medium bg-primary text-primary-foreground hover:!bg-rec hover:!text-white active:scale-[0.98] disabled:opacity-50 transition-[background-color,color,transform] duration-150 shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]"
              >
                <span className="w-2 h-2 rounded-full bg-rec group-hover:bg-white shrink-0 transition-colors duration-150" aria-hidden="true" />
                <span>{isStarting ? 'Starting recording…' : 'Record now'}</span>
              </button>

              <div className="divide-y divide-border border-t border-border pt-1">
                {/* Inline Mic selector */}
                <div className="py-2.5 flex items-center justify-between gap-3">
                  <label htmlFor="capture-mic-select" className="inline-flex items-center gap-2 text-xs text-muted-foreground shrink-0">
                    <Mic className="w-3.5 h-3.5" strokeWidth={1.5} />
                    Mic
                  </label>
                  <select
                    id="capture-mic-select"
                    value={encodeDeviceOption(selectedDevices?.micDevice ?? null)}
                    onChange={(e) => void updateDevice('mic', e.target.value)}
                    className="max-w-[190px] bg-transparent hover:bg-raised/70 focus:bg-raised text-right text-xs font-mono text-foreground rounded px-1.5 py-1 border border-transparent hover:border-border focus:border-border focus:outline-none truncate cursor-pointer transition-colors"
                  >
                    <option value={encodeDeviceOption(null)} className="bg-card text-foreground">
                      System default
                    </option>
                    {inputDevices.map((d) => (
                      <option key={d.name} value={encodeDeviceOption(d.name)} className="bg-card text-foreground">
                        {deviceLabel(d)}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Inline System audio selector */}
                <div className="py-2.5 flex items-center justify-between gap-3">
                  <label htmlFor="capture-sys-select" className="inline-flex items-center gap-2 text-xs text-muted-foreground shrink-0">
                    <Volume2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                    System
                  </label>
                  <select
                    id="capture-sys-select"
                    value={encodeDeviceOption(selectedDevices?.systemDevice ?? null)}
                    onChange={(e) => void updateDevice('system', e.target.value)}
                    className="max-w-[190px] bg-transparent hover:bg-raised/70 focus:bg-raised text-right text-xs font-mono text-foreground rounded px-1.5 py-1 border border-transparent hover:border-border focus:border-border focus:outline-none truncate cursor-pointer transition-colors"
                  >
                    <option value={encodeDeviceOption(null)} className="bg-card text-foreground">
                      System default
                    </option>
                    {outputDevices.map((d) => (
                      <option key={d.name} value={encodeDeviceOption(d.name)} className="bg-card text-foreground">
                        {deviceLabel(d)}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Clickable Model row -> opens Settings */}
                <button
                  type="button"
                  onClick={() => router.push('/settings')}
                  className="w-full py-2.5 flex items-center justify-between gap-3 text-left group hover:bg-raised/40 -mx-1 px-1 rounded transition-colors"
                  title="Change transcription model in Settings"
                >
                  <span className="inline-flex items-center gap-2 text-xs text-muted-foreground shrink-0">
                    <Cpu className="w-3.5 h-3.5" strokeWidth={1.5} />
                    Model
                  </span>
                  <span className="inline-flex items-center gap-1 min-w-0">
                    <span className="text-xs text-foreground truncate font-mono">
                      {transcriptModelConfig?.model || transcriptModelConfig?.provider || 'Local'}
                    </span>
                    <ChevronRight className="w-3 h-3 text-muted-foreground opacity-60 group-hover:opacity-100 group-hover:translate-x-0.5 transition-[opacity,transform] shrink-0" strokeWidth={1.5} />
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
