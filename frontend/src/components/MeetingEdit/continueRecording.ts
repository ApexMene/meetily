// Fork: session-scoped target for continuing an existing meeting's recording.
// Stored in sessionStorage so it survives route transitions between /meeting-details and /.

export interface ContinueTarget {
  id: string;
  title: string;
}

const STORAGE_KEY = 'meetily_continue_meeting_target';
export const CONTINUE_TARGET_EVENT = 'meetily-continue-target-changed';

function notify() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(CONTINUE_TARGET_EVENT));
  }
}

export function getContinueTarget(): ContinueTarget | null {
  if (typeof window === 'undefined') return null;
  const raw = sessionStorage.getItem(STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<ContinueTarget>;
    if (typeof parsed.id === 'string' && parsed.id.length > 0) {
      return { id: parsed.id, title: typeof parsed.title === 'string' ? parsed.title : 'Meeting' };
    }
  } catch {
    // Ignore malformed values.
  }
  return null;
}

export function setContinueTarget(target: ContinueTarget): void {
  if (typeof window === 'undefined') return;
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify(target));
  notify();
}

export function clearContinueTarget(): void {
  if (typeof window === 'undefined') return;
  if (sessionStorage.getItem(STORAGE_KEY) !== null) {
    sessionStorage.removeItem(STORAGE_KEY);
    notify();
  }
}

export function consumeContinueTarget(): ContinueTarget | null {
  const target = getContinueTarget();
  clearContinueTarget();
  return target;
}
