'use client';

import React from 'react';

/**
 * One page frame for every top-level screen (Overview, Tasks, Settings), so they share the
 * same width, gutters and title row.
 */
export function PageContainer({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={`mx-auto w-full max-w-[1160px] px-4 sm:px-6 lg:px-8 py-6 ${className}`}>
      {children}
    </div>
  );
}

interface PageHeaderProps {
  title: string;
  /** Quiet count or meta next to the title, e.g. "4 open". */
  meta?: React.ReactNode;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
}

export function PageHeader({ title, meta, subtitle, actions }: PageHeaderProps) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <div className="flex items-baseline gap-2.5">
          <h1 className="text-[22px] leading-8 font-medium tracking-[-0.02em] text-foreground">{title}</h1>
          {meta != null && (
            <span className="text-xs font-mono tabular-nums text-muted-foreground">{meta}</span>
          )}
        </div>
        {subtitle != null && <p className="text-[13px] text-muted-foreground mt-0.5">{subtitle}</p>}
      </div>
      {actions != null && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Shared button looks for page headers, so actions match across screens. */
export const headerButton =
  'h-8 px-3 inline-flex items-center gap-1.5 rounded-md text-xs font-medium text-foreground/85 bg-card border border-border hover:text-foreground hover:bg-raised active:scale-[0.98] disabled:opacity-50 transition-[background-color,color,transform] duration-150';
export const headerIconButton =
  'h-8 w-8 inline-flex items-center justify-center rounded-md text-muted-foreground bg-card border border-border hover:text-foreground hover:bg-raised active:scale-[0.98] disabled:opacity-50 transition-[background-color,color,transform] duration-150';

/** Segmented control (List/Calendar, Open/Completed, Light/Dark). */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  size = 'md',
}: {
  value: T;
  options: { value: T; label: React.ReactNode }[];
  onChange: (v: T) => void;
  size?: 'sm' | 'md';
}) {
  const item = size === 'sm' ? 'h-6 px-2 text-[11px]' : 'h-7 px-3 text-xs';
  return (
    <div role="tablist" className="inline-flex items-center p-0.5 rounded-md bg-background border border-border">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={value === o.value}
          onClick={() => onChange(o.value)}
          className={`${item} inline-flex items-center gap-1.5 rounded font-medium transition-colors ${
            value === o.value ? 'bg-raised text-foreground' : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
