// Persistent contextual notes attached to transcript segments (live or saved meetings).

export interface TranscriptNote {
  id: string;
  segmentId: string;
  timestamp: number;
  quote?: string;
  text: string;
  createdAt: string;
}

const STORAGE_PREFIX = 'meetily_notes_v1:';
export const TRANSCRIPT_NOTES_EVENT = 'meetily-transcript-notes-changed';

export function loadTranscriptNotes(meetingKey: string): TranscriptNote[] {
  if (typeof window === 'undefined' || !meetingKey) return [];
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${meetingKey}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveTranscriptNotes(meetingKey: string, notes: TranscriptNote[]): void {
  if (typeof window === 'undefined' || !meetingKey) return;
  try {
    window.localStorage.setItem(`${STORAGE_PREFIX}${meetingKey}`, JSON.stringify(notes));
    window.dispatchEvent(new CustomEvent(TRANSCRIPT_NOTES_EVENT, { detail: { meetingKey, notes } }));
  } catch {
    // Ignore storage quota errors
  }
}

export function addTranscriptNote(
  meetingKey: string,
  input: Omit<TranscriptNote, 'id' | 'createdAt'>
): TranscriptNote[] {
  const existing = loadTranscriptNotes(meetingKey);
  const note: TranscriptNote = {
    ...input,
    id: `note_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    createdAt: new Date().toISOString(),
  };
  const next = [...existing, note];
  saveTranscriptNotes(meetingKey, next);
  return next;
}

export function deleteTranscriptNote(meetingKey: string, noteId: string): TranscriptNote[] {
  const next = loadTranscriptNotes(meetingKey).filter((n) => n.id !== noteId);
  saveTranscriptNotes(meetingKey, next);
  return next;
}
