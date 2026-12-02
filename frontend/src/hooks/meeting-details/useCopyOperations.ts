import { useCallback, RefObject } from 'react';
import { MeetingSummary, Transcript } from '@/types';
import { BlockNoteSummaryViewRef } from '@/components/AISummary/BlockNoteSummaryView';
import { toast } from 'sonner';
import Analytics from '@/lib/analytics';
import { invoke as invokeTauri } from '@tauri-apps/api/core';
import { hasVisibleSummaryContent } from '@/lib/summary-content';
import { exportNoteToObsidianVault, getObsidianVaultPath } from '@/lib/obsidian';

interface UseCopyOperationsProps {
  meeting: any;
  transcripts: Transcript[];
  meetingTitle: string;
  aiSummary: MeetingSummary | null;
  blockNoteSummaryRef: RefObject<BlockNoteSummaryViewRef>;
}

export function useCopyOperations({
  meeting,
  transcripts,
  meetingTitle,
  aiSummary,
  blockNoteSummaryRef,
}: UseCopyOperationsProps) {

  // Helper function to fetch ALL transcripts for copying (not just paginated data)
  const fetchAllTranscripts = useCallback(async (meetingId: string): Promise<Transcript[]> => {
    try {
      console.log('📊 Fetching all transcripts for copying:', meetingId);

      // First, get total count by fetching first page
      const firstPage = await invokeTauri('api_get_meeting_transcripts', {
        meetingId,
        limit: 1,
        offset: 0,
      }) as { transcripts: Transcript[]; total_count: number; has_more: boolean };

      const totalCount = firstPage.total_count;
      console.log(`📊 Total transcripts in database: ${totalCount}`);

      if (totalCount === 0) {
        return [];
      }

      // Fetch all transcripts in one call
      const allData = await invokeTauri('api_get_meeting_transcripts', {
        meetingId,
        limit: totalCount,
        offset: 0,
      }) as { transcripts: Transcript[]; total_count: number; has_more: boolean };

      console.log(`✅ Fetched ${allData.transcripts.length} transcripts from database for copying`);
      return allData.transcripts;
    } catch (error) {
      console.error('❌ Error fetching all transcripts:', error);
      toast.error('Failed to fetch transcripts for copying');
      return [];
    }
  }, []);

  // Copy transcript to clipboard
  const handleCopyTranscript = useCallback(async () => {
    // CHANGE: Fetch ALL transcripts from database, not from pagination state
    console.log('📊 Fetching all transcripts for copying...');
    const allTranscripts = await fetchAllTranscripts(meeting.id);

    if (!allTranscripts.length) {
      const error_msg = 'No transcripts available to copy';
      console.log(error_msg);
      toast.error(error_msg);
      return;
    }

    console.log(`✅ Copying ${allTranscripts.length} transcripts to clipboard`);

    // Format timestamps as recording-relative [MM:SS] instead of wall-clock time
    const formatTime = (seconds: number | undefined, fallbackTimestamp: string): string => {
      if (seconds === undefined) {
        // For old transcripts without audio_start_time, use wall-clock time
        return fallbackTimestamp;
      }
      const totalSecs = Math.floor(seconds);
      const mins = Math.floor(totalSecs / 60);
      const secs = totalSecs % 60;
      return `[${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}]`;
    };

    const header = `# Transcript of the Meeting: ${meeting.id} - ${meetingTitle ?? meeting.title}\n\n`;
    const date = `## Date: ${new Date(meeting.created_at).toLocaleDateString()}\n\n`;
    const fullTranscript = allTranscripts
      .map(t => `${formatTime(t.audio_start_time, t.timestamp)} ${t.text}  `)
      .join('\n');

    await navigator.clipboard.writeText(header + date + fullTranscript);
    toast.success("Transcript copied to clipboard");

    // Track copy analytics
    const wordCount = allTranscripts
      .map(t => t.text.split(/\s+/).length)
      .reduce((a, b) => a + b, 0);

    await Analytics.trackCopy('transcript', {
      meeting_id: meeting.id,
      transcript_length: allTranscripts.length.toString(),
      word_count: wordCount.toString()
    });
  }, [meeting, meetingTitle, fetchAllTranscripts]);

  // Copy summary to clipboard
  const handleCopySummary = useCallback(async () => {
    if (!hasVisibleSummaryContent(aiSummary)) {
      toast.error('No summary content available to copy');
      return;
    }
    try {
      let summaryMarkdown = '';

      console.log('🔍 Copy Summary - Starting...');

      // Try to get markdown from BlockNote editor first
      if (blockNoteSummaryRef.current?.getMarkdown) {
        console.log('📝 Trying to get markdown from ref...');
        summaryMarkdown = await blockNoteSummaryRef.current.getMarkdown();
        console.log('📝 Got markdown from ref, length:', summaryMarkdown.length);
      }

      // Fallback: Check if aiSummary has markdown property
      if (!summaryMarkdown && aiSummary && typeof aiSummary.markdown === 'string') {
        console.log('📝 Using markdown from aiSummary');
        summaryMarkdown = aiSummary.markdown;
        console.log('📝 Markdown from aiSummary, length:', summaryMarkdown.length);
      }

      // Fallback: Check for legacy format
      if (!summaryMarkdown && aiSummary) {
        console.log('📝 Converting legacy format to markdown');
        const sections = Object.entries(aiSummary)
          .filter(([key]) => {
            // Skip non-section keys
            return key !== 'markdown' && key !== 'summary_json' && key !== '_section_order' && key !== 'MeetingName';
          })
          .map(([, section]) => {
            if (section && typeof section === 'object' && 'title' in section && 'blocks' in section) {
              const sectionTitle = `## ${section.title}\n\n`;
              const sectionContent = section.blocks
                .map((block: any) => `- ${block.content}`)
                .join('\n');
              return sectionTitle + sectionContent;
            }
            return '';
          })
          .filter(s => s.trim())
          .join('\n\n');
        summaryMarkdown = sections;
        console.log('📝 Converted legacy format, length:', summaryMarkdown.length);
      }

      // If still no summary content, show message
      if (!summaryMarkdown.trim()) {
        console.error('❌ No summary content available to copy');
        toast.error('No summary content available to copy');
        return;
      }

      // Build metadata header
      const header = `# Meeting Summary: ${meetingTitle}\n\n`;
      const metadata = `**Meeting ID:** ${meeting.id}\n**Date:** ${new Date(meeting.created_at).toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      })}\n**Copied on:** ${new Date().toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      })}\n\n---\n\n`;

      const fullMarkdown = header + metadata + summaryMarkdown;
      await navigator.clipboard.writeText(fullMarkdown);

      console.log('✅ Successfully copied to clipboard!');
      toast.success("Summary copied to clipboard");

      // Track copy analytics
      await Analytics.trackCopy('summary', {
        meeting_id: meeting.id,
        has_markdown: (!!aiSummary && 'markdown' in aiSummary).toString()
      });
    } catch (error) {
      console.error('❌ Failed to copy summary:', error);
      toast.error("Failed to copy summary");
    }
  }, [aiSummary, meetingTitle, meeting, blockNoteSummaryRef]);

  // Export full meeting (summary + timestamped transcript) as a local .md file
  const handleExportMarkdown = useCallback(async () => {
    try {
      const title = (meetingTitle || meeting.title || 'Untitled Meeting').trim();
      const dateStr = meeting.created_at
        ? new Date(meeting.created_at).toLocaleString('en-US', {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          })
        : '';

      // 1. Extract summary markdown if available
      let summaryMarkdown = '';
      if (hasVisibleSummaryContent(aiSummary)) {
        if (blockNoteSummaryRef.current?.getMarkdown) {
          summaryMarkdown = await blockNoteSummaryRef.current.getMarkdown();
        }
        if (!summaryMarkdown && aiSummary && typeof aiSummary.markdown === 'string') {
          summaryMarkdown = aiSummary.markdown;
        }
        if (!summaryMarkdown && aiSummary) {
          summaryMarkdown = Object.entries(aiSummary)
            .filter(([key]) => !['markdown', 'summary_json', '_section_order', 'MeetingName'].includes(key))
            .map(([, section]) => {
              if (section && typeof section === 'object' && 'title' in section && 'blocks' in section) {
                return `### ${section.title}\n\n${section.blocks.map((b: any) => `- ${b.content}`).join('\n')}`;
              }
              return '';
            })
            .filter((s) => s.trim())
            .join('\n\n');
        }
      }

      // 2. Fetch full transcript (fallback to in-memory transcripts if outside Tauri)
      let allTranscripts = await fetchAllTranscripts(meeting.id);
      if (!allTranscripts.length && transcripts?.length) {
        allTranscripts = transcripts;
      }

      const formatTime = (seconds: number | undefined, fallbackTimestamp?: string): string => {
        if (seconds === undefined) return fallbackTimestamp || '[--:--]';
        const totalSecs = Math.floor(seconds);
        const mins = Math.floor(totalSecs / 60);
        const secs = totalSecs % 60;
        return `[${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}]`;
      };

      const parts: string[] = [`# ${title}`];
      if (dateStr) parts.push(`*${dateStr}*`);

      if (summaryMarkdown.trim()) {
        parts.push(`## Summary\n\n${summaryMarkdown.trim()}`);
      }

      if (allTranscripts.length > 0) {
        const lines = allTranscripts.map((t) => {
          const ts = formatTime(t.audio_start_time, t.timestamp);
          const spk = t.speaker === 'mic' ? ' **You:**' : t.speaker === 'system' ? ` **${(t as { speaker_name?: string | null }).speaker_name || 'Others'}:**` : '';
          return `- \`${ts}\`${spk} ${t.text.trim()}`;
        });
        parts.push(`## Transcript\n\n${lines.join('\n')}`);
      }

      const md = parts.join('\n\n') + '\n';
      const slug = title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60) || 'meeting';
      const datePrefix = meeting.created_at
        ? new Date(meeting.created_at).toISOString().slice(0, 10) + '-'
        : '';
      const filename = `${datePrefix}${slug}.md`;

      const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      toast.success('Exported Markdown', { description: filename });
    } catch (error) {
      console.error('❌ Failed to export markdown:', error);
      toast.error('Failed to export Markdown');
    }
  }, [aiSummary, meetingTitle, meeting, transcripts, blockNoteSummaryRef, fetchAllTranscripts]);

  // Export meeting directly into configured local Obsidian Vault folder (with YAML frontmatter)
  const handleExportObsidian = useCallback(async () => {
    const vaultPath = getObsidianVaultPath();
    if (!vaultPath) {
      toast.error('Obsidian vault not configured', {
        description: 'Set your Obsidian vault folder in Settings → General.',
      });
      return;
    }

    try {
      const title = (meetingTitle || meeting.title || 'Untitled Meeting').trim();

      let summaryMarkdown = '';
      if (hasVisibleSummaryContent(aiSummary)) {
        if (blockNoteSummaryRef.current?.getMarkdown) {
          summaryMarkdown = await blockNoteSummaryRef.current.getMarkdown();
        }
        if (!summaryMarkdown && aiSummary && typeof aiSummary.markdown === 'string') {
          summaryMarkdown = aiSummary.markdown;
        }
      }

      let allTranscripts = await fetchAllTranscripts(meeting.id);
      if (!allTranscripts.length && transcripts?.length) {
        allTranscripts = transcripts;
      }

      const formatTime = (seconds: number | undefined, fallbackTimestamp?: string): string => {
        if (seconds === undefined) return fallbackTimestamp || '[--:--]';
        const totalSecs = Math.floor(seconds);
        const mins = Math.floor(totalSecs / 60);
        const secs = totalSecs % 60;
        return `[${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}]`;
      };

      const transcriptLines = allTranscripts.map((t) => {
        const ts = formatTime(t.audio_start_time, t.timestamp);
        const spk = t.speaker === 'mic' ? ' **You:**' : t.speaker === 'system' ? ` **${(t as { speaker_name?: string | null }).speaker_name || 'Others'}:**` : '';
        return `- \`${ts}\`${spk} ${t.text.trim()}`;
      });

      const { filename } = await exportNoteToObsidianVault(vaultPath, {
        title,
        createdAt: meeting.created_at,
        summaryMarkdown,
        transcriptLines,
      });

      toast.success('Saved to Obsidian vault', { description: filename });
    } catch (error) {
      console.error('❌ Failed to export to Obsidian:', error);
      toast.error('Failed to save to Obsidian', {
        description: error instanceof Error ? error.message : String(error),
      });
    }
  }, [aiSummary, meetingTitle, meeting, transcripts, blockNoteSummaryRef, fetchAllTranscripts]);

  return {
    handleCopyTranscript,
    handleCopySummary,
    handleExportMarkdown,
    handleExportObsidian,
  };
}
