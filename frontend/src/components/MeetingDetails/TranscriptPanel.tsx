"use client";

import { Transcript, TranscriptSegmentData } from '@/types';
import { VirtualizedTranscriptView } from '@/components/VirtualizedTranscriptView';
import { AskTranscriptBar } from '@/components/AskTranscriptBar';
import { TranscriptButtonGroup } from './TranscriptButtonGroup';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FastForward, Pause, Play, Search, Scissors, X } from 'lucide-react';
import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import { clearImportant, hasImportant, replaceWords, tagImportant } from '@/lib/transcriptTags';
import { readDir } from '@tauri-apps/plugin-fs';
import { SpeakersPopover } from './SpeakersPopover'; // Fork: name the voices
import { TrimSegments } from '@/components/MeetingEdit/TrimSegments'; // Fork: remove parts of a meeting
import { speakerLabel } from '@/lib/speakers'; // Fork: jump between a speaker's lines
import { MeetingTimeline } from './MeetingTimeline';
import {
  addTranscriptNote,
  deleteTranscriptNote,
  loadTranscriptNotes,
  TRANSCRIPT_NOTES_EVENT,
  type TranscriptNote,
} from '@/lib/transcriptNotes';

const AUDIO_EXTENSIONS = ['.mp4', '.m4a', '.wav', '.mp3', '.ogg', '.webm'];
const PLAYBACK_RATES = [1, 1.25, 1.5, 2];

interface TranscriptMeta {
  stage: 'live' | 'retranscribed' | 'cleaned' | string;
  mainModel: string | null;
  secondModel: string | null;
  cleanModel: string | null;
  updatedAt: string | null;
}

function shortAsrName(name: string | null): string | null {
  if (!name) return null;
  const clean = name.replace(/^custom-/, '').replace(/^parakeet:/, '');
  if (clean.includes('parakeet') && clean.includes('ultra')) return 'Parakeet Ultra';
  if (clean.includes('cohere-nano')) return 'Cohere Nano';
  if (clean.includes('fastconformer')) return 'FastConformer IT';
  return clean;
}

function shortCleanName(name: string | null): string | null {
  if (!name) return null;
  const low = name.toLowerCase();
  if (low.includes('haiku')) return 'Haiku';
  if (low.includes('sonnet')) return 'Sonnet';
  if (low.includes('opus')) return 'Opus';
  return name;
}

function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}

interface TranscriptPanelProps {
  transcripts: Transcript[];
  customPrompt: string;
  onPromptChange: (value: string) => void;
  onCopyTranscript: () => void;
  onOpenMeetingFolder: () => Promise<void>;
  isRecording: boolean;
  disableAutoScroll?: boolean;

  // Optional pagination props (when using virtualization)
  usePagination?: boolean;
  segments?: TranscriptSegmentData[];
  hasMore?: boolean;
  isLoadingMore?: boolean;
  totalCount?: number;
  loadedCount?: number;
  onLoadMore?: () => void;

  // Retranscription props
  meetingId?: string;
  meetingTitle?: string; // Fork: continue recording a meeting
  meetingFolderPath?: string | null;
  onRefetchTranscripts?: () => Promise<void>;
}

export function TranscriptPanel({
  transcripts,
  customPrompt,
  onPromptChange,
  onCopyTranscript,
  onOpenMeetingFolder,
  isRecording,
  disableAutoScroll = false,
  usePagination = false,
  segments,
  hasMore,
  isLoadingMore,
  totalCount,
  loadedCount,
  onLoadMore,
  meetingId,
  meetingTitle,
  meetingFolderPath,
  onRefetchTranscripts,
}: TranscriptPanelProps) {
  // Convert transcripts to segments if pagination is not used but we want virtualization
  // Fork: edits of one line of the saved meeting (tag, word fix, speaker), then reload.
  const editText = useCallback(async (id: string, text: string) => {
    if (!meetingId) return false;
    try {
      await invoke('meeting_edit_transcript_text', { meetingId, id, text });
      await onRefetchTranscripts?.();
      return true;
    } catch (e) {
      toast.error('Could not save the line', { description: String(e) });
      return false;
    }
  }, [meetingId, onRefetchTranscripts]);
  const lineText = useCallback((id: string) => (segments?.find((s) => s.id === id)?.text ?? transcripts?.find((t) => t.id === id)?.text), [segments, transcripts]);
  const handleToggleImportant = useCallback(async (id: string, phrase?: string) => {
    const text = lineText(id);
    if (text == null) return;
    const next = !phrase && hasImportant(text) ? clearImportant(text) : tagImportant(text, phrase);
    if (await editText(id, next) && next !== clearImportant(text)) toast.success('Tagged as important');
  }, [lineText, editText]);
  const handleCorrect = useCallback(async (id: string, wrong: string, right: string, line: string) => {
    if (!(await editText(id, replaceWords(line, wrong, right)))) return;
    invoke('glossary_learn', { wrong, right, line })
      .then(() => toast.success(`Learned: ${wrong} → ${right}`, { description: 'Applied to the next meetings when the topic matches' }))
      .catch(() => {});
  }, [editText]);
  const handleSetSpeaker = useCallback(async (id: string, name: string) => {
    if (!meetingId) return;
    try {
      await invoke('meeting_edit_speaker', { meetingId, id, name });
      await onRefetchTranscripts?.();
    } catch (e) {
      toast.error('Could not change the speaker', { description: String(e) });
    }
  }, [meetingId, onRefetchTranscripts]);

  const convertedSegments = useMemo(() => {
    if (usePagination && segments) {
      return segments;
    }
    return transcripts.map(t => ({
      id: t.id,
      timestamp: t.audio_start_time ?? 0,
      endTime: t.audio_end_time,
      text: t.text,
      confidence: t.confidence,
      speaker: t.speaker,
      speakerName: t.speaker_name,
    }));
  }, [transcripts, usePagination, segments]);

  const [trimming, setTrimming] = useState(false); // Fork: remove parts of a meeting
  const [searchQuery, setSearchQuery] = useState('');
  const [transcriptMeta, setTranscriptMeta] = useState<TranscriptMeta | null>(null);

  useEffect(() => {
    if (isRecording || !meetingFolderPath) {
      setTranscriptMeta(null);
      return;
    }
    let alive = true;
    invoke<TranscriptMeta>('post_meeting_transcript_meta', { folderPath: meetingFolderPath })
      .then((m) => alive && setTranscriptMeta(m))
      .catch(() => alive && setTranscriptMeta(null));
    return () => { alive = false; };
  }, [meetingId, meetingFolderPath, isRecording, transcripts.length]);
  const [audioSrc, setAudioSrc] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [skipSilence, setSkipSilence] = useState(false);
  const [notes, setNotes] = useState<TranscriptNote[]>(() => (meetingId ? loadTranscriptNotes(meetingId) : []));
  const [exportingClip, setExportingClip] = useState(false);
  const [clipMenuOpen, setClipMenuOpen] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const handleExportClip = useCallback(async (lengthSec: number, format: 'mp3' | 'wav') => {
    if (!meetingId || exportingClip) return;
    setExportingClip(true);
    setClipMenuOpen(false);
    try {
      const startSec = Math.max(0, currentTime);
      const endSec = duration > 0 ? Math.min(duration, startSec + lengthSec) : startSec + lengthSec;
      const savedPath = await invoke<string>('meeting_export_audio_clip', {
        meetingId,
        startSec,
        endSec,
        format,
      });
      toast.success(`Clip ${lengthSec}s (.${format}) salvata`, { description: savedPath });
    } catch (err) {
      toast.error('Export clip fallito', { description: err instanceof Error ? err.message : String(err) });
    } finally {
      setExportingClip(false);
    }
  }, [meetingId, exportingClip, currentTime, duration]);

  useEffect(() => {
    if (!meetingId) { setNotes([]); return; }
    setNotes(loadTranscriptNotes(meetingId));
    const sync = () => setNotes(loadTranscriptNotes(meetingId));
    window.addEventListener(TRANSCRIPT_NOTES_EVENT, sync);
    return () => window.removeEventListener(TRANSCRIPT_NOTES_EVENT, sync);
  }, [meetingId]);

  const handleAddNote = useCallback((segmentId: string, timestamp: number, text: string, quote?: string) => {
    if (!meetingId) return;
    setNotes(addTranscriptNote(meetingId, { segmentId, timestamp, text, quote }));
    toast.success('Note saved');
  }, [meetingId]);

  const handleDeleteNote = useCallback((noteId: string) => {
    if (!meetingId) return;
    setNotes(deleteTranscriptNote(meetingId, noteId));
  }, [meetingId]);

  // Locate local meeting audio file inside meetingFolderPath (Tauri runtime only)
  useEffect(() => {
    let cancelled = false;
    setAudioSrc(null);
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(0);

    if (!meetingFolderPath || isRecording) return;
    if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return;

    (async () => {
      try {
        const entries = await readDir(meetingFolderPath);
        const match = entries.find((entry) => {
          if (!entry.name || entry.isDirectory) return false;
          const lower = entry.name.toLowerCase();
          if (lower.startsWith('audio.original.') || lower.startsWith('audio.trim-tmp.')) return false;
          return AUDIO_EXTENSIONS.some((ext) => lower.endsWith(ext));
        });
        if (!cancelled && match?.name) {
          const sep = meetingFolderPath.includes('\\') ? '\\' : '/';
          const fullPath = `${meetingFolderPath.replace(/[\\/]+$/, '')}${sep}${match.name}`;
          setAudioSrc(convertFileSrc(fullPath));
        }
      } catch {
        // Folder may not exist or audio retention deleted it; hide player silently
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [meetingFolderPath, isRecording]);

  const handleTogglePlay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      void audio.play().catch(() => {});
    } else {
      audio.pause();
    }
  }, []);

  const handleTimestampClick = useCallback((seconds: number) => {
    const audio = audioRef.current;
    if (!audio || !audioSrc) return;
    audio.currentTime = Math.max(0, seconds);
    void audio.play().catch(() => {});
  }, [audioSrc]);

  const handleCycleRate = useCallback(() => {
    const nextIdx = (PLAYBACK_RATES.indexOf(playbackRate) + 1) % PLAYBACK_RATES.length;
    const nextRate = PLAYBACK_RATES[nextIdx];
    setPlaybackRate(nextRate);
    if (audioRef.current) {
      audioRef.current.playbackRate = nextRate;
    }
  }, [playbackRate]);

  const filteredSegments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return convertedSegments;
    return convertedSegments.filter((seg) => seg.text.toLowerCase().includes(q));
  }, [convertedSegments, searchQuery]);

  const isSearching = searchQuery.trim().length > 0;

  // Fork: jump to the line at a time (first line of a voice), loading more pages when needed.
  const [jumpTo, setJumpTo] = useState<{ id: string; nonce: number } | null>(null);
  const [pendingTime, setPendingTime] = useState<number | null>(null);
  const jumpToLine = useCallback((id: string) => {
    setSearchQuery('');
    setJumpTo({ id, nonce: Date.now() });
  }, []);
  const jumpToTime = useCallback((seconds: number) => {
    setSearchQuery('');
    setPendingTime(seconds);
  }, []);
  useEffect(() => {
    if (pendingTime === null) return;
    const t = pendingTime;
    const line = convertedSegments.find((seg) => seg.timestamp <= t + 0.05 && (seg.endTime ?? seg.timestamp) > t)
      ?? convertedSegments.find((seg) => seg.timestamp >= t - 0.5);
    if (line) {
      setPendingTime(null);
      jumpToLine(line.id);
      if (audioRef.current && audioSrc) audioRef.current.currentTime = Math.max(0, line.timestamp);
    } else if (hasMore && onLoadMore) {
      if (!isLoadingMore) onLoadMore();
    } else {
      setPendingTime(null);
      toast.message('That line is no longer in the transcript');
    }
  }, [pendingTime, convertedSegments, hasMore, isLoadingMore, onLoadMore, jumpToLine, audioSrc]);
  const handleSpeakerClick = useCallback((id: string) => {
    const index = convertedSegments.findIndex((seg) => seg.id === id);
    if (index < 0) return;
    const label = speakerLabel(convertedSegments[index].speaker, convertedSegments[index].speakerName);
    const same = (seg: TranscriptSegmentData) => speakerLabel(seg.speaker, seg.speakerName) === label;
    const next = convertedSegments.slice(index + 1).find(same) ?? convertedSegments.find(same);
    if (!next || next.id === id) {
      toast.message(hasMore ? `No other line by ${label} loaded yet` : `This is the only line by ${label}`);
      return;
    }
    jumpToLine(next.id);
  }, [convertedSegments, hasMore, jumpToLine]);

  return (
    <div className="flex h-full min-w-0 w-full bg-background flex-col relative @container">
      {/* Header bar */}
      <div className="px-4 py-3 border-b border-border bg-card/60 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[13.5px] font-medium text-foreground">Transcript</span>
            <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
              {usePagination ? (totalCount ?? convertedSegments.length) : (transcripts?.length || 0)}
            </span>
          </div>
          <TranscriptButtonGroup
            transcriptCount={usePagination ? (totalCount ?? convertedSegments.length) : (transcripts?.length || 0)}
            onCopyTranscript={onCopyTranscript}
            onOpenMeetingFolder={onOpenMeetingFolder}
            meetingId={meetingId}
            meetingFolderPath={meetingFolderPath}
            onRefetchTranscripts={onRefetchTranscripts}
          />
        </div>

        {/* Fork: continue recording or remove parts of a meeting */}
        {!isRecording && meetingId && !trimming && (
          <div className="flex items-center justify-end gap-3 pt-0.5">
            {convertedSegments.length > 0 && (
              <SpeakersPopover meetingId={meetingId} onChanged={onRefetchTranscripts} onJump={jumpToTime} />
            )}
            {convertedSegments.length > 0 && (
              <button
                type="button"
                className="text-xs text-muted-foreground hover:text-foreground transition-colors"
                onClick={() => setTrimming(true)}
              >
                Remove parts…
              </button>
            )}
          </div>
        )}

        {/* Transcript provenance: stage + models used (live / post-call / cleaned by Haiku) */}
        {!isRecording && !trimming && transcriptMeta && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span
              className={`px-1.5 py-0.5 rounded font-medium border ${
                transcriptMeta.stage === 'cleaned'
                  ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 border-emerald-500/25'
                  : transcriptMeta.stage === 'retranscribed'
                    ? 'bg-sky-500/12 text-sky-600 dark:text-sky-400 border-sky-500/25'
                    : 'bg-raised text-muted-foreground border-border'
              }`}
            >
              {transcriptMeta.stage === 'cleaned'
                ? 'Cleaned'
                : transcriptMeta.stage === 'retranscribed'
                  ? 'Post-call'
                  : 'Live'}
            </span>
            {(transcriptMeta.mainModel || transcriptMeta.secondModel || transcriptMeta.cleanModel) && (
              <span className="font-mono text-[10.5px] text-muted-foreground truncate">
                {[
                  [shortAsrName(transcriptMeta.mainModel), shortAsrName(transcriptMeta.secondModel)].filter(Boolean).join(' + '),
                  shortCleanName(transcriptMeta.cleanModel),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            )}
          </div>
        )}

        {/* Inline transcript search */}
        {!isRecording && !trimming && convertedSegments.length > 0 && (
          <div className="relative flex items-center">
            <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 pointer-events-none" strokeWidth={1.5} />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search in transcript..."
              className="w-full h-7 pl-8 pr-16 rounded-md bg-background border border-border text-xs text-foreground placeholder:text-muted-foreground/70 focus:outline-none focus:border-foreground/30 transition-colors"
            />
            {isSearching && (
              <div className="absolute right-1.5 flex items-center gap-1">
                <span className="font-mono text-[10px] tabular-nums text-muted-foreground px-1">
                  {filteredSegments.length}/{convertedSegments.length}
                </span>
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="p-0.5 rounded text-muted-foreground hover:text-foreground hover:bg-raised transition-colors"
                  title="Clear search"
                >
                  <X className="w-3 h-3" strokeWidth={1.5} />
                </button>
              </div>
            )}
          </div>
        )}

        {/* Ask AI about this meeting */}
        {!isRecording && !trimming && convertedSegments.length > 0 && (
          <AskTranscriptBar segments={convertedSegments} mode="post" />
        )}

        {/* Compact Linear inline audio player when local recording exists */}
        {!isRecording && !trimming && audioSrc && (
          <div className="flex items-center gap-2.5 h-8 px-2.5 rounded-md bg-background border border-border">
            <audio
              ref={audioRef}
              src={audioSrc}
              preload="metadata"
              onPlay={() => setIsPlaying(true)}
              onPause={() => setIsPlaying(false)}
              onEnded={() => setIsPlaying(false)}
              onTimeUpdate={(e) => {
                const now = e.currentTarget.currentTime;
                setCurrentTime(now);
                // Smart Silence Skip: if inside a >1.5s gap between segments, jump to next segment
                if (skipSilence && !e.currentTarget.paused && convertedSegments.length > 1) {
                  const inSeg = convertedSegments.some(
                    (s) => s.timestamp <= now + 0.1 && (s.endTime ?? s.timestamp + 2.5) >= now
                  );
                  if (!inSeg) {
                    const nextSeg = convertedSegments.find((s) => s.timestamp > now + 1.5);
                    if (nextSeg) {
                      e.currentTarget.currentTime = Math.max(0, nextSeg.timestamp - 0.15);
                    }
                  }
                }
              }}
              onLoadedMetadata={(e) => {
                setDuration(e.currentTarget.duration);
                try {
                  const tParam = new URLSearchParams(window.location.search).get('t');
                  const target = tParam ? Number(tParam) : NaN;
                  if (Number.isFinite(target) && target > 0 && target < e.currentTarget.duration) {
                    e.currentTarget.currentTime = target;
                    setCurrentTime(target);
                  }
                } catch {
                  // Ignore URL parse errors
                }
              }}
            />
            <button
              type="button"
              onClick={handleTogglePlay}
              className="w-5 h-5 rounded flex items-center justify-center text-foreground hover:bg-raised active:scale-95 transition-[color,background-color,border-color,opacity,transform] shrink-0"
              title={isPlaying ? 'Pause audio' : 'Play audio'}
            >
              {isPlaying ? (
                <Pause className="w-3.5 h-3.5" strokeWidth={1.75} />
              ) : (
                <Play className="w-3.5 h-3.5 ml-0.5" strokeWidth={1.75} />
              )}
            </button>
            <span className="font-mono text-[10.5px] tabular-nums text-muted-foreground shrink-0">
              {formatClock(currentTime)}
            </span>
            <input
              type="range"
              min={0}
              max={duration || 0}
              step={0.1}
              value={Math.min(currentTime, duration || 0)}
              onChange={(e) => {
                const next = Number(e.target.value);
                setCurrentTime(next);
                if (audioRef.current) audioRef.current.currentTime = next;
              }}
              className="flex-1 h-1 accent-foreground cursor-pointer"
              aria-label="Audio playback position"
            />
            <span className="font-mono text-[10.5px] tabular-nums text-muted-foreground shrink-0">
              {formatClock(duration)}
            </span>
            <button
              type="button"
              onClick={handleCycleRate}
              className="font-mono text-[10px] tabular-nums px-1.5 py-0.5 rounded text-muted-foreground hover:text-foreground hover:bg-raised transition-colors shrink-0"
              title="Playback speed"
            >
              {playbackRate}x
            </button>
            <button
              type="button"
              onClick={() => setSkipSilence((v) => !v)}
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium transition-colors shrink-0 ${
                skipSilence
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:text-foreground hover:bg-raised'
              }`}
              title="Smart Silence Skip (salta silenzi >1.5s)"
            >
              <FastForward className="w-3 h-3" strokeWidth={1.75} />
              <span className="hidden sm:inline">Skip</span>
            </button>
            {meetingId && (
              <div className="relative shrink-0">
                <button
                  type="button"
                  disabled={exportingClip}
                  onClick={() => setClipMenuOpen((v) => !v)}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10.5px] text-muted-foreground hover:text-foreground hover:bg-raised disabled:opacity-40 transition-colors"
                  title="Esporta clip audio (5-30s) da questo secondo"
                >
                  <Scissors className="w-3 h-3" strokeWidth={1.6} />
                  <span>Clip</span>
                </button>
                {clipMenuOpen && (
                  <div className="absolute right-0 top-7 z-30 w-44 rounded-md border border-border bg-card shadow-md p-1.5 space-y-1 text-[11px]">
                    <div className="px-1.5 py-0.5 text-[10px] text-muted-foreground">
                      Da {formatClock(currentTime)}
                    </div>
                    {([5, 15, 30] as const).map((len) => (
                      <div key={len} className="flex items-center justify-between gap-1 px-1">
                        <span className="text-foreground/90">{len}s</span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleExportClip(len, 'mp3')}
                            className="px-1.5 py-0.5 rounded border border-border hover:bg-raised text-[10px]"
                          >
                            .mp3
                          </button>
                          <button
                            type="button"
                            onClick={() => handleExportClip(len, 'wav')}
                            className="px-1.5 py-0.5 rounded border border-border hover:bg-raised text-[10px]"
                          >
                            .wav
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Interactive speaker + notes + bookmarks audio timeline */}
        {!isRecording && !trimming && convertedSegments.length > 0 && (
          <MeetingTimeline
            segments={convertedSegments}
            notes={notes}
            duration={duration}
            currentTime={currentTime}
            onSeek={(sec) => {
              setCurrentTime(sec);
              if (audioRef.current && audioSrc) {
                audioRef.current.currentTime = Math.max(0, sec);
                void audioRef.current.play().catch(() => {});
              } else {
                jumpToTime(sec);
              }
            }}
          />
        )}
      </div>

      {/* Fork: segment picker while removing parts */}
      {trimming && meetingId ? (
        <TrimSegments
          meetingId={meetingId}
          segments={convertedSegments}
          hasAudio={!!meetingFolderPath}
          hasMore={hasMore}
          onLoadMore={onLoadMore}
          onClose={() => setTrimming(false)}
          onTrimmed={onRefetchTranscripts}
        />
      ) : (
        /* Transcript content - use virtualized view for better performance */
        <div className="flex-1 overflow-hidden px-2 pb-4">
          <VirtualizedTranscriptView
            segments={filteredSegments}
            isRecording={isRecording}
            isPaused={false}
            isProcessing={false}
            isStopping={false}
            enableStreaming={false}
            showConfidence={true}
            disableAutoScroll={disableAutoScroll}
            hasMore={!isSearching && hasMore}
            isLoadingMore={isLoadingMore}
            totalCount={totalCount}
            loadedCount={loadedCount}
            onLoadMore={onLoadMore}
            searchQuery={searchQuery}
            onTimestampClick={audioSrc ? handleTimestampClick : undefined}
            onToggleImportant={meetingId ? handleToggleImportant : undefined}
            onCorrect={meetingId ? handleCorrect : undefined}
            onSetSpeaker={meetingId ? handleSetSpeaker : undefined}
            onSpeakerClick={handleSpeakerClick}
            jumpTo={jumpTo}
            notes={notes}
            onAddNote={meetingId ? handleAddNote : undefined}
            onDeleteNote={meetingId ? handleDeleteNote : undefined}
            activePlaybackTime={isPlaying ? currentTime : undefined}
          />
        </div>
      )}

      {/* Custom prompt input at bottom of transcript section */}
      {!isRecording && convertedSegments.length > 0 && (
        <div className="p-3 border-t border-border bg-card/50">
          <textarea
            placeholder="Add context for summary (participants, goals, key terms)"
            className="w-full px-3 py-2 border border-border rounded-lg text-[13px] bg-background text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring min-h-[72px] resize-y"
            value={customPrompt}
            onChange={(e) => onPromptChange(e.target.value)}
          />
        </div>
      )}
    </div>
  );
}
