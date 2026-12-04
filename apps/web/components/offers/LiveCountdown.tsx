'use client';

import { useEffect, useState } from 'react';
import { formatTimeLeft } from '@bro-pics/shared';

/**
 * Seconds-accurate time left to a REAL end saved on the server (a campaign's end or the customer's own window), so a
 * refresh never restarts it. Renders nothing before the first tick (no server/browser mismatch) or once over, and
 * calls onEnd then, so the caller can hide the offer.
 */
export function useTimeLeft(endsAt: string | null | undefined, onEnd?: () => void): string | null {
  const end = endsAt ? Date.parse(endsAt) : NaN;
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    if (!Number.isFinite(end)) return;
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [end]);
  const left = now === null || !Number.isFinite(end) ? null : formatTimeLeft(end - now);
  const over = now !== null && Number.isFinite(end) && end <= now;
  useEffect(() => {
    if (over) onEnd?.();
  }, [over, onEnd]);
  return left;
}

/** "Ends 4 Dec, 6:30 pm": the exact end, always shown next to a countdown. */
export function endLabel(endsAt: string): string {
  return new Date(endsAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
}
