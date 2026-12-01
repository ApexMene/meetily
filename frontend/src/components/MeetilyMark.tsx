import React from 'react';

interface MeetilyMarkProps {
  className?: string;
}

/**
 * Meetily geometric app mark — Linear / Nothing inspired matte graphite squircle
 * with 5 rounded soundwave bars forming an "M" silhouette and a vermilion studio tally dot.
 */
export function MeetilyMark({ className = 'w-6 h-6' }: MeetilyMarkProps) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect x="2" y="2" width="60" height="60" rx="15" fill="#151618" stroke="#2c2d32" strokeWidth="2" />
      <rect x="17" y="18" width="4.5" height="28" rx="2.25" fill="#ededed" />
      <rect x="24" y="25" width="4.5" height="14" rx="2.25" fill="#ededed" />
      <rect x="31" y="21.5" width="4.5" height="21" rx="2.25" fill="#ededed" />
      <rect x="38" y="25" width="4.5" height="14" rx="2.25" fill="#ededed" />
      <rect x="45" y="18" width="4.5" height="28" rx="2.25" fill="#ededed" />
      <circle cx="49" cy="13.5" r="3" fill="#e5484d" />
    </svg>
  );
}
