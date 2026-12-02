'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '../../../../lib/auth-context';

interface MetaEventRow {
  id: string;
  event: string;
  orderId: string | null;
  status: string;
  reason: string | null;
  error: string | null;
  attempts: number;
  received: number | null;
  test: boolean;
  eventTime: string | null;
  updatedAt: string | null;
}
interface Data {
  setup: { enabled: boolean; pixelSet: boolean; testMode: boolean };
  summary: Record<string, Record<string, number>>;
  events: MetaEventRow[];
  shown: number;
}

const STATUS_TEXT: Record<string, string> = {
  sent: 'Sent',
  queued: 'Waiting',
  sending: 'Sending',
  failed: 'Failed, will retry',
  failed_permanent: 'Failed',
  skipped: 'Not sent',
};
const REASON_TEXT: Record<string, string> = {
  no_consent: 'Customer did not allow ad cookies',
  not_paid: 'Order not paid',
  too_old: 'Older than 7 days (Meta refuses these)',
  no_items: 'Order had no items',
  disabled: 'Meta switched off, or token missing',
};
const ERROR_TEXT: Record<string, string> = {
  token: 'Meta refused the access token: renew it in Meta Events Manager',
  rate_limit: 'Meta asked us to slow down',
  invalid_data: 'Meta did not accept the event data',
  meta_down: 'Meta was not responding',
  network: 'Could not reach Meta',
  other: 'Meta returned an error',
};
const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '—');

/** Meta events: what the server sent to Meta's Conversions API, with failures and reasons. */
export default function MetaEventsPage() {
  const { user } = useAuth();
  const [data, setData] = useState<Data | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'problems'>('all');

  const load = useCallback(async () => {
    if (!user) return;
    try {
      const token = await user.getIdToken();
      const res = await fetch('/api/admin/meta-events', { headers: { Authorization: `Bearer ${token}` } });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((body as { error?: { message?: string } }).error?.message ?? 'Could not load Meta events.');
      setData(body as Data);
      setProblem(null);
    } catch (err) {
      setProblem(err instanceof Error ? err.message : 'Could not load Meta events.');
    }
  }, [user]);
  useEffect(() => {
    void load();
  }, [load]);

  const rows = useMemo(() => (data?.events ?? []).filter((e) => filter === 'all' || e.status.startsWith('failed')), [data, filter]);

  if (problem) return <div className="p-6 md:p-8 max-w-5xl mx-auto"><p className="rounded-xl bg-tint px-4 py-3 text-sm text-ink">{problem}</p></div>;
  if (!data) return <div className="p-6 md:p-8 max-w-5xl mx-auto"><div className="h-40 animate-pulse rounded-2xl bg-field" /></div>;

  const { setup, summary } = data;
  const eventNames = Object.keys(summary);

  return (
    <div className="p-6 md:p-8 max-w-5xl mx-auto space-y-6">
      <header className="space-y-1">
        <h1 className="text-xl md:text-2xl font-display font-bold text-ink">Meta events</h1>
        <p className="text-sm text-ink/70">What the shop&rsquo;s server sent to Meta (Conversions API). The browser Pixel sends the same events with the same id, so Meta counts each once.</p>
      </header>

      <section className="rounded-2xl border border-line bg-paper p-5 text-sm">
        <ul className="grid gap-2 sm:grid-cols-3">
          <li>{setup.enabled ? '✓ Meta is switched on' : '✗ Meta is switched off'}</li>
          <li>{setup.pixelSet ? '✓ Pixel ID is set' : '✗ No Pixel ID'}</li>
          <li>{setup.testMode ? 'Test mode: events go to Meta’s Test events tab' : 'Live mode'}</li>
        </ul>
        <p className="mt-3 text-xs text-ink/60">
          Change these in <Link href="/admin/settings" className="underline">Settings</Link>. The access token is kept in the server&rsquo;s secret store and never shown here.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-semibold text-ink">Last 7 days</h2>
        {eventNames.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-line px-5 py-6 text-center text-sm text-ink/60">No events in the last 7 days.</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-3">
            {eventNames.map((name) => (
              <div key={name} className="rounded-2xl border border-line bg-paper p-4">
                <p className="text-sm font-semibold text-ink">{name}</p>
                <ul className="mt-2 space-y-0.5 text-xs text-ink/70">
                  {Object.entries(summary[name]).map(([status, n]) => (
                    <li key={status} className="flex justify-between">
                      <span>{STATUS_TEXT[status] ?? status}</span>
                      <span className="tabular-nums">{n}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-ink">Recent events</h2>
          <div className="flex gap-1 text-xs">
            {(['all', 'problems'] as const).map((f) => (
              <button key={f} type="button" onClick={() => setFilter(f)} className={`rounded-full px-3 py-1 font-semibold ${filter === f ? 'bg-ink text-paper' : 'border border-line text-ink'}`}>
                {f === 'all' ? 'All' : 'Failed only'}
              </button>
            ))}
            <button type="button" onClick={() => void load()} className="rounded-full border border-line px-3 py-1 font-semibold text-ink">Refresh</button>
          </div>
        </div>
        {rows.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-line px-5 py-6 text-center text-sm text-ink/60">{filter === 'all' ? 'Nothing has been sent to Meta yet.' : 'No failed events.'}</p>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-line bg-paper">
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead className="border-b border-line text-ink/60">
                <tr>
                  <th className="p-3 font-semibold">Event</th>
                  <th className="p-3 font-semibold">When</th>
                  <th className="p-3 font-semibold">Result</th>
                  <th className="p-3 font-semibold">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((e) => (
                  <tr key={e.id}>
                    <td className="p-3 text-ink">
                      {e.event}
                      {e.orderId && (
                        <Link href={`/admin/orders/${e.orderId}`} className="ml-2 text-ink/60 underline">
                          order
                        </Link>
                      )}
                      {e.test && <span className="ml-2 rounded-full bg-tint px-2 py-0.5 text-2xs">Test</span>}
                    </td>
                    <td className="p-3 text-ink/70">{fmt(e.eventTime ?? e.updatedAt)}</td>
                    <td className={`p-3 font-semibold ${e.status.startsWith('failed') ? 'text-alert' : 'text-ink'}`}>{STATUS_TEXT[e.status] ?? e.status}</td>
                    <td className="p-3 text-ink/60">
                      {e.reason ? REASON_TEXT[e.reason] ?? 'Not sent' : e.error ? ERROR_TEXT[e.error] ?? ERROR_TEXT.other : e.received !== null ? `Meta received ${e.received}` : ''}
                      {e.attempts > 1 && ` · ${e.attempts} tries`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="text-xs text-ink/55">Showing the latest {data.shown}. Customer details sent to Meta are hashed and are not shown here.</p>
      </section>
    </div>
  );
}
