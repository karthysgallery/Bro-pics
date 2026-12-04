'use client';

import { useCallback, useEffect, useState } from 'react';
import type { OfferPopupSettings } from '@bro-pics/shared';
import { useAuth } from '../../lib/auth-context';
import { useToast } from '../ui/Toast';

const INPUT = 'h-10 w-full rounded-lg border border-line bg-paper px-3 text-sm text-ink focus:border-gold focus:outline-none';

/**
 * Admin > Marketing > Offers: the welcome offer popup. The discount it shows is worked out from the coupon (the
 * admin picks the code, never types a percentage), so the popup can never promise more than checkout gives.
 */
export function OfferPopupCard() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [form, setForm] = useState<OfferPopupSettings | null>(null);
  const [couponInfo, setCouponInfo] = useState<{ exists: boolean; headline: string | null } | null>(null);
  const [saving, setSaving] = useState(false);

  const call = useCallback(
    async (init?: RequestInit) => {
      const token = await user!.getIdToken();
      const res = await fetch('/api/admin/offer-popup', { ...init, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` } });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error?.message ?? body?.error ?? 'Something went wrong');
      return body as { settings: OfferPopupSettings; coupon: { exists: boolean; headline: string | null } };
    },
    [user]
  );

  useEffect(() => {
    if (!user) return;
    call()
      .then((b) => {
        setForm(b.settings);
        setCouponInfo(b.coupon);
      })
      .catch((e) => showToast(String((e as Error).message), 'error'));
  }, [user, call, showToast]);

  if (!form) return null;
  const set = (patch: Partial<OfferPopupSettings>) => setForm({ ...form, ...patch });

  const save = async () => {
    setSaving(true);
    try {
      const b = await call({ method: 'PUT', body: JSON.stringify(form) });
      setForm(b.settings);
      setCouponInfo(b.coupon);
      showToast('Offer popup saved. Visitors see it on their next page.', 'success');
    } catch (e) {
      showToast(String((e as Error).message), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="rounded-card border border-line bg-paper p-5 shadow-sm" data-testid="offer-popup-admin">
      <h2 className="font-display text-xl font-semibold text-ink">Welcome offer popup</h2>
      <p className="mt-1 text-sm text-ink/60">
        Shown once to each visitor on whichever page they land, including product pages opened from an ad. It is hidden from customers the code
        cannot be used by (for example a returning customer and a first-order code), and while the coupon is off or has ended.
      </p>
      <div className="mt-4 space-y-4">
        <label className="flex items-center gap-2 text-sm font-medium text-ink">
          <input type="checkbox" checked={form.enabled} onChange={(e) => set({ enabled: e.target.checked })} className="h-4 w-4 accent-[#c9861a]" />
          Show the popup on the shop
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-sm">
            <span className="font-medium text-ink">Coupon code</span>
            <input className={`${INPUT} mt-1 font-mono uppercase`} value={form.couponCode} onChange={(e) => set({ couponCode: e.target.value.toUpperCase() })} />
            <span className="mt-1 block text-xs text-ink/55">
              {couponInfo?.exists
                ? `The popup will say: ${couponInfo.headline ?? 'no discount'} ON FRAMES (worked out from this coupon).`
                : 'No coupon with this code yet. Create it in Coupons first.'}
            </span>
          </label>
          <label className="block text-sm">
            <span className="font-medium text-ink">Headline</span>
            <input className={`${INPUT} mt-1`} maxLength={40} value={form.headline} onChange={(e) => set({ headline: e.target.value })} />
          </label>
        </div>
        <label className="block text-sm">
          <span className="font-medium text-ink">Message</span>
          <input className={`${INPUT} mt-1`} maxLength={160} value={form.message} onChange={(e) => set({ message: e.target.value })} />
        </label>
        <div className="grid gap-4 sm:grid-cols-4">
          <label className="block text-sm">
            <span className="font-medium text-ink">Button text</span>
            <input className={`${INPUT} mt-1`} maxLength={30} value={form.ctaLabel} onChange={(e) => set({ ctaLabel: e.target.value })} />
          </label>
          <label className="block text-sm">
            <span className="font-medium text-ink">Button goes to</span>
            <input className={`${INPUT} mt-1 font-mono`} value={form.ctaHref} onChange={(e) => set({ ctaHref: e.target.value })} />
          </label>
          <label className="block text-sm">
            <span className="font-medium text-ink">Show again after (hours)</span>
            <input type="number" min={1} max={720} className={`${INPUT} mt-1`} value={form.frequencyHours} onChange={(e) => set({ frequencyHours: Number(e.target.value) || 1 })} />
          </label>
          <label className="block text-sm">
            <span className="font-medium text-ink">Delay (seconds)</span>
            <input type="number" min={0} max={30} className={`${INPUT} mt-1`} value={form.delaySeconds} onChange={(e) => set({ delaySeconds: Math.max(0, Number(e.target.value) || 0) })} />
          </label>
        </div>
        <button type="button" onClick={save} disabled={saving} className="h-10 rounded-full bg-gold px-5 text-sm font-semibold text-ink transition-colors hover:bg-gold-deep disabled:opacity-60">
          {saving ? 'Saving…' : 'Save popup'}
        </button>
      </div>
    </section>
  );
}
