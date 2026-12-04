'use client';

import Link from 'next/link';
import { useCallback, useState } from 'react';
import { isSafeHref } from '@bro-pics/shared';
import { endLabel, useTimeLeft } from '../offers/LiveCountdown';

interface AnnouncementBarProps {
  text?: string;
  link?: string;
  speed?: number;
  /** 'flash': deep burgundy with gold, for a running sale. */
  tone?: 'standard' | 'flash';
  /** The real end of what the bar announces: "Offer ends in …" counts down to it, and after it the bar falls back. */
  endsAt?: string;
  /** The always-true line shown once the announced offer has ended. */
  fallbackText?: string;
}

// Only the always-true line. Pages normally pass real text (admin setting or
// LayoutChrome's shipping-aware default); this is just the last-resort fallback.
const DEFAULT_ANNOUNCEMENT = 'Made for your memories';

function parseAnnouncementSegments(rawText: string): string[] {
  const parts = rawText
    .split(/\s+[•✦|·*]\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts : [rawText.trim()];
}

export function AnnouncementBar({
  text,
  link,
  tone = 'standard',
  endsAt,
  fallbackText,
}: AnnouncementBarProps) {
  const [ended, setEnded] = useState(false);
  const onEnd = useCallback(() => setEnded(true), []);
  const left = useTimeLeft(endsAt ?? null, onEnd);
  // Once the announced offer is over, its message (and the sale colours) go, and the always-true line comes back.
  const over = Boolean(endsAt) && ended;
  const shownText = over ? fallbackText : text;
  const flash = tone === 'flash' && !over;
  const displayText = shownText && shownText.trim().length > 0 ? shownText : DEFAULT_ANNOUNCEMENT;
  const segments = [...parseAnnouncementSegments(displayText), ...(endsAt && !over && left ? [`Offer ends in ${left}`] : [])];
  const label = endsAt && !over ? `${displayText}. Offer ends ${endLabel(endsAt)}` : displayText;
  if (over) link = undefined;
  const repeatCount = Math.max(2, Math.ceil(8 / segments.length));
  const items = Array.from({ length: repeatCount }, () => segments).flat();

  const content = (
    <div
      role="img"
      aria-label={label}
      className={`w-full h-8 sm:h-8.5 flex items-center overflow-hidden ${flash ? 'bg-burgundy' : 'bg-ink'}`}
      data-tone={flash ? 'flash' : 'standard'}
    >
      <div className="flex w-max animate-announcement-marquee" aria-hidden="true">
        {/* Track Group 1 */}
        <div className="flex items-center shrink-0">
          {items.map((item, idx) => (
            <span key={`g1-${idx}`} className="inline-flex items-center">
              <span className={`px-3.5 sm:px-4 text-[11.5px] sm:text-[12px] font-medium tracking-[0.18em] uppercase whitespace-nowrap ${item.startsWith('Offer ends in') ? 'text-gold tabular-nums font-bold' : flash ? 'text-white' : 'text-[#f3e6cf]'}`}>
                {item}
              </span>
              <span
                className="text-gold text-xs select-none font-bold"
                aria-hidden="true"
              >
                ✦
              </span>
            </span>
          ))}
        </div>

        {/* Track Group 2 (seamless loop clone) */}
        <div className="flex items-center shrink-0">
          {items.map((item, idx) => (
            <span key={`g2-${idx}`} className="inline-flex items-center">
              <span className={`px-3.5 sm:px-4 text-[11.5px] sm:text-[12px] font-medium tracking-[0.18em] uppercase whitespace-nowrap ${item.startsWith('Offer ends in') ? 'text-gold tabular-nums font-bold' : flash ? 'text-white' : 'text-[#f3e6cf]'}`}>
                {item}
              </span>
              <span
                className="text-gold text-xs select-none font-bold"
                aria-hidden="true"
              >
                ✦
              </span>
            </span>
          ))}
        </div>
      </div>
    </div>
  );

  return (
    <aside
      aria-label="Announcements"
      className="relative w-full bg-accent-dark text-white overflow-hidden select-none border-b border-white/10 z-30"
    >
      {link && isSafeHref(link) ? (
        <Link
          href={link}
          className="block hover:opacity-95 transition-opacity"
          aria-label="Announcement Link"
        >
          {content}
        </Link>
      ) : (
        content
      )}
    </aside>
  );
}

export default AnnouncementBar;

