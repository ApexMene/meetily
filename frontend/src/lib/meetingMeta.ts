// Persistent per-meeting UI metadata (starred/pinned, project tags, archived)
// Stored in localStorage so it works offline with zero DB migration risk.

export interface MeetingMetaStore {
  starred: Record<string, boolean>;
  tags: Record<string, string[]>;
  archived: Record<string, boolean>;
}

const STORAGE_KEY = 'meetily_meeting_meta_v1';
export const MEETING_META_EVENT = 'meetily-meeting-meta-changed';

export const DEFAULT_PROJECT_TAGS = ['Work', 'Product', 'Engineering', 'Client', 'Personal'] as const;

const EMPTY_STORE: MeetingMetaStore = { starred: {}, tags: {}, archived: {} };

export function loadMeetingMeta(): MeetingMetaStore {
  if (typeof window === 'undefined') return EMPTY_STORE;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return EMPTY_STORE;
    const parsed = JSON.parse(raw);
    return {
      starred: parsed?.starred && typeof parsed.starred === 'object' ? parsed.starred : {},
      tags: parsed?.tags && typeof parsed.tags === 'object' ? parsed.tags : {},
      archived: parsed?.archived && typeof parsed.archived === 'object' ? parsed.archived : {},
    };
  } catch {
    return EMPTY_STORE;
  }
}

function saveMeetingMeta(store: MeetingMetaStore): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
    window.dispatchEvent(new CustomEvent(MEETING_META_EVENT, { detail: store }));
  } catch {
    // Ignore storage quota errors
  }
}

export function toggleMeetingStar(meetingId: string): MeetingMetaStore {
  const store = loadMeetingMeta();
  const next = { ...store, starred: { ...store.starred } };
  if (next.starred[meetingId]) {
    delete next.starred[meetingId];
  } else {
    next.starred[meetingId] = true;
  }
  saveMeetingMeta(next);
  return next;
}

export function toggleMeetingArchive(meetingId: string): MeetingMetaStore {
  const store = loadMeetingMeta();
  const next = { ...store, archived: { ...store.archived } };
  if (next.archived[meetingId]) {
    delete next.archived[meetingId];
  } else {
    next.archived[meetingId] = true;
  }
  saveMeetingMeta(next);
  return next;
}

export function toggleMeetingTag(meetingId: string, tag: string): MeetingMetaStore {
  const clean = tag.trim();
  if (!clean) return loadMeetingMeta();
  const store = loadMeetingMeta();
  const current = store.tags[meetingId] || [];
  const exists = current.includes(clean);
  const updated = exists ? current.filter((t) => t !== clean) : [...current, clean];
  const next = { ...store, tags: { ...store.tags } };
  if (updated.length === 0) {
    delete next.tags[meetingId];
  } else {
    next.tags[meetingId] = updated;
  }
  saveMeetingMeta(next);
  return next;
}

export function collectAllTags(store: MeetingMetaStore): string[] {
  const set = new Set<string>(DEFAULT_PROJECT_TAGS);
  for (const list of Object.values(store.tags)) {
    for (const t of list) set.add(t);
  }
  return Array.from(set);
}
