/**
 * Fork: plain-text tags inside transcript lines. They live in the text itself, so they reach the
 * database, the summary prompt (Claude / Haiku), Obsidian and Notion without schema changes.
 *
 *   [IMPORTANT] whole line marked by the user
 *   [IMPORTANT: phrase] only that phrase marked
 *   [BOOKMARK] a moment marked with Ctrl+M
 */

export const IMPORTANT_PREFIX = '[IMPORTANT] ';
const LINE_RE = /^\s*\[IMPORTANT\]\s*/i;
const PHRASE_RE = /\[IMPORTANT:\s*([^\]]+)\]/gi;

export function isLineImportant(text: string): boolean {
  return LINE_RE.test(text);
}

export function hasImportant(text: string): boolean {
  PHRASE_RE.lastIndex = 0;
  return isLineImportant(text) || PHRASE_RE.test(text);
}

/** Removes every IMPORTANT tag, keeping the words. */
export function clearImportant(text: string): string {
  return text.replace(LINE_RE, '').replace(PHRASE_RE, '$1');
}

/** Tags the whole line, or only `phrase` when it is a part of the line. */
export function tagImportant(text: string, phrase?: string): string {
  const clean = phrase?.trim();
  if (clean && clean.length < text.trim().length) {
    const at = text.indexOf(clean);
    if (at >= 0) {
      return `${text.slice(0, at)}[IMPORTANT: ${clean}]${text.slice(at + clean.length)}`;
    }
  }
  return IMPORTANT_PREFIX + clearImportant(text).trimStart();
}

export type TextPart = { text: string; important: boolean };

/** Splits a line for display: tag markers removed, marked phrases flagged. */
export function splitForDisplay(text: string): { line: boolean; parts: TextPart[] } {
  const line = isLineImportant(text);
  const body = text.replace(LINE_RE, '');
  const parts: TextPart[] = [];
  let last = 0;
  PHRASE_RE.lastIndex = 0;
  for (let m = PHRASE_RE.exec(body); m; m = PHRASE_RE.exec(body)) {
    if (m.index > last) parts.push({ text: body.slice(last, m.index), important: false });
    parts.push({ text: m[1], important: true });
    last = m.index + m[0].length;
  }
  if (last < body.length) parts.push({ text: body.slice(last), important: false });
  return { line, parts };
}

/** Replaces the first whole-word occurrence of `wrong` with `right` (case-insensitive). */
export function replaceWords(text: string, wrong: string, right: string): string {
  const escaped = wrong.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  if (!escaped) return text;
  const re = new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}(?=$|[^\\p{L}\\p{N}])`, 'iu');
  return re.test(text) ? text.replace(re, (_m, before: string) => before + right) : text;
}
