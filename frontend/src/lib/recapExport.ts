import { MeetingSummary, Transcript } from '@/types';

export interface RecapTemplatePreset {
  id: string;
  label: string;
  description: string;
  prompt: string;
}

export const RECAP_TEMPLATES: RecapTemplatePreset[] = [
  {
    id: 'executive-brief',
    label: 'Executive brief',
    description: 'High-level status, key decisions, risks, and next steps',
    prompt:
      'Format the summary as a concise executive brief: 1) Progress overview (3-5 bullets), 2) Key decisions made, 3) Risks or blockers with owners, 4) Next steps with target dates. Keep it direct and factual.',
  },
  {
    id: 'technical-debug',
    label: 'Technical debug',
    description: 'Observed issue, root cause, agreed fix, and verification',
    prompt:
      'Format the summary as a technical troubleshooting report: 1) Observed symptom and context, 2) Root cause or open hypotheses, 3) Agreed fix and affected components, 4) Verification checks and owners.',
  },
  {
    id: 'one-on-one',
    label: '1:1',
    description: 'Priorities, feedback, blockers, and follow-ups',
    prompt:
      'Format the summary as 1:1 meeting notes: 1) Main topics discussed, 2) Alignment and feedback, 3) Blockers to resolve, 4) Action items with owners and due dates.',
  },
  {
    id: 'action-plan',
    label: 'Action plan',
    description: 'Deliverables, owners, dependencies, and milestones',
    prompt:
      'Format the summary as a project action plan: 1) Scope and key requirements, 2) Open questions or dependencies, 3) Deliverables assigned by owner, 4) Upcoming milestones and deadlines.',
  },
];

function stripMarkdown(s: string): string {
  return s
    .replace(/```[\s\S]*?```/g, '')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/^#+\s*/gm, '')
    .trim();
}

export function extractSummaryBullets(
  aiSummary: MeetingSummary | null,
  transcripts: Transcript[],
): string[] {
  const bullets: string[] = [];

  if (aiSummary) {
    const anySummary = aiSummary as Record<string, unknown>;
    if (typeof anySummary.markdown === 'string' && anySummary.markdown.trim()) {
      for (const raw of anySummary.markdown.split('\n')) {
        const line = raw.trim();
        if (!line || line.startsWith('#')) continue;
        const cleaned = stripMarkdown(line.replace(/^[-*•]\s*/, '').replace(/^\d+\.\s*/, ''));
        if (cleaned.length > 3) bullets.push(cleaned);
      }
    } else {
      for (const [key, val] of Object.entries(anySummary)) {
        if (key === 'markdown' || key === 'summary_json' || !val || typeof val !== 'object') continue;
        const sec = val as { title?: string; blocks?: Array<{ content?: string }> };
        if (Array.isArray(sec.blocks)) {
          for (const b of sec.blocks) {
            const text = stripMarkdown(String(b?.content ?? ''));
            if (text.length > 3) {
              bullets.push(sec.title ? `${sec.title}: ${text}` : text);
            }
          }
        }
      }
    }
  }

  if (bullets.length === 0 && transcripts.length > 0) {
    for (const t of transcripts.slice(0, 8)) {
      const text = t.text.trim();
      if (text.length > 8) bullets.push(text);
    }
  }

  return bullets;
}

export function formatEmailRecap(
  title: string,
  createdAt: string,
  aiSummary: MeetingSummary | null,
  transcripts: Transcript[],
): string {
  const dateLabel = createdAt ? new Date(createdAt).toLocaleDateString() : '';
  const bullets = extractSummaryBullets(aiSummary, transcripts);
  const body = bullets.length > 0
    ? bullets.map((b) => `- ${b}`).join('\n')
    : '- (No summary points yet)';

  return [
    `Subject: Recap - ${title}${dateLabel ? ` (${dateLabel})` : ''}`,
    '',
    'Hi,',
    `Here is a concise recap of "${title}":`,
    '',
    body,
    '',
    'Let me know if anything is missing.',
    'Best,',
  ].join('\n');
}

export function formatWhatsAppRecap(
  title: string,
  aiSummary: MeetingSummary | null,
  transcripts: Transcript[],
): string {
  const bullets = extractSummaryBullets(aiSummary, transcripts).slice(0, 5);
  const body = bullets.length > 0
    ? bullets.map((b) => `• ${b}`).join('\n')
    : '• (No summary points yet)';

  return `*Recap: ${title}*\n${body}`;
}
