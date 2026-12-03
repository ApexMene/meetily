// Fork: how a transcript line names who spoke. "mic" = you, "system" = remote participants,
// "both" = you and a remote participant in the same line (talking over each other).

export type SpeakerSource = 'mic' | 'system' | 'both';

export function speakerLabel(speaker?: SpeakerSource | null, name?: string | null): string {
  if (name) return name;
  if (speaker === 'mic') return 'You';
  if (speaker === 'both') return 'You + Others';
  return 'Others';
}

/** Markdown prefix of a copied or summarised line, e.g. " **You:**"; empty without a speaker. */
export function speakerPrefix(speaker?: SpeakerSource | null, name?: string | null): string {
  if (speaker === 'mic') return ' **You:**';
  if (speaker === 'system' || speaker === 'both') return ` **${speakerLabel(speaker, name)}:**`;
  return '';
}
