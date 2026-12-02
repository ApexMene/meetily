'use client';

import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { CurrentMeeting } from '@/components/Sidebar/SidebarProvider';

interface MeetingsCalendarViewProps {
  meetings: CurrentMeeting[];
  onSelectMeeting: (meeting: CurrentMeeting) => void;
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function toDayKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function startOfWeekMonday(date: Date): Date {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const day = d.getDay(); // 0 = Sun, 1 = Mon ...
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return d;
}

function formatTimeShort(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

export function MeetingsCalendarView({
  meetings,
  onSelectMeeting,
}: MeetingsCalendarViewProps) {
  const [mode, setMode] = useState<'week' | 'month'>('week');
  const [cursor, setCursor] = useState<Date>(() => new Date());

  const todayKey = useMemo(() => toDayKey(new Date()), []);

  const meetingsByDay = useMemo(() => {
    const map = new Map<string, CurrentMeeting[]>();
    for (const m of meetings) {
      if (!m.created_at) continue;
      const d = new Date(m.created_at);
      if (Number.isNaN(d.getTime())) continue;
      const key = toDayKey(d);
      const list = map.get(key) || [];
      list.push(m);
      map.set(key, list);
    }
    // Sort chronologically inside each day
    map.forEach((list) => {
      list.sort((a, b) => new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime());
    });
    return map;
  }, [meetings]);

  const weekDays = useMemo(() => {
    const start = startOfWeekMonday(cursor);
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      return d;
    });
  }, [cursor]);

  const monthDays = useMemo(() => {
    const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
    const gridStart = startOfWeekMonday(first);
    return Array.from({ length: 35 }, (_, i) => {
      const d = new Date(gridStart);
      d.setDate(gridStart.getDate() + i);
      return d;
    });
  }, [cursor]);

  const headerLabel = useMemo(() => {
    if (mode === 'month') {
      return cursor.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    }
    const start = weekDays[0];
    const end = weekDays[6];
    const sameMonth = start.getMonth() === end.getMonth();
    const startStr = start.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    const endStr = sameMonth
      ? String(end.getDate())
      : end.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    return `${startStr} - ${endStr}, ${end.getFullYear()}`;
  }, [mode, cursor, weekDays]);

  const stepPeriod = (dir: -1 | 1) => {
    setCursor((prev) => {
      const next = new Date(prev);
      if (mode === 'week') {
        next.setDate(next.getDate() + dir * 7);
      } else {
        next.setMonth(next.getMonth() + dir);
      }
      return next;
    });
  };

  return (
    <div className="divide-y divide-border">
      {/* Calendar toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-background/40">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => stepPeriod(-1)}
            className="w-6 h-6 inline-flex items-center justify-center rounded border border-border bg-background text-muted-foreground hover:text-foreground hover:bg-raised transition-colors"
            title={mode === 'week' ? 'Previous week' : 'Previous month'}
          >
            <ChevronLeft className="w-3.5 h-3.5" strokeWidth={1.5} />
          </button>
          <button
            type="button"
            onClick={() => setCursor(new Date())}
            className="h-6 px-2 rounded border border-border bg-background text-[11px] font-medium text-muted-foreground hover:text-foreground hover:bg-raised transition-colors"
          >
            Today
          </button>
          <button
            type="button"
            onClick={() => stepPeriod(1)}
            className="w-6 h-6 inline-flex items-center justify-center rounded border border-border bg-background text-muted-foreground hover:text-foreground hover:bg-raised transition-colors"
            title={mode === 'week' ? 'Next week' : 'Next month'}
          >
            <ChevronRight className="w-3.5 h-3.5" strokeWidth={1.5} />
          </button>
          <span className="ml-2 text-xs font-medium text-foreground">{headerLabel}</span>
        </div>

        <div className="inline-flex items-center p-0.5 rounded-md bg-background border border-border">
          <button
            type="button"
            onClick={() => setMode('week')}
            className={`h-6 px-2.5 rounded text-[11px] font-medium transition-colors ${
              mode === 'week' ? 'bg-raised text-foreground' : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            Week
          </button>
          <button
            type="button"
            onClick={() => setMode('month')}
            className={`h-6 px-2.5 rounded text-[11px] font-medium transition-colors ${
              mode === 'month' ? 'bg-raised text-foreground' : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            Month
          </button>
        </div>
      </div>

      {/* Weekday header */}
      <div className="grid grid-cols-7 divide-x divide-border bg-background/20">
        {WEEKDAYS.map((day) => (
          <div key={day} className="px-2 py-1.5 text-[10.5px] font-medium text-muted-foreground text-center">
            {day}
          </div>
        ))}
      </div>

      {/* Week or Month grid */}
      {mode === 'week' ? (
        <div className="grid grid-cols-7 divide-x divide-border min-h-[240px]">
          {weekDays.map((day) => {
            const key = toDayKey(day);
            const isToday = key === todayKey;
            const dayMeetings = meetingsByDay.get(key) || [];
            return (
              <div key={key} className={`p-2 flex flex-col gap-1.5 ${isToday ? 'bg-raised/25' : ''}`}>
                <div className="flex items-center justify-between">
                  <span
                    className={`inline-flex items-center justify-center w-6 h-6 rounded-md font-mono text-[11px] tabular-nums ${
                      isToday
                        ? 'bg-rec text-white font-medium'
                        : 'text-muted-foreground'
                    }`}
                  >
                    {day.getDate()}
                  </span>
                  {dayMeetings.length > 0 && (
                    <span className="font-mono text-[10px] tabular-nums text-muted-foreground/70">
                      {dayMeetings.length}
                    </span>
                  )}
                </div>

                <div className="space-y-1">
                  {dayMeetings.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => onSelectMeeting(m)}
                      title={m.title}
                      className="w-full text-left px-1.5 py-1.5 rounded-md bg-background border border-border hover:bg-raised hover:border-foreground/20 active:scale-[0.98] transition-[color,background-color,border-color,opacity,transform]"
                    >
                      <div className="font-mono text-[9.5px] tabular-nums text-muted-foreground">
                        {formatTimeShort(m.created_at)}
                      </div>
                      <div className="text-[11.5px] leading-snug text-foreground line-clamp-2 mt-0.5">
                        {m.title}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="grid grid-cols-7 divide-x divide-y divide-border">
          {monthDays.map((day) => {
            const key = toDayKey(day);
            const isToday = key === todayKey;
            const isCurrentMonth = day.getMonth() === cursor.getMonth();
            const dayMeetings = meetingsByDay.get(key) || [];
            return (
              <div
                key={key}
                className={`min-h-[82px] p-1.5 flex flex-col gap-1 ${
                  isToday ? 'bg-raised/25' : !isCurrentMonth ? 'bg-background/40 opacity-50' : ''
                }`}
              >
                <div className="flex items-center justify-between">
                  <span
                    className={`inline-flex items-center justify-center w-5 h-5 rounded font-mono text-[10.5px] tabular-nums ${
                      isToday ? 'bg-rec text-white font-medium' : 'text-muted-foreground'
                    }`}
                  >
                    {day.getDate()}
                  </span>
                </div>
                <div className="space-y-0.5">
                  {dayMeetings.slice(0, 3).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => onSelectMeeting(m)}
                      title={`${formatTimeShort(m.created_at)} ${m.title}`}
                      className="w-full text-left px-1.5 py-0.5 rounded bg-background border border-border/80 hover:bg-raised text-[10.5px] text-foreground truncate transition-colors"
                    >
                      {m.title}
                    </button>
                  ))}
                  {dayMeetings.length > 3 && (
                    <div className="px-1 font-mono text-[9.5px] text-muted-foreground">
                      +{dayMeetings.length - 3} more
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
