'use client';

import { useEffect, useState } from 'react';
import { useAuth } from '../../lib/auth-context';
import { useToast } from '../ui/Toast';

/** The two numbers behind the "high value" and "inactive" customer groups used by offers. */
export function OfferGroupSettings() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [open, setOpen] = useState(false);
  const [highValue, setHighValue] = useState('');
  const [inactiveDays, setInactiveDays] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open || !user) return;
    void (async () => {
      const token = await user.getIdToken();
      const res = await fetch('/api/admin/offer-settings', { headers: { Authorization: `Bearer ${token}` } });
      const body = (await res.json().catch(() => ({}))) as { settings?: { highValueMinPaise: number; inactiveDays: number } };
      if (body.settings) {
        setHighValue(String(body.settings.highValueMinPaise / 100));
        setInactiveDays(String(body.settings.inactiveDays));
      }
    })();
  }, [open, user]);

  const save = async () => {
    if (!user) return;
    setSaving(true);
    try {
      const token = await user.getIdToken();
      const res = await fetch('/api/admin/offer-settings', {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ highValueMinPaise: Math.round(Number(highValue) * 100), inactiveDays: Number(inactiveDays) }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      if (!res.ok) throw new Error(body.error?.message ?? 'Could not save.');
      showToast('Customer groups saved.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <details className="rounded-xl border border-line bg-paper p-4" onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary className="cursor-pointer text-xs font-bold text-ink">Customer groups for offers</summary>
      <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <label className="space-y-1 text-2xs text-ink/70">
          <span className="block font-semibold">High value: spent at least ₹</span>
          <input inputMode="numeric" value={highValue} onChange={(e) => setHighValue(e.target.value)} className="w-full rounded-xl border border-line bg-paper px-3 py-2 text-xs text-ink" />
        </label>
        <label className="space-y-1 text-2xs text-ink/70">
          <span className="block font-semibold">Inactive: no order for (days)</span>
          <input inputMode="numeric" value={inactiveDays} onChange={(e) => setInactiveDays(e.target.value)} className="w-full rounded-xl border border-line bg-paper px-3 py-2 text-xs text-ink" />
        </label>
        <button type="button" disabled={saving} onClick={save} className="h-9 rounded-xl bg-gold px-4 text-xs font-bold text-ink hover:bg-gold-deep disabled:opacity-50">
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
      <p className="mt-2 text-2xs text-ink/55">Counted from paid online orders on every account with the same WhatsApp number. New customer = no paid order yet; returning = at least one.</p>
    </details>
  );
}
