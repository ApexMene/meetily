"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Search } from "lucide-react";
import { LANGUAGE_OPTIONS } from "@/lib/summary-languages";
import { useRecentLanguages } from "@/hooks/useRecentLanguages";

interface LanguagePickerPopoverProps {
  value: string | null;
  onChange: (code: string | null) => void;
  onClose: () => void;
  mode?: "meeting" | "settings";
  autoSubtitle?: string;
}

export function LanguagePickerPopover({
  value,
  onChange,
  onClose,
  mode = "meeting",
  autoSubtitle,
}: LanguagePickerPopoverProps) {
  const { recents } = useRecentLanguages();
  const [query, setQuery] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (!containerRef.current?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  const filter = query.trim().toLowerCase();

  const recentCodes = useMemo(() => new Set(recents), [recents]);

  const filteredAll = useMemo(() => {
    const options = mode === "meeting"
      ? LANGUAGE_OPTIONS.filter((l) => !recentCodes.has(l.code))
      : LANGUAGE_OPTIONS;
    if (!filter) return options;
    return options.filter(
      (l) =>
        l.code.toLowerCase().includes(filter) ||
        l.label.toLowerCase().includes(filter),
    );
  }, [filter, mode, recentCodes]);

  const recentsResolved = useMemo(
    () =>
      recents
        .map((code) => LANGUAGE_OPTIONS.find((l) => l.code === code))
        .filter((l): l is (typeof LANGUAGE_OPTIONS)[number] => Boolean(l))
        .filter(
          (l) =>
            !filter ||
            l.code.toLowerCase().includes(filter) ||
            l.label.toLowerCase().includes(filter),
        ),
    [recents, filter],
  );

  const showAuto = mode === "meeting" && (!filter || "auto".includes(filter));
  const showRecents = mode === "meeting" && recentsResolved.length > 0;
  const hasNoResults =
    filteredAll.length === 0 && recentsResolved.length === 0 && !showAuto;

  return (
    <div
      ref={containerRef}
      className="w-72 rounded-lg bg-card border border-border shadow-xl overflow-hidden"
      role="dialog"
      aria-label="Pick summary language"
    >
      <div className="flex items-center gap-2 px-3 py-2 border-b border-border">
        <Search className="w-3.5 h-3.5 text-muted-foreground shrink-0" strokeWidth={1.5} />
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search language..."
          className="flex-1 text-xs text-foreground bg-transparent border-none outline-none placeholder:text-muted-foreground"
        />
      </div>

      <div className="max-h-80 overflow-y-auto custom-scrollbar py-1">
        {showRecents && (
          <>
            <div className="px-3 pt-1.5 pb-1 text-[10.5px] font-medium text-muted-foreground">
              Recently used
            </div>
            {recentsResolved.map((opt) => (
              <button
                key={`recent-${opt.code}`}
                type="button"
                aria-pressed={value === opt.code}
                onClick={() => onChange(opt.code)}
                className={`flex w-full items-center justify-between px-3 py-1.5 text-xs hover:bg-raised text-left transition-colors ${
                  value === opt.code ? "text-foreground font-medium bg-raised/60" : "text-foreground/85"
                }`}
              >
                <span>
                  {opt.label}{" "}
                  <span className="font-mono text-[10.5px] text-muted-foreground">({opt.code})</span>
                </span>
                {value === opt.code && <Check className="w-3.5 h-3.5 text-foreground" strokeWidth={1.75} aria-hidden="true" />}
              </button>
            ))}
            <div className="my-1 h-px bg-border" />
          </>
        )}

        {showAuto && (
          <button
            type="button"
            aria-pressed={value === null}
            onClick={() => onChange(null)}
            className={`flex w-full items-center justify-between px-3 py-1.5 text-xs hover:bg-raised text-left transition-colors ${
              value === null ? "text-foreground font-medium bg-raised/60" : "text-foreground/85"
            }`}
          >
            <span className="flex flex-col">
              <span>Auto</span>
              {autoSubtitle && (
                <span className="text-[11px] font-normal text-muted-foreground">{autoSubtitle}</span>
              )}
            </span>
            {value === null && <Check className="w-3.5 h-3.5 text-foreground" strokeWidth={1.75} aria-hidden="true" />}
          </button>
        )}

        {filteredAll.length > 0 && (
          <div className="px-3 pt-1.5 pb-1 text-[10.5px] font-medium text-muted-foreground">
            {mode === "meeting" ? "Other languages" : "All languages"}
          </div>
        )}

        {filteredAll.map((opt) => (
          <button
            key={`all-${opt.code}`}
            type="button"
            aria-pressed={value === opt.code}
            onClick={() => onChange(opt.code)}
            className={`flex w-full items-center justify-between px-3 py-1.5 text-xs hover:bg-raised text-left transition-colors ${
              value === opt.code ? "text-foreground font-medium bg-raised/60" : "text-foreground/85"
            }`}
          >
            <span>
              {opt.label}{" "}
              <span className="font-mono text-[10.5px] text-muted-foreground">({opt.code})</span>
            </span>
            {value === opt.code && <Check className="w-3.5 h-3.5 text-foreground" strokeWidth={1.75} aria-hidden="true" />}
          </button>
        ))}

        {hasNoResults && (
          <div className="px-3 py-2 text-xs text-muted-foreground">No matches</div>
        )}
      </div>
    </div>
  );
}
