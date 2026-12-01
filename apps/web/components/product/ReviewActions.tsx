'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useAuth } from '../../lib/auth-context';

const REASONS: Array<[string, string]> = [
  ['offensive', 'Offensive or abusive'],
  ['spam', 'Spam or an advert'],
  ['not_about_product', 'Not about this product'],
  ['personal_info', 'Shares someone’s personal details'],
  ['other', 'Something else'],
];

/** "Helpful" and "Report" under a review. Both need the customer to be signed in; counts are kept on the server. */
export function ReviewActions({ reviewId, helpfulCount }: { reviewId: string; helpfulCount: number }) {
  const { user } = useAuth();
  const [count, setCount] = useState(helpfulCount);
  const [voted, setVoted] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const call = async (path: string, body?: unknown) => {
    if (!user) return null;
    const idToken = await user.getIdToken();
    const res = await fetch(path, { method: 'POST', headers: { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) throw new Error(typeof data.error === 'string' ? data.error : 'Something went wrong. Please try again.');
    return data;
  };

  const helpful = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const data = (await call(`/api/reviews/${reviewId}/helpful`)) as { voted: boolean; count: number } | null;
      if (data) {
        setVoted(data.voted);
        setCount(data.count);
      }
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const report = async () => {
    if (!reason) return;
    setBusy(true);
    try {
      await call(`/api/reviews/${reviewId}/report`, { reason });
      setReporting(false);
      setMessage('Thank you. Our team will check this review.');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  };

  if (!user) {
    return (
      <p className="mt-3 text-xs text-ink/55">
        {count > 0 && `${count} found this helpful · `}
        <Link href="/signin" className="underline">Sign in</Link> to mark helpful or report
      </p>
    );
  }

  return (
    <div className="mt-3 space-y-2 text-xs">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" disabled={busy} aria-pressed={voted} onClick={helpful} className={`rounded-full border px-3 py-1 font-semibold ${voted ? 'border-ink bg-ink text-paper' : 'border-line text-ink hover:border-ink'} disabled:opacity-50`}>
          Helpful{count > 0 ? ` (${count})` : ''}
        </button>
        {!reporting && (
          <button type="button" onClick={() => setReporting(true)} className="text-ink/55 underline">
            Report
          </button>
        )}
      </div>
      {reporting && (
        <div className="flex flex-wrap items-center gap-2">
          <select value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Why are you reporting this review?" className="h-8 rounded-lg border border-line bg-paper px-2 text-xs">
            <option value="">Why are you reporting it?</option>
            {REASONS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
          <button type="button" disabled={!reason || busy} onClick={report} className="h-8 rounded-full bg-ink px-3 font-semibold text-paper disabled:opacity-40">
            Send report
          </button>
          <button type="button" onClick={() => setReporting(false)} className="text-ink/60">
            Cancel
          </button>
        </div>
      )}
      {message && <p className="text-ink/70">{message}</p>}
    </div>
  );
}
