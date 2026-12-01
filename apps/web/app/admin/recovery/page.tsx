'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '../../../lib/auth-context';
import { useToast } from '../../../components/ui/Toast';

type Segment = 'abandoned_cart' | 'abandoned_checkout' | 'failed_payment' | 'pending_payment' | 'recovered' | 'expired';
type Consent = 'opted_in' | 'not_opted_in' | 'opted_out' | 'no_number';

interface Reminder {
  step: number;
  outcome: 'sent' | 'skipped' | 'failed';
  at: string;
  template: string | null;
  reason: string | null;
  manual: boolean;
  delivery: string | null;
}
interface Row {
  id: string;
  active: boolean;
  segment: Segment;
  customerName: string | null;
  phone: string | null;
  consent: Consent;
  items: Array<{ title: string; qty: number }>;
  itemCount: number;
  value: number;
  orderId: string | null;
  orderNo: string | null;
  lastActivityAt: string;
  createdAt: string;
  nextReminderAt: string | null;
  remindersSent: number;
  stepsDone: number;
  reminders: Reminder[];
  manualRequestedAt: string | null;
  recoveredAt: string | null;
  recoveredValue: number | null;
  recoveredAfterReminder: boolean;
  closedReason: string | null;
  contacted: { by: string; at: string; note: string | null } | null;
  linkOpenedAt: string | null;
  restoredAt: string | null;
  expiresAt: string;
}
interface Settings {
  automationEnabled: boolean;
  steps: Array<{ delayMinutes: number }>;
  quietStartHour: number;
  quietEndHour: number;
  expiryHours: number;
  minValue: number;
  checkoutOptInEnabled: boolean;
}
interface Template {
  key: string;
  name: string;
  category: string;
  variables: string[];
  body: string;
  button: string;
  footer: string;
}
interface Payload {
  records: Row[];
  limit: number;
  settings: Settings;
  serverStatus: { mode: 'off' | 'mock' | 'live'; testNumbers: number; lastRunAt: string } | null;
  templates: Template[];
  canManage: boolean;
  canMarkContacted: boolean;
}

const SEGMENT_LABEL: Record<Segment, string> = {
  abandoned_cart: 'Abandoned cart',
  abandoned_checkout: 'Abandoned checkout',
  failed_payment: 'Failed payment',
  pending_payment: 'Pending payment',
  recovered: 'Recovered',
  expired: 'Expired',
};
const SEGMENT_TONE: Record<Segment, string> = {
  abandoned_cart: 'bg-amber-50 text-amber-800',
  abandoned_checkout: 'bg-orange-50 text-orange-800',
  failed_payment: 'bg-red-50 text-red-700',
  pending_payment: 'bg-sky-50 text-sky-800',
  recovered: 'bg-emerald-50 text-emerald-800',
  expired: 'bg-field text-ink/60',
};
const CONSENT_TEXT: Record<Consent, string> = {
  opted_in: 'WhatsApp allowed',
  not_opted_in: 'No WhatsApp permission',
  opted_out: 'Said STOP',
  no_number: 'No number',
};
const CLOSED_TEXT: Record<string, string> = {
  cart_emptied: 'Customer emptied the cart',
  expired: 'Expired',
  stopped_by_staff: 'Stopped by staff',
  opted_out: 'Customer said STOP',
};

type Tab = 'active' | Segment | 'closed' | 'shopping';
const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'active', label: 'All open' },
  { id: 'abandoned_cart', label: 'Abandoned cart' },
  { id: 'abandoned_checkout', label: 'Abandoned checkout' },
  { id: 'failed_payment', label: 'Failed payment' },
  { id: 'pending_payment', label: 'Pending payment' },
  { id: 'recovered', label: 'Recovered' },
  { id: 'closed', label: 'Expired / closed' },
  { id: 'shopping', label: 'Still shopping' },
];

const formatINR = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
function ago(iso: string | null): string {
  if (!iso) return '—';
  const mins = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const h = Math.round(mins / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}
function when(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}
/** Active, no reminder yet, and the first reminder's wait has not passed: the customer is probably still shopping or paying. */
function stillShopping(r: Row, settings: Settings | undefined): boolean {
  if (!r.active || r.remindersSent > 0) return false;
  const first = settings?.steps[0]?.delayMinutes ?? 45;
  return Date.now() < Date.parse(r.lastActivityAt) + first * 60_000;
}
const hoursLabel = (mins: number) => (mins < 60 ? `${mins} min` : mins % 60 === 0 ? `${mins / 60} h` : `${(mins / 60).toFixed(1)} h`);

/**
 * Cart recovery: customers who left a cart, a checkout or a failed payment, what reminder they got, and who came back.
 * Everything shown is read from real records; nothing is sample data.
 */
export default function AdminRecoveryPage() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<Tab>('active');
  const [search, setSearch] = useState('');
  const [periodDays, setPeriodDays] = useState(30);
  const [openId, setOpenId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showTemplates, setShowTemplates] = useState(false);

  const api = useCallback(
    async (method: string, body?: unknown) => {
      const token = await user!.getIdToken();
      const res = await fetch('/api/admin/recovery', { method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
      const json = (await res.json().catch(() => ({}))) as Record<string, unknown> & { error?: { message?: string } | string };
      if (!res.ok) throw new Error(typeof json.error === 'string' ? json.error : json.error?.message ?? 'Something went wrong.');
      return json;
    },
    [user]
  );

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      setData((await api('GET')) as unknown as Payload);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not load cart recovery.', 'error');
    } finally {
      setLoading(false);
    }
  }, [user, api, showToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const since = Date.now() - periodDays * 86_400_000;
  const stats = useMemo(() => {
    const rows = (data?.records ?? []).filter((r) => !stillShopping(r, data?.settings));
    const open = rows.filter((r) => r.active);
    const inPeriod = rows.filter((r) => Date.parse(r.createdAt) >= since);
    const recovered = rows.filter((r) => r.segment === 'recovered' && r.recoveredAt && Date.parse(r.recoveredAt) >= since);
    const afterReminder = recovered.filter((r) => r.recoveredAfterReminder);
    const sent = rows.flatMap((r) => r.reminders).filter((m) => m.outcome === 'sent' && Date.parse(m.at) >= since);
    const finished = inPeriod.filter((r) => !r.active);
    const rate = finished.length ? Math.round((finished.filter((r) => r.segment === 'recovered').length / finished.length) * 100) : null;
    return {
      openCount: open.length,
      openValue: open.reduce((s, r) => s + r.value, 0),
      failed: open.filter((r) => r.segment === 'failed_payment').length,
      recoveredCount: recovered.length,
      recoveredValue: recovered.reduce((s, r) => s + (r.recoveredValue ?? r.value), 0),
      afterReminderCount: afterReminder.length,
      afterReminderValue: afterReminder.reduce((s, r) => s + (r.recoveredValue ?? r.value), 0),
      sent: sent.length,
      read: sent.filter((m) => m.delivery === 'read').length,
      rate,
    };
  }, [data, since]);

  const counts = useMemo(() => {
    const rows = data?.records ?? [];
    const c: Record<Tab, number> = { active: 0, abandoned_cart: 0, abandoned_checkout: 0, failed_payment: 0, pending_payment: 0, recovered: 0, expired: 0, closed: 0, shopping: 0 };
    for (const r of rows) {
      if (stillShopping(r, data?.settings)) c.shopping++;
      else if (r.active) {
        c.active++;
        c[r.segment]++;
      } else if (r.segment === 'recovered') c.recovered++;
      else c.closed++;
    }
    return c;
  }, [data]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.records ?? []).filter((r) => {
      const shopping = stillShopping(r, data?.settings);
      const inTab = tab === 'shopping' ? shopping : shopping ? false : tab === 'active' ? r.active : tab === 'recovered' ? r.segment === 'recovered' : tab === 'closed' ? !r.active && r.segment !== 'recovered' : r.active && r.segment === tab;
      if (!inTab) return false;
      if (!q) return true;
      return [r.customerName, r.phone, r.orderNo, ...r.items.map((i) => i.title)].some((v) => String(v ?? '').toLowerCase().includes(q));
    });
  }, [data, tab, search]);

  const act = async (row: Row, action: 'contacted' | 'send_now' | 'stop' | 'link') => {
    if (action === 'send_now' && !window.confirm(`Send the next WhatsApp reminder to ${row.customerName ?? 'this customer'} now?\n\nIt goes out within 10 minutes, and only if they allowed WhatsApp messages and have not paid yet.`)) return;
    if (action === 'stop' && !window.confirm('Stop all reminders for this customer? This cannot be undone for this cart.')) return;
    const note = action === 'contacted' ? window.prompt('Note (optional): how did you contact them?') : null;
    if (action === 'contacted' && note === null) return;
    setBusy(row.id + action);
    try {
      const res = await api('PATCH', { id: row.id, action, ...(note ? { note } : {}) });
      if (action === 'link') {
        await navigator.clipboard.writeText(String(res.link)).catch(() => undefined);
        showToast('Link copied. It works only for this customer, after they sign in.', 'success');
      } else {
        showToast(String(res.message ?? 'Done.'), 'success');
        await load();
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not do that.', 'error');
    } finally {
      setBusy(null);
    }
  };

  const mode = data?.serverStatus?.mode ?? 'off';
  const card = 'rounded-2xl border border-line bg-paper p-4';

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-6 md:p-8">
      <div className="flex flex-col gap-3 border-b border-line pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-xl font-bold text-ink md:text-2xl">Cart recovery</h1>
          <p className="max-w-2xl text-xs text-ink/60">
            Signed-in customers who left a cart, stopped at checkout, or whose payment failed. Reminders go on WhatsApp only to customers who allowed it, at most 3, and stop the moment they pay. Payment details live in{' '}
            <Link href="/admin/orders/payments" className="underline">
              Payments
            </Link>
            .
          </p>
        </div>
        <div className="flex gap-2">
          {data?.canManage && (
            <>
              <button type="button" onClick={() => setShowTemplates((v) => !v)} className="rounded-full border border-line px-4 py-2 text-xs font-semibold text-ink hover:border-ink">
                Message templates
              </button>
              <button type="button" onClick={() => setShowSettings((v) => !v)} className="rounded-full border border-ink px-4 py-2 text-xs font-semibold text-ink hover:bg-ink hover:text-paper">
                Settings
              </button>
            </>
          )}
        </div>
      </div>

      {data && (
        <div role="status" className={`rounded-2xl px-4 py-3 text-sm ${mode === 'live' && data.settings.automationEnabled ? 'bg-emerald-50 text-emerald-900' : 'bg-amber-50 text-amber-900'}`}>
          {mode === 'off' && <p>Reminders are switched off on the server, so nothing is sent to customers. Records below are still kept so you can see who left.</p>}
          {mode === 'mock' && <p>Test mode: the server runs every check and logs what it would send, but nothing reaches WhatsApp.</p>}
          {mode === 'live' && (
            <p>
              WhatsApp sending is on{data.serverStatus?.testNumbers ? `, but only to ${data.serverStatus.testNumbers} test number(s)` : ''}. Automatic reminders are {data.settings.automationEnabled ? 'ON' : 'OFF (only "Send reminder now" works)'}.
            </p>
          )}
          {data.serverStatus?.lastRunAt && <p className="mt-0.5 text-2xs opacity-70">Last check by the server: {ago(data.serverStatus.lastRunAt)}</p>}
        </div>
      )}

      {showSettings && data && <SettingsPanel initial={data.settings} onSave={async (s) => {
        try {
          await api('PUT', s);
          showToast('Settings saved.', 'success');
          setShowSettings(false);
          await load();
        } catch (err) {
          showToast(err instanceof Error ? err.message : 'Could not save.', 'error');
        }
      }} />}

      {showTemplates && data && (
        <div className={`${card} space-y-4`}>
          <p className="text-sm text-ink/70">
            Submit these 4 templates in WhatsApp Manager (category Marketing, language English) with a URL button to <code className="rounded bg-field px-1">https://karthysgallery.in/continue/{'{{1}}'}</code>. Meta must approve them before any reminder can be delivered. Marketing messages are paid from the WhatsApp wallet.
          </p>
          {data.templates.map((t) => (
            <div key={t.key} className="rounded-xl border border-line p-3">
              <p className="text-sm font-semibold text-ink">
                {t.name} <span className="ml-1 rounded-full bg-field px-2 py-0.5 text-2xs font-medium text-ink/60">{t.category}</span>
              </p>
              <p className="mt-1 whitespace-pre-wrap text-sm text-ink/80">{t.body}</p>
              <p className="mt-1 text-2xs text-ink/55">
                Footer: {t.footer}. Button: “{t.button}”. Variables: {t.variables.map((v, i) => `{{${i + 1}}} ${v}`).join(', ')}.
              </p>
            </div>
          ))}
        </div>
      )}

      <div className="flex items-center justify-end gap-2 text-xs text-ink/60">
        Period
        {[7, 30, 90].map((d) => (
          <button key={d} type="button" onClick={() => setPeriodDays(d)} className={`rounded-full px-3 py-1 ${periodDays === d ? 'bg-ink text-paper' : 'border border-line'}`}>
            {d} days
          </button>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className={card}>
          <p className="text-2xs text-ink/55">Open right now</p>
          <p className="mt-1 text-xl font-bold text-ink">{stats.openCount}</p>
          <p className="text-2xs text-ink/55">{formatINR(stats.openValue)} waiting{stats.failed ? ` · ${stats.failed} failed payment` : ''}</p>
        </div>
        <div className={card}>
          <p className="text-2xs text-ink/55">Came back and paid</p>
          <p className="mt-1 text-xl font-bold text-emerald-700">{stats.recoveredCount}</p>
          <p className="text-2xs text-ink/55">{formatINR(stats.recoveredValue)}</p>
        </div>
        <div className={card}>
          <p className="text-2xs text-ink/55">Paid after a reminder</p>
          <p className="mt-1 text-xl font-bold text-ink">{stats.afterReminderCount}</p>
          <p className="text-2xs text-ink/55">{formatINR(stats.afterReminderValue)}</p>
        </div>
        <div className={card}>
          <p className="text-2xs text-ink/55">Reminders sent</p>
          <p className="mt-1 text-xl font-bold text-ink">{stats.sent}</p>
          <p className="text-2xs text-ink/55">
            {stats.read} read{stats.rate !== null ? ` · ${stats.rate}% of finished carts recovered` : ''}
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="flex flex-wrap gap-1.5">
          {TABS.map((t) => (
            <button key={t.id} type="button" onClick={() => setTab(t.id)} className={`rounded-full px-3 py-1.5 text-xs font-semibold ${tab === t.id ? 'bg-ink text-paper' : 'border border-line text-ink/70 hover:border-ink'}`}>
              {t.label} <span className="opacity-60">{counts[t.id]}</span>
            </button>
          ))}
        </div>
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, number, order, product…" className="w-full rounded-xl border border-line bg-paper px-3 py-2 text-sm md:w-72" />
      </div>

      {loading && !data ? (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-20 animate-pulse rounded-2xl bg-field" />
          ))}
        </div>
      ) : shown.length === 0 ? (
        <p className="rounded-2xl border border-line p-8 text-center text-sm text-ink/60">
          {(data?.records.length ?? 0) === 0 ? 'No carts yet. When a signed-in customer leaves a cart or a payment, they appear here.' : 'Nothing in this view.'}
        </p>
      ) : (
        <ul className="space-y-2">
          {shown.map((r) => {
            const open = openId === r.id;
            return (
              <li key={r.id} className="rounded-2xl border border-line bg-paper">
                <button type="button" onClick={() => setOpenId(open ? null : r.id)} className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-left">
                  <span className="min-w-[10rem] flex-1">
                    <span className="block text-sm font-semibold text-ink">{r.customerName ?? 'Customer'}</span>
                    <span className="block text-2xs text-ink/55">
                      {r.phone ?? 'No number'} · {CONSENT_TEXT[r.consent]}
                    </span>
                  </span>
                  <span className="min-w-[10rem] flex-1 truncate text-xs text-ink/70">
                    {r.items[0]?.title ?? '—'}
                    {r.items.length > 1 ? ` + ${r.items.length - 1} more` : ''}
                  </span>
                  <span className="w-20 text-right text-sm font-semibold text-ink">{formatINR(r.recoveredValue ?? r.value)}</span>
                  <span className={`rounded-full px-2.5 py-0.5 text-2xs font-semibold ${SEGMENT_TONE[r.segment]}`}>{SEGMENT_LABEL[r.segment]}</span>
                  <span className="w-24 text-right text-2xs text-ink/55">{ago(r.lastActivityAt)}</span>
                  <span className="w-16 text-right text-2xs text-ink/55">{r.remindersSent}/3 sent</span>
                </button>

                {open && (
                  <div className="space-y-3 border-t border-line px-4 py-3 text-xs text-ink/75">
                    <div className="grid gap-3 md:grid-cols-2">
                      <div className="space-y-1">
                        <p className="font-semibold text-ink">Items</p>
                        {r.items.map((i, k) => (
                          <p key={k}>
                            {i.title} × {i.qty}
                          </p>
                        ))}
                        {r.orderNo && (
                          <p>
                            Order:{' '}
                            <Link href={`/admin/orders/${r.orderId}`} className="underline">
                              {r.orderNo}
                            </Link>
                          </p>
                        )}
                      </div>
                      <div className="space-y-1">
                        <p className="font-semibold text-ink">Timeline</p>
                        <p>Started {when(r.createdAt)} · last activity {when(r.lastActivityAt)}</p>
                        {r.active && <p>Next reminder: {r.nextReminderAt && r.stepsDone < 3 ? when(r.nextReminderAt) : 'none'} · link stops working {when(r.expiresAt)}</p>}
                        {r.linkOpenedAt && <p>Opened the link {when(r.linkOpenedAt)}</p>}
                        {r.restoredAt && <p>Put the items back in the cart {when(r.restoredAt)}</p>}
                        {r.recoveredAt && <p className="text-emerald-700">Paid {when(r.recoveredAt)}{r.recoveredAfterReminder ? ' after a reminder' : ''}</p>}
                        {r.closedReason && <p>Closed: {CLOSED_TEXT[r.closedReason] ?? r.closedReason}</p>}
                        {r.contacted && <p>Contacted {when(r.contacted.at)}{r.contacted.note ? `: ${r.contacted.note}` : ''}</p>}
                      </div>
                    </div>
                    {r.reminders.length > 0 && (
                      <div>
                        <p className="font-semibold text-ink">Reminders</p>
                        {[...r.reminders].sort((a, b) => a.step - b.step).map((m) => (
                          <p key={m.step}>
                            {m.step}. {when(m.at)}: {m.outcome === 'sent' ? `sent (${m.template})${m.delivery && m.delivery !== 'sent' ? `, ${m.delivery}` : ''}` : m.outcome === 'failed' ? `failed: ${m.reason}` : `not sent: ${m.reason}`}
                            {m.manual ? ' · by staff' : ''}
                          </p>
                        ))}
                      </div>
                    )}
                    <div className="flex flex-wrap gap-2 pt-1">
                      {r.phone && (
                        <a href={`https://wa.me/${r.phone.replace(/\D/g, '')}`} target="_blank" rel="noopener noreferrer" className="rounded-full border border-line px-3 py-1.5 font-semibold text-ink hover:border-ink">
                          Open WhatsApp chat
                        </a>
                      )}
                      {data?.canMarkContacted && (
                        <button type="button" disabled={busy !== null} onClick={() => act(r, 'contacted')} className="rounded-full border border-line px-3 py-1.5 font-semibold text-ink hover:border-ink disabled:opacity-40">
                          Mark contacted
                        </button>
                      )}
                      {data?.canManage && r.active && (
                        <>
                          <button type="button" disabled={busy !== null || r.consent !== 'opted_in' || r.remindersSent >= 3 || mode === 'off' || Boolean(r.manualRequestedAt)} onClick={() => act(r, 'send_now')} title={r.consent !== 'opted_in' ? 'The customer has not allowed WhatsApp messages.' : mode === 'off' ? 'Reminders are switched off on the server.' : ''} className="rounded-full bg-ink px-3 py-1.5 font-semibold text-paper disabled:opacity-40">
                            {r.manualRequestedAt ? 'Reminder queued' : 'Send reminder now'}
                          </button>
                          <button type="button" disabled={busy !== null} onClick={() => act(r, 'link')} className="rounded-full border border-line px-3 py-1.5 font-semibold text-ink hover:border-ink disabled:opacity-40">
                            Copy continue link
                          </button>
                          <button type="button" disabled={busy !== null} onClick={() => act(r, 'stop')} className="rounded-full px-3 py-1.5 font-semibold text-alert hover:underline disabled:opacity-40">
                            Stop reminders
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {data && data.records.length >= data.limit && <p className="text-center text-2xs text-ink/50">Showing the newest {data.limit} records.</p>}
    </div>
  );
}

function SettingsPanel({ initial, onSave }: { initial: Settings; onSave: (s: Settings) => Promise<void> }) {
  const [s, setS] = useState<Settings>(initial);
  const [saving, setSaving] = useState(false);
  const field = 'w-20 rounded-lg border border-line bg-paper px-2 py-1.5 text-right text-sm';
  const setStep = (i: number, hours: number) => setS((x) => ({ ...x, steps: x.steps.map((st, k) => (k === i ? { delayMinutes: Math.round(hours * 60) } : st)) }));
  return (
    <div className="space-y-4 rounded-2xl border border-line bg-paper p-4 text-sm">
      <label className="flex items-start gap-2.5">
        <input
          type="checkbox"
          className="mt-0.5 h-4 w-4 accent-ink"
          checked={s.automationEnabled}
          onChange={(e) => {
            if (e.target.checked && !window.confirm('Turn on automatic WhatsApp reminders?\n\nThey go only to customers who allowed WhatsApp messages, and only while the server switch is on. Each message is charged from the WhatsApp wallet.')) return;
            setS((x) => ({ ...x, automationEnabled: e.target.checked }));
          }}
        />
        <span>
          <span className="font-semibold text-ink">Automatic reminders</span>
          <span className="block text-xs text-ink/60">Off: nothing is sent automatically; staff can still send one with “Send reminder now”.</span>
        </span>
      </label>
      <label className="flex items-start gap-2.5">
        <input type="checkbox" className="mt-0.5 h-4 w-4 accent-ink" checked={s.checkoutOptInEnabled} onChange={(e) => setS((x) => ({ ...x, checkoutOptInEnabled: e.target.checked }))} />
        <span>
          <span className="font-semibold text-ink">Ask for WhatsApp permission at checkout</span>
          <span className="block text-xs text-ink/60">Shows an unticked box: “Send me order reminders and offers on WhatsApp. Reply STOP anytime to stop.” Reminders go only to customers who tick it (or said yes another way).</span>
        </span>
      </label>
      <div className="space-y-2">
        <p className="font-semibold text-ink">When to remind (after the customer&apos;s last activity)</p>
        {s.steps.map((st, i) => (
          <div key={i} className="flex items-center gap-2 text-xs">
            <span className="w-24">Reminder {i + 1}</span>
            <input aria-label={`Reminder ${i + 1} hours`} inputMode="decimal" className={field} value={String(+(st.delayMinutes / 60).toFixed(2))} onChange={(e) => setStep(i, Number(e.target.value) || 0)} />
            <span>hours ({hoursLabel(st.delayMinutes)})</span>
            {s.steps.length > 1 && (
              <button type="button" onClick={() => setS((x) => ({ ...x, steps: x.steps.filter((_, k) => k !== i) }))} className="text-ink/50 underline">
                remove
              </button>
            )}
          </div>
        ))}
        {s.steps.length < 3 && (
          <button type="button" onClick={() => setS((x) => ({ ...x, steps: [...x.steps, { delayMinutes: (x.steps.at(-1)?.delayMinutes ?? 0) + 24 * 60 }] }))} className="text-xs underline">
            Add a reminder
          </button>
        )}
      </div>
      <div className="flex flex-wrap gap-4 text-xs">
        <label className="flex items-center gap-2">
          No messages from
          <input className={field} inputMode="numeric" value={s.quietStartHour} onChange={(e) => setS((x) => ({ ...x, quietStartHour: Number(e.target.value) || 0 }))} />
          :00 to
          <input className={field} inputMode="numeric" value={s.quietEndHour} onChange={(e) => setS((x) => ({ ...x, quietEndHour: Number(e.target.value) || 0 }))} />
          :00 (India time)
        </label>
        <label className="flex items-center gap-2">
          Link works for
          <input className={field} inputMode="numeric" value={Math.round(s.expiryHours / 24)} onChange={(e) => setS((x) => ({ ...x, expiryHours: (Number(e.target.value) || 0) * 24 }))} />
          days
        </label>
        <label className="flex items-center gap-2">
          Only carts above ₹
          <input className={field} inputMode="numeric" value={s.minValue / 100} onChange={(e) => setS((x) => ({ ...x, minValue: Math.round((Number(e.target.value) || 0) * 100) }))} />
        </label>
      </div>
      <button
        type="button"
        disabled={saving}
        onClick={async () => {
          setSaving(true);
          await onSave(s);
          setSaving(false);
        }}
        className="rounded-full bg-ink px-5 py-2 text-xs font-semibold text-paper disabled:opacity-40"
      >
        {saving ? 'Saving…' : 'Save settings'}
      </button>
    </div>
  );
}
