'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { INDIAN_STATES_AND_UTS, parsePincodeList } from '@bro-pics/shared';
import { useAuth } from '../../../../lib/auth-context';
import { AdminModal } from '../../../../components/admin/AdminModal';
import { useToast } from '../../../../components/ui/Toast';

/*
 * Delivery rules: charges by product, category, combo, PIN code, PIN range, state and order value. Checked before the
 * state-wise charges in Settings, which stay the fallback. Prices are worked out on the server at checkout and saved
 * on each order, so changing a rule never changes an order already placed.
 */

interface Range {
  from: string;
  to: string;
}
interface Rule {
  id: string;
  name: string;
  enabled: boolean;
  priority: number;
  productIds: string[];
  categoryIds: string[];
  comboIds: string[];
  pincodes: string[];
  pincodeRanges: Range[];
  states: string[];
  minOrderValue: number | null;
  maxOrderValue: number | null;
  charge: number;
  blocked: boolean;
  updatedAt: string | null;
}
interface Option {
  id: string;
  name: string;
}
interface Data {
  config: { enabled: boolean; mode: 'highest' | 'sum' };
  rules: Rule[];
  canEdit: boolean;
  options: { products: Option[]; categories: Option[]; combos: Option[] };
}

type Draft = Omit<Rule, 'id' | 'updatedAt'> & { id: string | null; pinText: string; chargeText: string; minText: string; maxText: string };

const rupees = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const toPaise = (text: string): number | null => {
  const t = text.trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : NaN;
};

const emptyDraft = (priority: number): Draft => ({
  id: null,
  name: '',
  enabled: true,
  priority,
  productIds: [],
  categoryIds: [],
  comboIds: [],
  pincodes: [],
  pincodeRanges: [],
  states: [],
  minOrderValue: null,
  maxOrderValue: null,
  charge: 0,
  blocked: false,
  pinText: '',
  chargeText: '0',
  minText: '',
  maxText: '',
});

const draftFrom = (r: Rule): Draft => ({
  ...r,
  pinText: [...r.pincodes, ...r.pincodeRanges.map((x) => `${x.from}-${x.to}`)].join('\n'),
  chargeText: String(r.charge / 100),
  minText: r.minOrderValue === null ? '' : String(r.minOrderValue / 100),
  maxText: r.maxOrderValue === null ? '' : String(r.maxOrderValue / 100),
});

function PickList({ label, options, selected, onChange }: { label: string; options: Option[]; selected: string[]; onChange: (ids: string[]) => void }) {
  const [q, setQ] = useState('');
  const shown = options.filter((o) => !q || o.name.toLowerCase().includes(q.toLowerCase())).slice(0, 200);
  return (
    <fieldset className="space-y-2">
      <legend className="text-xs font-semibold text-ink">
        {label} {selected.length > 0 && <span className="font-normal text-ink/60">({selected.length} chosen)</span>}
      </legend>
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" className="h-9 w-full rounded-lg border border-line bg-paper px-3 text-sm" />
      <div className="max-h-40 overflow-y-auto rounded-lg border border-line bg-paper p-2">
        {shown.length === 0 && <p className="px-1 py-2 text-xs text-ink/50">Nothing found.</p>}
        {shown.map((o) => (
          <label key={o.id} className="flex items-center gap-2 px-1 py-1 text-sm text-ink">
            <input type="checkbox" checked={selected.includes(o.id)} onChange={(e) => onChange(e.target.checked ? [...selected, o.id] : selected.filter((x) => x !== o.id))} />
            {o.name}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export default function DeliveryRulesPage() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [data, setData] = useState<Data | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const api = useCallback(
    async (path: string, init: RequestInit = {}) => {
      if (!user) throw new Error('Please sign in again.');
      const token = await user.getIdToken();
      const res = await fetch(path, { ...init, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(init.headers ?? {}) } });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        const err = (body as { error?: string | { message?: string } }).error;
        throw new Error(typeof err === 'string' ? err : (err?.message ?? 'Something went wrong.'));
      }
      return body;
    },
    [user]
  );

  const load = useCallback(async () => {
    try {
      setData((await api('/api/admin/shipping-rules')) as Data);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not load delivery rules.');
    }
  }, [api]);

  useEffect(() => {
    if (user) void load();
  }, [user, load]);

  const names = useMemo(() => {
    const m = new Map<string, string>();
    for (const list of [data?.options.products, data?.options.categories, data?.options.combos]) for (const o of list ?? []) m.set(o.id, o.name);
    return m;
  }, [data]);

  const saveConfig = async (config: Data['config']) => {
    setBusy(true);
    try {
      await api('/api/admin/shipping-rules', { method: 'PUT', body: JSON.stringify(config) });
      showToast(config.enabled ? 'Delivery rules are on.' : 'Delivery rules are off. Only the state-wise charges apply.', 'success');
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const saveRule = async () => {
    if (!draft) return;
    const pins = parsePincodeList(draft.pinText);
    if (pins.invalid.length > 0) return setFormError(`These are not PIN codes: ${pins.invalid.slice(0, 5).join(', ')}${pins.invalid.length > 5 ? '…' : ''}`);
    const charge = draft.blocked ? 0 : toPaise(draft.chargeText);
    const min = toPaise(draft.minText);
    const max = toPaise(draft.maxText);
    if (charge === null || Number.isNaN(charge)) return setFormError('Enter the delivery charge in rupees (0 for free).');
    if (Number.isNaN(min) || Number.isNaN(max)) return setFormError('Order value limits must be amounts in rupees.');
    const body = {
      name: draft.name,
      enabled: draft.enabled,
      priority: Math.round(draft.priority),
      productIds: draft.productIds,
      categoryIds: draft.categoryIds,
      comboIds: draft.comboIds,
      pincodes: pins.pincodes,
      pincodeRanges: pins.ranges,
      states: draft.states,
      minOrderValue: min,
      maxOrderValue: max,
      charge,
      blocked: draft.blocked,
    };
    setBusy(true);
    setFormError(null);
    try {
      await api(draft.id ? `/api/admin/shipping-rules/${draft.id}` : '/api/admin/shipping-rules', { method: draft.id ? 'PUT' : 'POST', body: JSON.stringify(body) });
      showToast('Rule saved.', 'success');
      setDraft(null);
      await load();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not save the rule.');
    } finally {
      setBusy(false);
    }
  };

  const removeRule = async (rule: Rule) => {
    if (!window.confirm(`Delete the rule "${rule.name}"? Orders already placed keep their delivery charge.`)) return;
    setBusy(true);
    try {
      await api(`/api/admin/shipping-rules/${rule.id}`, { method: 'DELETE' });
      showToast('Rule deleted.', 'success');
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not delete.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const loadCsv = async (file: File) => {
    if (!draft) return;
    if (file.size > 2_000_000) return setFormError('That file is too big. Use a CSV under 2 MB.');
    const text = await file.text();
    const parsed = parsePincodeList(text);
    setDraft({ ...draft, pinText: [draft.pinText, ...parsed.pincodes, ...parsed.ranges.map((r) => `${r.from}-${r.to}`)].filter(Boolean).join('\n') });
    setFormError(parsed.invalid.length > 0 ? `${parsed.invalid.length} lines were not PIN codes and were left out.` : null);
  };

  const describeWhat = (r: Rule) => {
    const parts = [
      ...r.productIds.map((id) => names.get(id) ?? 'Removed product'),
      ...r.categoryIds.map((id) => `${names.get(id) ?? 'Removed category'} (category)`),
      ...r.comboIds.map((id) => `${names.get(id) ?? 'Removed combo'} (combo)`),
    ];
    if (parts.length === 0) return 'Whole order';
    return parts.length > 3 ? `${parts.slice(0, 3).join(', ')} +${parts.length - 3} more` : parts.join(', ');
  };
  const describeWhere = (r: Rule) => {
    const parts = [
      ...(r.pincodes.length ? [`${r.pincodes.length} PIN code${r.pincodes.length > 1 ? 's' : ''}`] : []),
      ...r.pincodeRanges.map((x) => `${x.from}–${x.to}`),
      ...r.states,
    ];
    return parts.length === 0 ? 'Anywhere' : parts.length > 3 ? `${parts.slice(0, 3).join(', ')} +${parts.length - 3} more` : parts.join(', ');
  };
  const describeValue = (r: Rule) =>
    r.minOrderValue === null && r.maxOrderValue === null
      ? 'Any order value'
      : [r.minOrderValue !== null && `from ${rupees(r.minOrderValue)}`, r.maxOrderValue !== null && `up to ${rupees(r.maxOrderValue)}`].filter(Boolean).join(' ');

  if (loadError) return <div className="p-6 md:p-8 max-w-4xl mx-auto"><p className="rounded-xl bg-tint px-4 py-3 text-sm text-ink">{loadError}</p></div>;
  if (!data) return <div className="p-6 md:p-8 max-w-4xl mx-auto"><div className="h-40 animate-pulse rounded-2xl bg-field" /></div>;

  const { config, rules, canEdit, options } = data;
  const nextPriority = (rules.at(-1)?.priority ?? 0) + 10;

  return (
    <div className="p-6 md:p-8 max-w-4xl mx-auto space-y-6">
      <header className="space-y-2">
        <h1 className="text-xl md:text-2xl font-display font-bold text-ink">Delivery rules</h1>
        <p className="text-sm text-ink/70">
          Set delivery charges for particular products, categories, combos, PIN codes, states or order values. Anything a rule does not cover uses the state-wise charges in{' '}
          <Link href="/admin/settings" className="underline">Settings</Link>. Each order keeps the charge it was placed with, so changing a rule never changes an old order.
        </p>
      </header>

      <section className="rounded-2xl border border-line bg-paper p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-ink">Use these rules at checkout</h2>
            <p className="text-xs text-ink/60">{config.enabled ? 'On: rules below are used.' : 'Off: only the state-wise charges are used.'}</p>
          </div>
          <button
            type="button"
            disabled={!canEdit || busy}
            onClick={() => saveConfig({ ...config, enabled: !config.enabled })}
            className={`h-10 rounded-full px-5 text-xs font-bold ${config.enabled ? 'bg-ink text-paper' : 'bg-gold text-ink hover:bg-gold-deep'} disabled:opacity-50`}
          >
            {config.enabled ? 'Turn off' : 'Turn on'}
          </button>
        </div>
        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold text-ink">When a cart has items with different charges</legend>
          {(
            [
              ['highest', 'Charge only the highest one', 'Example: ₹0 + ₹60 + ₹40 → customer pays ₹60.'],
              ['sum', 'Add all the charges together', 'Example: ₹0 + ₹60 + ₹40 → customer pays ₹100.'],
            ] as const
          ).map(([mode, label, hint]) => (
            <label key={mode} className="flex items-start gap-3 rounded-xl border border-line px-3 py-2">
              <input type="radio" name="mode" checked={config.mode === mode} disabled={!canEdit || busy} onChange={() => saveConfig({ ...config, mode })} className="mt-1" />
              <span>
                <span className="block text-sm text-ink">{label}</span>
                <span className="block text-xs text-ink/60">{hint}</span>
              </span>
            </label>
          ))}
          <p className="text-xs text-ink/60">Items no rule covers share the state-wise charge, counted once. A whole-order rule (no products chosen) decides the charge for the whole order.</p>
        </fieldset>
      </section>

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-ink">Rules ({rules.length})</h2>
          {canEdit && (
            <button type="button" onClick={() => { setFormError(null); setDraft(emptyDraft(nextPriority)); }} className="h-10 rounded-full bg-gold px-5 text-xs font-bold text-ink hover:bg-gold-deep">
              Add a rule
            </button>
          )}
        </div>
        {rules.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-line px-5 py-8 text-center text-sm text-ink/60">No delivery rules yet. Checkout uses the state-wise charges.</p>
        ) : (
          <ul className="space-y-2">
            {rules.map((r) => (
              <li key={r.id} className={`rounded-2xl border border-line bg-paper p-4 ${r.enabled ? '' : 'opacity-60'}`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <p className="text-sm font-semibold text-ink">
                      {r.name} {!r.enabled && <span className="ml-1 rounded-full bg-field px-2 py-0.5 text-2xs font-normal">Off</span>}
                    </p>
                    <p className="text-xs text-ink/70">{describeWhat(r)} · {describeWhere(r)} · {describeValue(r)}</p>
                    <p className="text-xs text-ink/50">Checked in order {r.priority}</p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className={`text-sm font-semibold tabular-nums ${r.blocked ? 'text-alert' : 'text-ink'}`}>{r.blocked ? 'Cannot deliver' : r.charge === 0 ? 'Free' : rupees(r.charge)}</span>
                    {canEdit && (
                      <>
                        <button type="button" onClick={() => { setFormError(null); setDraft(draftFrom(r)); }} className="text-xs font-semibold underline">Edit</button>
                        <button type="button" disabled={busy} onClick={() => removeRule(r)} className="text-xs font-semibold text-alert underline">Delete</button>
                      </>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <AdminModal isOpen={draft !== null} onClose={() => setDraft(null)} title={draft?.id ? 'Edit delivery rule' : 'New delivery rule'} maxWidth="2xl">
        {draft && (
          <form
            className="space-y-5"
            onSubmit={(e) => {
              e.preventDefault();
              void saveRule();
            }}
          >
            <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
              <label className="space-y-1">
                <span className="text-xs font-semibold text-ink">Rule name</span>
                <input required maxLength={80} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="e.g. Vijay frame free in Trichy" className="h-10 w-full rounded-lg border border-line bg-paper px-3 text-sm" />
              </label>
              <label className="space-y-1">
                <span className="text-xs font-semibold text-ink">Check order</span>
                <input type="number" min={0} max={9999} value={draft.priority} onChange={(e) => setDraft({ ...draft, priority: Number(e.target.value) })} className="h-10 w-full rounded-lg border border-line bg-paper px-3 text-sm" />
              </label>
            </div>
            <p className="-mt-3 text-xs text-ink/55">Smaller numbers are checked first. The first matching rule for an item is used.</p>

            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-ink">Which items</h3>
              <p className="text-xs text-ink/60">Choose nothing to make a whole-order rule (for example, free delivery above an amount).</p>
              <div className="grid gap-4 sm:grid-cols-3">
                <PickList label="Products" options={options.products} selected={draft.productIds} onChange={(productIds) => setDraft({ ...draft, productIds })} />
                <PickList label="Categories" options={options.categories} selected={draft.categoryIds} onChange={(categoryIds) => setDraft({ ...draft, categoryIds })} />
                <PickList label="Combos" options={options.combos} selected={draft.comboIds} onChange={(comboIds) => setDraft({ ...draft, comboIds })} />
              </div>
            </div>

            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-ink">Where</h3>
              <p className="text-xs text-ink/60">Leave both empty for anywhere in India.</p>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="text-xs font-semibold text-ink">PIN codes or ranges</span>
                  <textarea rows={6} value={draft.pinText} onChange={(e) => setDraft({ ...draft, pinText: e.target.value })} placeholder={'620001\n600001\n620010-620030'} className="w-full rounded-lg border border-line bg-paper px-3 py-2 font-mono text-sm" />
                  <span className="flex items-center gap-2 text-xs text-ink/60">
                    One per line or comma separated.
                    <label className="cursor-pointer underline">
                      Import CSV
                      <input type="file" accept=".csv,.txt,text/csv,text/plain" className="sr-only" onChange={(e) => e.target.files?.[0] && loadCsv(e.target.files[0])} />
                    </label>
                  </span>
                </label>
                <PickList label="States" options={INDIAN_STATES_AND_UTS.map((s) => ({ id: s, name: s }))} selected={draft.states} onChange={(states) => setDraft({ ...draft, states })} />
              </div>
            </div>

            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-ink">Order value (optional)</h3>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="text-xs font-semibold text-ink">From ₹</span>
                  <input inputMode="decimal" value={draft.minText} onChange={(e) => setDraft({ ...draft, minText: e.target.value })} placeholder="e.g. 999" className="h-10 w-full rounded-lg border border-line bg-paper px-3 text-sm" />
                </label>
                <label className="space-y-1">
                  <span className="text-xs font-semibold text-ink">Up to ₹</span>
                  <input inputMode="decimal" value={draft.maxText} onChange={(e) => setDraft({ ...draft, maxText: e.target.value })} className="h-10 w-full rounded-lg border border-line bg-paper px-3 text-sm" />
                </label>
              </div>
              <p className="text-xs text-ink/55">Measured on the cart total before any coupon.</p>
            </div>

            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-ink">Charge</h3>
              <label className="flex items-center gap-2 text-sm text-ink">
                <input type="checkbox" checked={draft.blocked} onChange={(e) => setDraft({ ...draft, blocked: e.target.checked })} />
                We cannot deliver here (the customer is told before paying)
              </label>
              {!draft.blocked && (
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-ink">Delivery charge ₹ (0 = free)</span>
                  <input required inputMode="decimal" value={draft.chargeText} onChange={(e) => setDraft({ ...draft, chargeText: e.target.value })} className="h-10 w-40 rounded-lg border border-line bg-paper px-3 text-sm" />
                </label>
              )}
              <label className="flex items-center gap-2 text-sm text-ink">
                <input type="checkbox" checked={draft.enabled} onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })} />
                Rule is on
              </label>
            </div>

            {formError && <p role="alert" className="text-sm text-alert">{formError}</p>}
            <div className="flex justify-end gap-3">
              <button type="button" onClick={() => setDraft(null)} className="h-10 rounded-full px-5 text-xs font-semibold text-ink">Cancel</button>
              <button type="submit" disabled={busy} className="h-10 rounded-full bg-gold px-6 text-xs font-bold text-ink hover:bg-gold-deep disabled:opacity-50">{busy ? 'Saving…' : 'Save rule'}</button>
            </div>
          </form>
        )}
      </AdminModal>
    </div>
  );
}
