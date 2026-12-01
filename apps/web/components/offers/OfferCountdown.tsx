'use client';

import { useEffect, useState } from 'react';

/**
 * Time left on a real offer. `endsAt` is the offer's own end time saved on the server, so refreshing the page never
 * restarts it; the exact end date is always shown next to it. Shows nothing once the offer has ended (the server stops
 * applying it at the same moment).
 */
export function OfferCountdown({ endsAt, className = '' }: { endsAt: string; className?: string }) {
  const end = new Date(endsAt).getTime();
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);
  if (!Number.isFinite(end) || now === null || end <= now) return null;
  const mins = Math.floor((end - now) / 60_000);
  const days = Math.floor(mins / 1440);
  const hours = Math.floor((mins % 1440) / 60);
  const left = days > 0 ? `${days} day${days > 1 ? 's' : ''} ${hours} hr left` : hours > 0 ? `${hours} hr ${mins % 60} min left` : `${Math.max(1, mins)} min left`;
  const date = new Date(end).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
  return (
    <span className={className}>
      Ends {date} ({left})
    </span>
  );
}
