import { writeTextFile } from '@tauri-apps/plugin-fs';

const OBSIDIAN_VAULT_KEY = 'meetily_obsidian_vault_path';

export function getObsidianVaultPath(): string {
  if (typeof window === 'undefined') return '';
  try {
    return localStorage.getItem(OBSIDIAN_VAULT_KEY) || '';
  } catch {
    return '';
  }
}

export function setObsidianVaultPath(path: string): void {
  if (typeof window === 'undefined') return;
  try {
    const trimmed = path.trim();
    if (trimmed) {
      localStorage.setItem(OBSIDIAN_VAULT_KEY, trimmed);
    } else {
      localStorage.removeItem(OBSIDIAN_VAULT_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export interface ObsidianExportPayload {
  title: string;
  createdAt?: string;
  summaryMarkdown?: string;
  transcriptLines: string[];
}

export function buildObsidianMarkdown(payload: ObsidianExportPayload): {
  filename: string;
  content: string;
} {
  const title = (payload.title || 'Untitled Meeting').trim();
  const dateObj = payload.createdAt ? new Date(payload.createdAt) : new Date();
  const isoDate = Number.isNaN(dateObj.getTime())
    ? new Date().toISOString().slice(0, 10)
    : dateObj.toISOString().slice(0, 10);
  const safeTitle = title
    .replace(/[<>:"/\\|?*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || 'Meeting';
  const filename = `${isoDate} ${safeTitle}.md`;

  const escapedTitle = title.replace(/"/g, '\\"');
  const frontmatter = [
    '---',
    `title: "${escapedTitle}"`,
    `date: ${isoDate}`,
    'type: meeting',
    'source: meetily',
    'tags:',
    '  - meeting',
    '  - meetily',
    '---',
  ].join('\n');

  const sections: string[] = [frontmatter, `# ${title}`];
  if (payload.summaryMarkdown?.trim()) {
    sections.push(`## Summary\n\n${payload.summaryMarkdown.trim()}`);
  }
  if (payload.transcriptLines.length > 0) {
    sections.push(`## Transcript\n\n${payload.transcriptLines.join('\n')}`);
  }

  return {
    filename,
    content: sections.join('\n\n') + '\n',
  };
}

export async function exportNoteToObsidianVault(
  vaultFolder: string,
  payload: ObsidianExportPayload
): Promise<{ filePath: string; filename: string }> {
  const cleaned = vaultFolder.trim().replace(/[\\/]+$/, '');
  if (!cleaned) {
    throw new Error('Set your Obsidian vault folder in Settings → General first.');
  }
  const { filename, content } = buildObsidianMarkdown(payload);
  const sep = cleaned.includes('\\') ? '\\' : '/';
  const filePath = `${cleaned}${sep}${filename}`;
  await writeTextFile(filePath, content);
  return { filePath, filename };
}
