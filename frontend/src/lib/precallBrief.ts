const PRECALL_ENABLED_KEY = 'meetily.precall_brief.enabled';
const PRECALL_LEAD_MIN_KEY = 'meetily.precall_brief.lead_minutes';

export function isPreCallBriefEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  return window.localStorage.getItem(PRECALL_ENABLED_KEY) === 'true';
}

export function setPreCallBriefEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(PRECALL_ENABLED_KEY, enabled ? 'true' : 'false');
  window.dispatchEvent(new Event('meetily:precall-brief-changed'));
}

export function getPreCallBriefLeadMinutes(): number {
  if (typeof window === 'undefined') return 10;
  const raw = Number(window.localStorage.getItem(PRECALL_LEAD_MIN_KEY));
  return Number.isFinite(raw) && raw >= 1 && raw <= 60 ? raw : 10;
}

export function setPreCallBriefLeadMinutes(minutes: number): void {
  if (typeof window === 'undefined') return;
  const clamped = Math.max(1, Math.min(60, Math.round(minutes)));
  window.localStorage.setItem(PRECALL_LEAD_MIN_KEY, String(clamped));
  window.dispatchEvent(new Event('meetily:precall-brief-changed'));
}

export function extractMatchTokens(title: string, attendees: string[]): string[] {
  const stop = new Set([
    'call', 'meeting', 'sync', 'weekly', 'daily', 'standup', 'update', 'review',
    'con', 'per', 'del', 'della', 'dei', 'the', 'and', 'with', 'for', 'from',
  ]);
  const raw = [title, ...attendees].join(' ').toLowerCase();
  const tokens = raw
    .split(/[^a-z0-9àèéìòù]+/i)
    .filter((w) => w.length >= 3 && !stop.has(w));
  return Array.from(new Set(tokens));
}

export function findRelatedMeeting<T extends { id: string; title: string; created_at?: string }>(
  eventTitle: string,
  attendees: string[],
  meetings: T[],
): T | null {
  const tokens = extractMatchTokens(eventTitle, attendees);
  if (tokens.length === 0) return null;

  let best: { meeting: T; score: number } | null = null;
  for (const m of meetings) {
    const lower = (m.title || '').toLowerCase();
    let score = 0;
    for (const tok of tokens) {
      if (lower.includes(tok)) score += 1;
    }
    if (score > 0 && (!best || score > best.score)) {
      best = { meeting: m, score };
    }
  }
  return best?.meeting ?? null;
}
