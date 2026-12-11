'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { CalendarClock, CheckSquare, ArrowUpRight, X, Circle } from 'lucide-react';
import {
  findRelatedMeeting,
  getPreCallBriefLeadMinutes,
  isPreCallBriefEnabled,
} from '@/lib/precallBrief';

interface CalendarEvent {
  id: string;
  title: string;
  start: string;
  end: string;
  attendees: string[];
  source: string;
  url?: string | null;
}

interface CalendarUpcoming {
  enabled: boolean;
  events: CalendarEvent[];
}

interface ActionItemRow {
  meeting_id: string;
  meeting_title: string;
  text: string;
  owner?: string | null;
  done?: boolean;
}

interface PreCallBriefBannerProps {
  meetings: Array<{ id: string; title: string; created_at?: string }>;
  onOpenMeeting: (meeting: { id: string; title: string }) => void;
  onStartRecording: () => void;
}

export const PreCallBriefBanner: React.FC<PreCallBriefBannerProps> = ({
  meetings,
  onOpenMeeting,
  onStartRecording,
}) => {
  const [enabled, setEnabled] = useState(false);
  const [leadMinutes, setLeadMinutes] = useState(10);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [actionItems, setActionItems] = useState<ActionItemRow[]>([]);
  const [dismissedId, setDismissedId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const syncPref = () => {
      setEnabled(isPreCallBriefEnabled());
      setLeadMinutes(getPreCallBriefLeadMinutes());
    };
    syncPref();
    window.addEventListener('meetily:precall-brief-changed', syncPref);
    window.addEventListener('storage', syncPref);
    return () => {
      window.removeEventListener('meetily:precall-brief-changed', syncPref);
      window.removeEventListener('storage', syncPref);
    };
  }, []);

  useEffect(() => {
    if (!enabled) return;
    if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return;

    let cancelled = false;
    const load = async () => {
      try {
        const up = await invoke<CalendarUpcoming>('calendar_upcoming', { limit: 5 });
        if (!cancelled && up?.enabled) {
          setEvents(up.events || []);
        }
      } catch {
        // Calendar not configured or offline
      }
      try {
        const items = await invoke<ActionItemRow[]>('api_list_action_items', { limit: 25 });
        if (!cancelled && Array.isArray(items)) {
          setActionItems(items.filter((i) => !i.done));
        }
      } catch {
        // Action items optional
      }
    };

    void load();
    const poll = window.setInterval(() => {
      setNowMs(Date.now());
      void load();
    }, 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(poll);
    };
  }, [enabled]);

  const activeEvent = useMemo(() => {
    if (!enabled || events.length === 0) return null;
    const windowMs = leadMinutes * 60_000;
    for (const ev of events) {
      if (ev.id === dismissedId) continue;
      const startMs = new Date(ev.start).getTime();
      const endMs = new Date(ev.end).getTime();
      if (!Number.isFinite(startMs)) continue;
      const diff = startMs - nowMs;
      const ongoing = Number.isFinite(endMs) ? nowMs >= startMs && nowMs <= endMs : false;
      if ((diff >= 0 && diff <= windowMs) || ongoing) {
        return { event: ev, diffMin: Math.max(0, Math.ceil(diff / 60_000)), ongoing };
      }
    }
    return null;
  }, [enabled, events, leadMinutes, nowMs, dismissedId]);

  const relatedMeeting = useMemo(() => {
    if (!activeEvent) return null;
    return findRelatedMeeting(activeEvent.event.title, activeEvent.event.attendees, meetings);
  }, [activeEvent, meetings]);

  const relatedActions = useMemo(() => {
    if (!relatedMeeting) return [];
    return actionItems.filter((a) => a.meeting_id === relatedMeeting.id).slice(0, 3);
  }, [actionItems, relatedMeeting]);

  if (!activeEvent) return null;

  const { event, diffMin, ongoing } = activeEvent;

  return (
    <div className="rounded-lg border border-border bg-card px-4 py-3 space-y-2.5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <CalendarClock className="w-4 h-4 text-rec shrink-0" strokeWidth={1.6} />
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-medium text-foreground truncate">
                Pre-call brief: {event.title || 'Prossima call'}
              </span>
              <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-raised border border-border text-muted-foreground">
                {ongoing ? 'In corso' : diffMin <= 1 ? 'Tra 1 min' : `Tra ${diffMin} min`}
              </span>
            </div>
            {event.attendees.length > 0 && (
              <div className="text-[11px] text-muted-foreground truncate mt-0.5">
                Partecipanti: {event.attendees.slice(0, 5).join(', ')}
                {event.attendees.length > 5 ? ` +${event.attendees.length - 5}` : ''}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onStartRecording}
            className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md text-[11px] font-medium bg-primary text-primary-foreground hover:opacity-90 transition-opacity"
          >
            <Circle className="w-2 h-2 fill-rec text-rec" />
            Registra
          </button>
          <button
            type="button"
            onClick={() => setDismissedId(event.id)}
            className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-raised"
            title="Nascondi brief"
          >
            <X className="w-3.5 h-3.5" strokeWidth={1.5} />
          </button>
        </div>
      </div>

      {(relatedMeeting || relatedActions.length > 0) && (
        <div className="pt-2 border-t border-border/60 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          {relatedMeeting && (
            <div className="space-y-1">
              <div className="text-[10.5px] uppercase tracking-wider text-muted-foreground">
                Ultima call correlata
              </div>
              <button
                type="button"
                onClick={() => onOpenMeeting({ id: relatedMeeting.id, title: relatedMeeting.title })}
                className="inline-flex items-center gap-1 text-foreground hover:underline text-left font-medium"
              >
                <span className="truncate">{relatedMeeting.title}</span>
                <ArrowUpRight className="w-3 h-3 shrink-0 text-muted-foreground" />
              </button>
            </div>
          )}

          {relatedActions.length > 0 && (
            <div className="space-y-1">
              <div className="text-[10.5px] uppercase tracking-wider text-muted-foreground">
                Action item aperti
              </div>
              <ul className="space-y-0.5">
                {relatedActions.map((item, idx) => (
                  <li key={idx} className="flex items-start gap-1.5 text-[11.5px] text-foreground/90">
                    <CheckSquare className="w-3 h-3 mt-0.5 shrink-0 text-muted-foreground" strokeWidth={1.5} />
                    <span className="line-clamp-1">{item.text}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
