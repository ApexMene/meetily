'use client';

import { useCallback, useRef, useReducer, startTransition, useEffect, useState, memo } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useAutoScroll } from "@/hooks/useAutoScroll";
import { useTranscriptStreaming } from "@/hooks/useTranscriptStreaming";
import { ConfidenceIndicator } from "./ConfidenceIndicator";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";
import { RecordingStatusBar } from "./RecordingStatusBar";
import { motion, AnimatePresence } from "framer-motion";
import { Bookmark } from "lucide-react";
import { TranscriptSegmentData } from "@/types";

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
}: {
    id: string;
    timestamp: number;
    text: string;
    confidence?: number;
    speaker?: 'mic' | 'system' | null;
    speakerName?: string | null;
    isStreaming: boolean;
    showConfidence: boolean;
    searchQuery?: string;
    onTimestampClick?: (seconds: number) => void;
}) {
    const isBookmark = text.trim().startsWith('[BOOKMARK]');
    const rawDisplayText = isBookmark
        ? text.trim().replace(/^\[BOOKMARK\]\s*/i, '') || 'Key moment marked'
        : (cleanStopWords(text) || (text.trim() === '' ? '[Silence]' : text));
    const content = renderHighlightedText(rawDisplayText, searchQuery);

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
        <div id={`segment-${id}`} className="group py-2 px-2 -mx-2 rounded-lg hover:bg-raised/40 transition-colors">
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
                    {(speaker || speakerName) && (
                        // Fork: microphone = you, system audio = colleague name (Teams) or Others
                        <span className={`inline-block mr-2 rounded px-1.5 py-0.5 text-[11px] font-medium align-middle border ${
                            speaker === 'mic'
                                ? 'bg-rec/10 text-rec border-rec/20'
                                : 'bg-raised text-foreground/80 border-border'
                        }`}>
                            {speaker === 'mic' ? 'You' : (speakerName || 'Others')}
                        </span>
                    )}
                    {isStreaming ? (
                        <div className="bg-card border border-border rounded-lg px-3 py-2">
                            <p className="text-[14.5px] text-foreground leading-[1.65]">{content}</p>
                        </div>
                    ) : (
                        <p className="text-[14.5px] text-foreground/90 leading-[1.65]">{content}</p>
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
                                <span>{isPaused ? 'Paused' : 'Listening'}</span>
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
                                    />
                                </div>
                            );
                        })}
                    </div>

                    {/* Infinite scroll trigger and loading indicator */}
                    {(hasMore || isLoadingMore) && !isRecording && segments.length > 0 && (
                        <div ref={loadMoreTriggerRef} className="flex justify-center items-center py-4 mt-2">
                            {isLoadingMore ? (
                                <div className="flex items-center gap-2 text-gray-500">
                                    <div className="w-4 h-4 border-2 border-gray-300 border-t-gray-600 rounded-full animate-spin" />
                                    <span className="text-sm">Loading more...</span>
                                </div>
                            ) : hasMore && totalCount > 0 ? (
                                <span className="text-sm text-gray-400">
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
                            <div className="w-2 h-2 bg-rec rounded-full" />
                            <span className="text-xs font-mono">Listening</span>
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
                                    />
                                </motion.div>
                            );
                        })}
                    </div>

                    {/* Infinite scroll trigger (for small lists that grow) */}
                    {(hasMore || isLoadingMore) && !isRecording && segments.length > 0 && (
                        <div ref={loadMoreTriggerRef} className="flex justify-center items-center py-4 mt-2">
                            {isLoadingMore ? (
                                <div className="flex items-center gap-2 text-gray-500">
                                    <div className="w-4 h-4 border-2 border-gray-300 border-t-gray-600 rounded-full animate-spin" />
                                    <span className="text-sm">Loading more...</span>
                                </div>
                            ) : hasMore && totalCount > 0 ? (
                                <span className="text-sm text-gray-400">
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
                            <div className="w-2 h-2 bg-rec rounded-full" />
                            <span className="text-xs font-mono">Listening</span>
                        </motion.div>
                    )}
                </>
            )}
            </div>
        </div>
    );
};
