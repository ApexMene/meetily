'use client';

import { useCallback, useRef, useReducer, startTransition, useEffect, useState, memo } from "react";
import { createPortal } from "react-dom";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useAutoScroll } from "@/hooks/useAutoScroll";
import { useTranscriptStreaming } from "@/hooks/useTranscriptStreaming";
import { ConfidenceIndicator } from "./ConfidenceIndicator";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";
import { RecordingStatusBar } from "./RecordingStatusBar";
import { motion, AnimatePresence } from "framer-motion";
import { Bookmark, Copy, PenLine, Star, StarOff, UserRound, StickyNote, X, Flag } from "lucide-react";
import { hasImportant, splitForDisplay } from "@/lib/transcriptTags";
import { TranscriptSegmentData } from "@/types";
import { speakerLabel as labelOf, SpeakerSource } from "@/lib/speakers"; // Fork
import type { TranscriptNote } from "@/lib/transcriptNotes";
import { detectCommitment } from "@/lib/commitments";

export interface VirtualizedTranscriptViewProps {
    /** Transcript segments to display */
    segments: TranscriptSegmentData[];
    /** Whether recording is in progress */
    isRecording?: boolean;
    /** Whether recording is paused */
    isPaused?: boolean;
    /** Whether processing/finalizing transcription */
    isProcessing?: boolean;
    /** Whether stopping */
    isStopping?: boolean;
    /** Enable streaming effect for latest segment */
    enableStreaming?: boolean;
    /** Show confidence indicators */
    showConfidence?: boolean;
    /** Completely disable auto-scroll behavior (for meeting details page) */
    disableAutoScroll?: boolean;

    // Pagination props (infinite scroll)
    hasMore?: boolean;
    isLoadingMore?: boolean;
    totalCount?: number;
    loadedCount?: number;
    onLoadMore?: () => void;

    // Optional inline search highlight
    searchQuery?: string;
    // Optional click-to-seek audio playback on segment timestamps
    onTimestampClick?: (seconds: number) => void;
    /** Fork: right-click "Tag as important"; `phrase` is the selected text, if any. */
    onToggleImportant?: (id: string, phrase?: string) => void;
    /** Fork: right-click "Correct…": the selected words are fixed in the line and learned. */
    onCorrect?: (id: string, wrong: string, right: string, line: string) => void;
    /** Fork: right-click "Change speaker…" (saved meetings); empty name = automatic. */
    onSetSpeaker?: (id: string, name: string) => void;
    /** Fork: click on a speaker badge (the panel jumps to that speaker's next line). */
    onSpeakerClick?: (id: string) => void;
    /** Fork: scroll to this line and highlight it; a new nonce repeats the jump. */
    jumpTo?: { id: string; nonce: number } | null;
    /** Fork: contextual notes attached to segments (right-click -> Add note). */
    notes?: TranscriptNote[];
    onAddNote?: (segmentId: string, timestamp: number, text: string, quote?: string) => void;
    onDeleteNote?: (noteId: string) => void;
    /** Fork: live audio playback position (seconds) to highlight the active segment. */
    activePlaybackTime?: number;
    /** Fork: highlight detected commitments / deadlines inline. */
    highlightCommitments?: boolean;
}

// Threshold for enabling virtualization (below this, use simple rendering)
const VIRTUALIZATION_THRESHOLD = 10;

// Helper function to format seconds as recording-relative time [MM:SS]
function formatRecordingTime(seconds: number | undefined): string {
    if (seconds === undefined) return '[--:--]';

    const totalSeconds = Math.floor(seconds);
    const minutes = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;

    return `[${minutes.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}]`;
}

// Helper function to remove filler words and repetitions
function cleanStopWords(text: string): string {
    const stopWords = ['uh', 'um', 'er', 'ah', 'hmm', 'hm', 'eh', 'oh'];

    let cleanedText = text;
    stopWords.forEach(word => {
        const pattern = new RegExp(`\\b${word}\\b[,\\s]*`, 'gi');
        cleanedText = cleanedText.replace(pattern, ' ');
    });

    return cleanedText.replace(/\s+/g, ' ').trim();
}

function renderTaggedText(text: string, query?: string) {
    const { parts } = splitForDisplay(text);
    return parts.map((part, i) =>
        part.important ? (
            <mark key={i} className="bg-rec/15 text-foreground rounded-sm px-0.5 decoration-rec/60 underline underline-offset-4 decoration-1">
                {renderHighlightedText(part.text, query)}
            </mark>
        ) : (
            <span key={i}>{renderHighlightedText(part.text, query)}</span>
        )
    );
}

/** Small right-click menu, positioned at the pointer and kept inside the window. */
function SegmentMenu({ x, y, important, selection, speakerLabel, onTag, onCopy, onCorrect, onSetSpeaker, onAddNote, onClose }: {
    x: number; y: number; important: boolean; selection: string; speakerLabel: string;
    onTag?: () => void; onCopy: () => void;
    onCorrect?: (right: string) => void; onSetSpeaker?: (name: string) => void;
    onAddNote?: (noteText: string) => void; onClose: () => void;
}) {
    const [mode, setMode] = useState<'menu' | 'correct' | 'speaker' | 'note'>('menu');
    const [value, setValue] = useState('');
    useEffect(() => {
        const close = () => onClose();
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
        window.addEventListener('pointerdown', close);
        window.addEventListener('scroll', close, true);
        window.addEventListener('resize', close);
        window.addEventListener('keydown', onKey);
        return () => {
            window.removeEventListener('pointerdown', close);
            window.removeEventListener('scroll', close, true);
            window.removeEventListener('resize', close);
            window.removeEventListener('keydown', onKey);
        };
    }, [onClose]);
    // Words short enough to be a correction, not a whole sentence.
    const canCorrect = !!onCorrect && selection.length > 0 && selection.length <= 60 && selection.split(/\s+/).length <= 4;
    const rows = 1 + (onTag ? 1 : 0) + (onAddNote ? 1 : 0) + (canCorrect ? 1 : 0) + (onSetSpeaker ? 1 : 0);
    const W = mode === 'menu' ? 236 : 276;
    const H = mode === 'menu' ? rows * 32 + 10 : 92;
    const left = Math.max(8, Math.min(x, window.innerWidth - W - 8));
    const top = Math.max(8, Math.min(y, window.innerHeight - H - 8));
    const item = "w-full h-8 px-2.5 flex items-center gap-2 rounded text-[13px] text-foreground hover:bg-raised transition-colors text-left";
    const icon = "w-4 h-4 shrink-0 text-muted-foreground";
    const short = (t: string) => (t.length > 18 ? t.slice(0, 17) + '…' : t);
    const submit = () => {
        const v = value.trim();
        if (mode === 'correct' && v && v !== selection) onCorrect?.(v);
        if (mode === 'speaker') onSetSpeaker?.(v);
        if (mode === 'note' && v) onAddNote?.(v);
        onClose();
    };
    return createPortal(
        <div
            role="menu"
            style={{ left, top, width: W }}
            onPointerDown={(e) => e.stopPropagation()}
            className="fixed z-50 p-1 rounded-lg bg-popover border border-border shadow-[0_8px_24px_rgba(0,0,0,0.12)] animate-in fade-in-0 zoom-in-95 duration-100"
        >
            {mode === 'menu' ? (
                <>
                    {onTag && (
                        <button type="button" role="menuitem" className={item} onClick={() => { onTag(); onClose(); }}>
                            {important
                                ? <><StarOff className={icon} strokeWidth={1.5} />Remove important tag</>
                                : <><Star className={icon} strokeWidth={1.5} />{selection ? 'Tag selection as important' : 'Tag as important'}</>}
                        </button>
                    )}
                    {onAddNote && (
                        <button type="button" role="menuitem" className={item} onClick={() => { setValue(''); setMode('note'); }}>
                            <StickyNote className={icon} strokeWidth={1.5} />{selection ? `Add note on “${short(selection)}”…` : 'Add note here…'}
                        </button>
                    )}
                    {canCorrect && (
                        <button type="button" role="menuitem" className={item} onClick={() => { setValue(selection); setMode('correct'); }}>
                            <PenLine className={icon} strokeWidth={1.5} /><span className="truncate">Correct “{short(selection)}”…</span>
                        </button>
                    )}
                    {onSetSpeaker && (
                        <button type="button" role="menuitem" className={item} onClick={() => { setValue(''); setMode('speaker'); }}>
                            <UserRound className={icon} strokeWidth={1.5} />Change speaker…
                        </button>
                    )}
                    <button type="button" role="menuitem" className={item} onClick={() => { onCopy(); onClose(); }}>
                        <Copy className={icon} strokeWidth={1.5} />{selection ? 'Copy selection' : 'Copy line'}
                    </button>
                </>
            ) : (
                <form className="p-1.5" onSubmit={(e) => { e.preventDefault(); submit(); }}>
                    <label className="block text-[11px] text-muted-foreground mb-1.5">
                        {mode === 'correct'
                            ? <>Right word for “{short(selection)}”, learned for next time</>
                            : mode === 'note'
                                ? <>{selection ? `Note on “${short(selection)}”` : 'Add contextual note (Enter to save)'}</>
                                : <>Who said this line? Now: {speakerLabel}</>}
                    </label>
                    <input
                        autoFocus
                        value={value}
                        onChange={(e) => setValue(e.target.value)}
                        placeholder={mode === 'speaker' ? 'Name Surname (empty = automatic)' : mode === 'note' ? 'Write your note…' : ''}
                        spellCheck={false}
                        className="w-full h-8 rounded-md border border-border bg-background px-2 text-[13px] text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-1 focus:ring-ring"
                    />
                </form>
            )}
        </div>,
        document.body
    );
}

function renderHighlightedText(text: string, query?: string) {
    const trimmed = query?.trim();
    if (!trimmed) return text;
    const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const parts = text.split(new RegExp(`(${escaped})`, 'gi'));
    return parts.map((part, i) =>
        part.toLowerCase() === trimmed.toLowerCase() ? (
            <mark key={i} className="bg-foreground/15 text-foreground rounded-sm px-0.5 font-medium">
                {part}
            </mark>
        ) : (
            part
        )
    );
}

// Memoized transcript segment component
const TranscriptSegment = memo(function TranscriptSegment({
    id,
    timestamp,
    text,
    confidence,
    speaker,
    speakerName,
    isStreaming,
    showConfidence,
    searchQuery,
    onTimestampClick,
    onToggleImportant,
    onCorrect,
    onSetSpeaker,
    onSpeakerClick,
    highlighted,
    segmentNotes,
    onAddNote,
    onDeleteNote,
    isActivePlayback,
    highlightCommitments,
}: {
    id: string;
    timestamp: number;
    text: string;
    confidence?: number;
    speaker?: SpeakerSource | null;
    speakerName?: string | null;
    isStreaming: boolean;
    showConfidence: boolean;
    searchQuery?: string;
    onTimestampClick?: (seconds: number) => void;
    onToggleImportant?: (id: string, phrase?: string) => void;
    onCorrect?: (id: string, wrong: string, right: string, line: string) => void;
    onSetSpeaker?: (id: string, name: string) => void;
    onSpeakerClick?: (id: string) => void;
    highlighted?: boolean;
    segmentNotes?: TranscriptNote[];
    onAddNote?: (segmentId: string, timestamp: number, text: string, quote?: string) => void;
    onDeleteNote?: (noteId: string) => void;
    isActivePlayback?: boolean;
    highlightCommitments?: boolean;
}) {
    const [menu, setMenu] = useState<{ x: number; y: number; selection: string } | null>(null);
    const closeMenu = useCallback(() => setMenu(null), []);
    const important = hasImportant(text);
    const lineImportant = splitForDisplay(text).line;
    const isBookmark = text.trim().startsWith('[BOOKMARK]');
    const commitmentHit = !isBookmark && highlightCommitments !== false ? detectCommitment(text) : null;
    const rawDisplayText = isBookmark
        ? text.trim().replace(/^\[BOOKMARK\]\s*/i, '') || 'Key moment marked'
        : (cleanStopWords(text) || (text.trim() === '' ? '[Silence]' : text));
    const content = renderTaggedText(rawDisplayText, searchQuery);
    const speakerLabel = labelOf(speaker, speakerName); // Fork: also "You + Others"

    const onContextMenu = (e: React.MouseEvent) => {
        if ((!onToggleImportant && !onCorrect && !onSetSpeaker && !onAddNote) || isStreaming) return;
        e.preventDefault();
        const sel = window.getSelection();
        const selection = sel && e.currentTarget.contains(sel.anchorNode) ? sel.toString().trim() : '';
        setMenu({ x: e.clientX, y: e.clientY, selection });
    };

    if (isBookmark) {
        return (
            <div id={`segment-${id}`} className="my-2 px-3 py-2 rounded-lg bg-card border border-border border-l-2 border-l-rec flex items-center gap-2.5">
                {onTimestampClick ? (
                    <button
                        type="button"
                        onClick={() => onTimestampClick(timestamp)}
                        className="font-mono text-[11px] tabular-nums text-muted-foreground hover:text-foreground shrink-0 cursor-pointer transition-colors"
                    >
                        {formatRecordingTime(timestamp)}
                    </button>
                ) : (
                    <span className="font-mono text-[11px] tabular-nums text-muted-foreground shrink-0">
                        {formatRecordingTime(timestamp)}
                    </span>
                )}
                <Bookmark className="w-3.5 h-3.5 text-rec shrink-0" strokeWidth={1.75} />
                <span className="text-xs font-medium text-foreground">{content}</span>
            </div>
        );
    }

    return (
        <div
            id={`segment-${id}`}
            onContextMenu={onContextMenu}
            className={`group py-2 px-2 -mx-2 rounded-lg transition-colors duration-300 border-l-2 ${
                isActivePlayback
                    ? 'border-l-sky-500 bg-sky-500/[0.08]'
                    : lineImportant
                        ? 'border-l-rec bg-rec/[0.04] hover:bg-rec/[0.07]'
                        : 'border-l-transparent hover:bg-raised/40'
            } ${highlighted ? '!bg-raised' : ''}`}
        >
            {menu && (
                <SegmentMenu
                    x={menu.x}
                    y={menu.y}
                    important={important && !menu.selection}
                    selection={menu.selection}
                    speakerLabel={speakerLabel}
                    onClose={closeMenu}
                    onTag={onToggleImportant ? () => onToggleImportant(id, menu.selection || undefined) : undefined}
                    onAddNote={onAddNote ? (noteText) => onAddNote(id, timestamp, noteText, menu.selection || undefined) : undefined}
                    onCorrect={onCorrect ? (right) => onCorrect(id, menu.selection, right, text) : undefined}
                    onSetSpeaker={onSetSpeaker ? (name) => onSetSpeaker(id, name) : undefined}
                    onCopy={() => void navigator.clipboard.writeText(menu.selection || rawDisplayText.replace(/\[IMPORTANT:\s*([^\]]+)\]/gi, '$1'))}
                />
            )}
            <div className="flex items-start gap-3">
                <Tooltip>
                    <TooltipTrigger asChild>
                        {onTimestampClick ? (
                            <button
                                type="button"
                                onClick={() => onTimestampClick(timestamp)}
                                className="font-mono text-[11px] tabular-nums text-muted-foreground hover:text-foreground mt-1 flex-shrink-0 w-12 text-left select-none cursor-pointer transition-colors"
                            >
                                {formatRecordingTime(timestamp)}
                            </button>
                        ) : (
                            <span className="font-mono text-[11px] tabular-nums text-muted-foreground mt-1 flex-shrink-0 w-12 text-left select-none">
                                {formatRecordingTime(timestamp)}
                            </span>
                        )}
                    </TooltipTrigger>
                    <TooltipContent>
                        <div className="flex flex-col gap-1">
                            {onTimestampClick && (
                                <span className="text-[11px]">Play from {formatRecordingTime(timestamp)}</span>
                            )}
                            {confidence !== undefined && showConfidence && (
                                <ConfidenceIndicator confidence={confidence} showIndicator={showConfidence} />
                            )}
                        </div>
                    </TooltipContent>
                </Tooltip>
                <div className="flex-1 min-w-0">
                    {(speaker || speakerName) && (() => {
                        // Fork: microphone = you, system audio = colleague name (Teams) or Others;
                        // a click jumps to the same speaker's next line.
                        const badge = `inline-block mr-2 rounded px-1.5 py-0.5 text-[11px] font-medium align-middle border ${
                            speaker === 'mic'
                                ? 'bg-rec/10 text-rec border-rec/20'
                                : speaker === 'both'
                                    ? 'bg-raised text-foreground/80 border-rec/30'
                                    : 'bg-raised text-foreground/80 border-border'
                        }`;
                        return onSpeakerClick && !isStreaming ? (
                            <button
                                type="button"
                                onClick={() => onSpeakerClick(id)}
                                title={`Next line by ${speakerLabel}`}
                                className={`${badge} cursor-pointer hover:border-foreground/30 transition-colors`}
                            >
                                {speakerLabel}
                            </button>
                        ) : (
                            <span className={badge}>{speakerLabel}</span>
                        );
                    })()}
                    {lineImportant && (
                        <span className="inline-flex items-center gap-1 mr-2 text-[11px] font-medium text-rec align-middle">
                            <Star className="w-3 h-3 fill-current" strokeWidth={1.5} />Important
                        </span>
                    )}
                    {commitmentHit && (
                        <span
                            title={`Commitment / deadline detected: "${commitmentHit}"`}
                            className="inline-flex items-center gap-1 mr-2 px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/25 align-middle"
                        >
                            <Flag className="w-2.5 h-2.5" strokeWidth={1.75} />Action
                        </span>
                    )}
                    {isStreaming ? (
                        <div className="bg-card border border-border rounded-lg px-3 py-2">
                            <p className="text-[14.5px] text-foreground leading-[1.65]">{content}</p>
                        </div>
                    ) : (
                        <p className="text-[14.5px] text-foreground/90 leading-[1.65]">{content}</p>
                    )}
                    {segmentNotes && segmentNotes.length > 0 && (
                        <div className="mt-1.5 space-y-1">
                            {segmentNotes.map((n) => (
                                <div
                                    key={n.id}
                                    className="flex items-start gap-2 px-2.5 py-1.5 rounded-md bg-amber-500/10 border border-amber-500/25 text-xs text-foreground"
                                >
                                    <StickyNote className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" strokeWidth={1.75} />
                                    <div className="flex-1 min-w-0">
                                        {n.quote && (
                                            <div className="text-[11px] text-muted-foreground italic truncate mb-0.5">
                                                “{n.quote}”
                                            </div>
                                        )}
                                        <p className="leading-snug">{n.text}</p>
                                    </div>
                                    {onDeleteNote && (
                                        <button
                                            type="button"
                                            onClick={() => onDeleteNote(n.id)}
                                            className="p-0.5 rounded text-muted-foreground hover:text-destructive transition-colors shrink-0"
                                            title="Delete note"
                                        >
                                            <X className="w-3 h-3" strokeWidth={1.5} />
                                        </button>
                                    )}
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
});

export const VirtualizedTranscriptView: React.FC<VirtualizedTranscriptViewProps> = ({
    segments,
    isRecording = false,
    isPaused = false,
    isProcessing = false,
    isStopping = false,
    enableStreaming = false,
    showConfidence = true,
    disableAutoScroll = false,
    hasMore = false,
    isLoadingMore = false,
    totalCount = 0,
    loadedCount = 0,
    onLoadMore,
    searchQuery,
    onTimestampClick,
    onToggleImportant,
    onCorrect,
    onSetSpeaker,
    onSpeakerClick,
    jumpTo,
    notes,
    onAddNote,
    onDeleteNote,
    activePlaybackTime,
    highlightCommitments = true,
}) => {
    // Create scroll ref first - shared between virtualizer and auto-scroll hook
    const scrollRef = useRef<HTMLDivElement>(null);
    // Ref for infinite scroll trigger element
    const loadMoreTriggerRef = useRef<HTMLDivElement>(null);

    // Force re-render without flushSync (avoids React warning)
    const [, rerender] = useReducer((x: number) => x + 1, 0);

    // Setup virtualizer for efficient rendering of large lists
    const virtualizer = useVirtualizer({
        count: segments.length,
        getScrollElement: () => scrollRef.current,
        estimateSize: () => 60, // Estimated height per segment
        overscan: 10, // Render extra items above/below viewport
        onChange: () => {
            startTransition(() => {
                rerender();
            });
        },
    });

    // Custom hook for auto-scrolling (supports both virtualized and non-virtualized)
    useAutoScroll({
        scrollRef,
        segments,
        isRecording,
        isPaused,
        virtualizer,
        virtualizationThreshold: VIRTUALIZATION_THRESHOLD,
        disableAutoScroll,
    });

    // Streaming text effect hook (typewriter animation for new transcripts)
    const { streamingSegmentId, getDisplayText } = useTranscriptStreaming(
        segments,
        isRecording,
        enableStreaming
    );

    // Infinite scroll: IntersectionObserver to trigger loading more
    useEffect(() => {
        if (!onLoadMore || !hasMore || isLoadingMore || isRecording || segments.length === 0) {
            return;
        }

        const triggerElement = loadMoreTriggerRef.current;
        if (!triggerElement) return;

        const observer = new IntersectionObserver(
            (entries) => {
                if (entries[0].isIntersecting && hasMore && !isLoadingMore) {
                    onLoadMore();
                }
            },
            {
                root: null,
                rootMargin: '100px',
                threshold: 0,
            }
        );

        observer.observe(triggerElement);

        return () => observer.disconnect();
    }, [hasMore, isLoadingMore, onLoadMore, isRecording, segments.length]);

    // Scroll-based fallback for fast scrolling
    useEffect(() => {
        if (!onLoadMore || !hasMore || isLoadingMore || isRecording) return;

        const scrollElement = scrollRef.current;
        if (!scrollElement) return;

        let ticking = false;

        const handleScroll = () => {
            if (ticking || isLoadingMore || !hasMore) return;

            ticking = true;
            requestAnimationFrame(() => {
                const { scrollTop, scrollHeight, clientHeight } = scrollElement;
                const scrollBottom = scrollHeight - scrollTop - clientHeight;

                // Trigger load when within 200px of bottom
                if (scrollBottom < 200 && hasMore && !isLoadingMore) {
                    onLoadMore();
                }
                ticking = false;
            });
        };

        scrollElement.addEventListener('scroll', handleScroll, { passive: true });
        return () => scrollElement.removeEventListener('scroll', handleScroll);
    }, [onLoadMore, hasMore, isLoadingMore, isRecording]);

    // Use simple rendering for small lists, virtualization for large lists
    const useVirtualization = segments.length >= VIRTUALIZATION_THRESHOLD;

    // Fork: jump to a line (speaker names), then highlight it for a moment.
    const [highlightId, setHighlightId] = useState<string | null>(null);
    useEffect(() => {
        if (!jumpTo) return;
        const index = segments.findIndex((s) => s.id === jumpTo.id);
        if (index < 0) return;
        if (useVirtualization) {
            virtualizer.scrollToIndex(index, { align: 'center' });
        } else {
            document.getElementById(`segment-${jumpTo.id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }
        setHighlightId(jumpTo.id);
        const timer = setTimeout(() => setHighlightId(null), 1600);
        return () => clearTimeout(timer);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [jumpTo]);

    return (
        <div ref={scrollRef} className="flex flex-col h-full overflow-y-auto px-4 py-2">
            {/* Recording Status Bar - Sticky at top, always visible when recording */}
            <AnimatePresence>
                {isRecording && (
                    <div className="sticky top-0 z-10 bg-background/95 backdrop-blur-sm pb-2">
                        <RecordingStatusBar isPaused={isPaused} />
                    </div>
                )}
            </AnimatePresence>

            {/* Content - add padding when recording to prevent overlap */}
            <div className={isRecording ? 'pt-2' : ''}>
            {segments.length === 0 ? (
                // Calm editorial empty state (no greetings, no exclamation marks, no decorative icons)
                <motion.div
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
                    className="flex flex-col items-center justify-center text-center py-24 px-6"
                >
                    {isRecording ? (
                        <div className="space-y-2">
                            <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-md bg-card border border-border text-xs font-mono text-foreground">
                                <span className={`w-2 h-2 rounded-full ${isPaused ? 'bg-amber-500' : 'bg-rec'}`} />
                                <span className={isPaused ? '' : 'text-sheen'}>{isPaused ? 'Paused' : 'Listening'}</span>
                            </div>
                            <p className="text-sm text-muted-foreground">
                                {isPaused ? 'Resume recording to continue capturing audio' : 'Speech will appear here as it is transcribed'}
                            </p>
                        </div>
                    ) : searchQuery?.trim() ? (
                        <div className="max-w-sm space-y-1.5">
                            <h2 className="text-sm font-medium text-foreground">
                                No matching segments
                            </h2>
                            <p className="text-xs text-muted-foreground">
                                No transcript lines matched &ldquo;{searchQuery.trim()}&rdquo;
                            </p>
                        </div>
                    ) : (
                        <div className="max-w-sm space-y-2.5">
                            <h2 className="text-lg font-medium tracking-[-0.015em] text-foreground">
                                Ready for your next meeting
                            </h2>
                            <p className="text-[13.5px] leading-relaxed text-muted-foreground">
                                Start a recording below to capture microphone and system audio with live local transcription.
                            </p>
                        </div>
                    )}
                </motion.div>
            ) : useVirtualization ? (
                // Virtualized rendering for large lists
                <>
                    <div
                        style={{
                            height: virtualizer.getTotalSize(),
                            width: "100%",
                            position: "relative",
                        }}
                    >
                        {virtualizer.getVirtualItems().map((virtualRow) => {
                            const segment = segments[virtualRow.index];
                            const isStreaming = streamingSegmentId === segment.id;

                            return (
                                <div
                                    key={segment.id}
                                    data-index={virtualRow.index}
                                    ref={virtualizer.measureElement}
                                    style={{
                                        position: "absolute",
                                        top: 0,
                                        left: 0,
                                        width: "100%",
                                        transform: `translateY(${virtualRow.start}px)`,
                                    }}
                                >
                                    <TranscriptSegment
                                        id={segment.id}
                                        timestamp={segment.timestamp}
                                        text={getDisplayText(segment)}
                                        confidence={segment.confidence}
                                        speaker={segment.speaker}
                                        speakerName={segment.speakerName}
                                        isStreaming={isStreaming}
                                        showConfidence={showConfidence}
                                        searchQuery={searchQuery}
                                        onTimestampClick={onTimestampClick}
                                        onToggleImportant={onToggleImportant}
                                        onCorrect={onCorrect}
                                        onSetSpeaker={onSetSpeaker}
                                        onSpeakerClick={onSpeakerClick}
                                        highlighted={highlightId === segment.id}
                                        segmentNotes={notes?.filter((n) => n.segmentId === segment.id)}
                                        onAddNote={onAddNote}
                                        onDeleteNote={onDeleteNote}
                                        isActivePlayback={
                                            activePlaybackTime !== undefined &&
                                            segment.timestamp <= activePlaybackTime + 0.15 &&
                                            (segment.endTime ?? segment.timestamp + 3) >= activePlaybackTime
                                        }
                                        highlightCommitments={highlightCommitments}
                                    />
                                </div>
                            );
                        })}
                    </div>

                    {/* Infinite scroll trigger and loading indicator */}
                    {(hasMore || isLoadingMore) && !isRecording && segments.length > 0 && (
                        <div ref={loadMoreTriggerRef} className="flex justify-center items-center py-4 mt-2">
                            {isLoadingMore ? (
                                <div className="flex items-center gap-2 text-muted-foreground">
                                    <div className="w-4 h-4 border-2 border-border border-t-gray-600 rounded-full animate-spin" />
                                    <span className="text-sm">Loading more...</span>
                                </div>
                            ) : hasMore && totalCount > 0 ? (
                                <span className="text-sm text-muted-foreground/70">
                                    Showing {loadedCount} of {totalCount} segments
                                </span>
                            ) : null}
                        </div>
                    )}

                    {/* Listening indicator when recording */}
                    {!isStopping && isRecording && !isPaused && !isProcessing && segments.length > 0 && (
                        <motion.div
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            className="flex items-center gap-2 mt-4 text-muted-foreground"
                        >
                            <div className="w-1.5 h-1.5 bg-rec rounded-full" />
                            <span className="text-xs font-mono text-sheen">Listening</span>
                        </motion.div>
                    )}
                </>
            ) : (
                // Simple rendering for small lists (better animations)
                <>
                    <div className="space-y-1">
                        {segments.map((segment) => {
                            const isStreaming = streamingSegmentId === segment.id;

                            return (
                                <motion.div
                                    key={segment.id}
                                    initial={{ opacity: 0, y: 5 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    transition={{ duration: 0.15 }}
                                >
                                    <TranscriptSegment
                                        id={segment.id}
                                        timestamp={segment.timestamp}
                                        text={getDisplayText(segment)}
                                        confidence={segment.confidence}
                                        speaker={segment.speaker}
                                        speakerName={segment.speakerName}
                                        isStreaming={isStreaming}
                                        showConfidence={showConfidence}
                                        searchQuery={searchQuery}
                                        onTimestampClick={onTimestampClick}
                                        onToggleImportant={onToggleImportant}
                                        onCorrect={onCorrect}
                                        onSetSpeaker={onSetSpeaker}
                                        onSpeakerClick={onSpeakerClick}
                                        highlighted={highlightId === segment.id}
                                        segmentNotes={notes?.filter((n) => n.segmentId === segment.id)}
                                        onAddNote={onAddNote}
                                        onDeleteNote={onDeleteNote}
                                        isActivePlayback={
                                            activePlaybackTime !== undefined &&
                                            segment.timestamp <= activePlaybackTime + 0.15 &&
                                            (segment.endTime ?? segment.timestamp + 3) >= activePlaybackTime
                                        }
                                        highlightCommitments={highlightCommitments}
                                    />
                                </motion.div>
                            );
                        })}
                    </div>

                    {/* Infinite scroll trigger (for small lists that grow) */}
                    {(hasMore || isLoadingMore) && !isRecording && segments.length > 0 && (
                        <div ref={loadMoreTriggerRef} className="flex justify-center items-center py-4 mt-2">
                            {isLoadingMore ? (
                                <div className="flex items-center gap-2 text-muted-foreground">
                                    <div className="w-4 h-4 border-2 border-border border-t-gray-600 rounded-full animate-spin" />
                                    <span className="text-sm">Loading more...</span>
                                </div>
                            ) : hasMore && totalCount > 0 ? (
                                <span className="text-sm text-muted-foreground/70">
                                    Showing {loadedCount} of {totalCount} segments
                                </span>
                            ) : null}
                        </div>
                    )}

                    {/* Listening indicator when recording */}
                    {!isStopping && isRecording && !isPaused && !isProcessing && segments.length > 0 && (
                        <motion.div
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            className="flex items-center gap-2 mt-4 text-muted-foreground"
                        >
                            <div className="w-1.5 h-1.5 bg-rec rounded-full" />
                            <span className="text-xs font-mono text-sheen">Listening</span>
                        </motion.div>
                    )}
                </>
            )}
            </div>
        </div>
    );
};
