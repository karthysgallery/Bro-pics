'use client';

import { useEffect, useState } from 'react';
import { useAuth } from '../../../lib/auth-context';
import { AdminDrawer } from '../../../components/admin/AdminDrawer';
import { StatusChip } from '../../../components/admin/StatusChip';
import { FormField } from '../../../components/admin/AdminForm';
import { useToast } from '../../../components/ui/Toast';
import { OfferGroupSettings } from '../../../components/admin/OfferGroupSettings';
import { FrameOfferEditor, frameOfferFromCoupon, frameOfferToCoupon, type FrameOfferForm } from '../../../components/admin/FrameOfferEditor';
import { OFFER_SEGMENTS, OFFER_SEGMENT_LABELS, type Coupon, type OfferSegment } from '@bro-pics/shared';

interface CouponFormState {
  code: string;
  type: 'percent' | 'flat' | 'free_ship';
  value: number;
  minOrder?: number;
  maxDiscountCap?: number;
  perUserLimit?: number;
  usageLimit?: number;
  startsAt: string;
  endsAt: string;
  isActive: boolean;
  name: string;
  description: string;
  autoApply: boolean;
  showOnProductPage: boolean;
  firstOrderOnly: boolean;
  segments: OfferSegment[];
  excludedProductIds: string[];
  personalWindowMinutes: string;
  advertisedMaxPercent: string;
  frameOffer: FrameOfferForm | null;
}

const BLANK_COUPON: CouponFormState = {
  code: '',
  type: 'percent',
  value: 10,
  minOrder: 0,
  maxDiscountCap: undefined,
  perUserLimit: 1,
  usageLimit: undefined,
  startsAt: toLocalInput(new Date()),
  endsAt: toLocalInput(new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)),
  isActive: true,
  name: '',
  description: '',
  autoApply: false,
  showOnProductPage: false,
  firstOrderOnly: false,
  segments: [],
  excludedProductIds: [],
  personalWindowMinutes: '',
  advertisedMaxPercent: '',
  frameOffer: null,
};

/**
 * A saved date (ISO text, or a Firestore timestamp sent as {_seconds}) as the date-time box's own local value. Local on
 * purpose: the form saves the box's value as local time, so loading it any other way moved the dates on every edit.
 */
function toLocalInput(dateVal: unknown): string {
  const ms =
    dateVal && typeof dateVal === 'object' && '_seconds' in (dateVal as object)
      ? (dateVal as { _seconds: number })._seconds * 1000
      : typeof dateVal === 'string' || dateVal instanceof Date
        ? new Date(dateVal).getTime()
        : NaN;
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`;
}

function formatISTDate(dateVal: unknown): string {
  if (!dateVal) return '—';
  if (typeof dateVal === 'object' && '_seconds' in (dateVal as { _seconds: number })) {
    return new Date((dateVal as { _seconds: number })._seconds * 1000).toLocaleDateString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  }
  const d = new Date(dateVal as string | number | Date);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export default function AdminCouponsPage() {
  const { user } = useAuth();
  const { showToast } = useToast();

  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');

  // Drawer / Form State
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingCoupon, setEditingCoupon] = useState<Coupon | null>(null);
  const [form, setForm] = useState<CouponFormState>(BLANK_COUPON);
  const [isSaving, setIsSaving] = useState(false);
  const [productOptions, setProductOptions] = useState<Array<{ id: string; title: string }>>([]);
  const [productQuery, setProductQuery] = useState('');

  useEffect(() => {
    if (!drawerOpen || !user || productOptions.length > 0) return;
    void (async () => {
      try {
        const token = await user.getIdToken();
        const res = await fetch('/api/admin/products', { headers: { Authorization: `Bearer ${token}` } });
        const data = (await res.json().catch(() => ({}))) as { products?: Array<{ id: string; title?: string }> };
        setProductOptions((data.products ?? []).map((p) => ({ id: p.id, title: p.title ?? p.id })).sort((a, b) => a.title.localeCompare(b.title)));
      } catch {
        /* the picker stays empty; saving still works */
      }
    })();
  }, [drawerOpen, user, productOptions.length]);

  // Fetch coupons
  const fetchCoupons = async () => {
    if (!user) return;
    setLoading(true);
    try {
      const token = await user.getIdToken();
      const res = await fetch('/api/admin/coupons', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error('Failed to load coupons');
      const data = await res.json();
      setCoupons(data.coupons || []);
    } catch {
      showToast('Error loading discount coupons', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchCoupons();
  }, [user]);

  // Open Create
  const handleOpenCreate = () => {
    setEditingCoupon(null);
    setForm(BLANK_COUPON);
    setDrawerOpen(true);
  };

  // Open Edit
  const handleOpenEdit = (c: Coupon) => {
    setEditingCoupon(c);
    setForm({
      code: c.code,
      type: c.type,
      value: c.type === 'flat' ? Math.round(c.value / 100) : c.value,
      minOrder: c.minOrder ? Math.round(c.minOrder / 100) : 0,
      maxDiscountCap: c.maxDiscountCap ? Math.round(c.maxDiscountCap / 100) : undefined,
      perUserLimit: c.perUserLimit || 1,
      usageLimit: c.usageLimit || undefined,
      startsAt: toLocalInput(c.startsAt),
      endsAt: toLocalInput(c.endsAt),
      isActive: c.isActive ?? true,
      name: c.name ?? '',
      description: c.description ?? '',
      autoApply: c.autoApply === true,
      showOnProductPage: c.showOnProductPage === true,
      firstOrderOnly: c.firstOrderOnly === true,
      segments: c.segments ?? [],
      excludedProductIds: c.excludedProductIds ?? [],
      personalWindowMinutes: c.personalWindowMinutes ? String(c.personalWindowMinutes) : '',
      advertisedMaxPercent: c.advertisedMaxPercent ? String(c.advertisedMaxPercent) : '',
      frameOffer: frameOfferFromCoupon(c.qtyTiers),
    });
    setDrawerOpen(true);
  };

  // Save Coupon
  const handleSaveCoupon = async () => {
    if (!user) return;
    if (!form.code.trim()) {
      showToast('Coupon code is required', 'error');
      return;
    }

    setIsSaving(true);
    try {
      const frameProblem = (() => {
        const f = form.frameOffer;
        if (!f) return null;
        if (f.productIds.length === 0) return 'Frame-count pricing: add at least one product.';
        if (f.singleMinPercent > f.singleMaxPercent) return 'Frame-count pricing: the one-frame "from" percent is above the "to" percent.';
        if (f.bundles.some((b) => !(b.totalRupees > 0))) return 'Frame-count pricing: give every bundle a total above ₹0.';
        if (f.bundles.some((b) => b.variantIds.length === 0)) return 'Frame-count pricing: tick at least one size for every bundle.';
        return null;
      })();
      if (frameProblem) {
        showToast(frameProblem, 'error');
        setIsSaving(false);
        return;
      }
      const advertised = form.advertisedMaxPercent.trim() ? Math.round(Number(form.advertisedMaxPercent)) : null;
      if (advertised !== null && !(advertised >= 1 && advertised <= 100)) {
        showToast('Maximum advertised discount must be between 1 and 100%, or left empty.', 'error');
        setIsSaving(false);
        return;
      }
      const token = await user.getIdToken();
      const payload = {
        code: form.code.trim().toUpperCase(),
        type: form.type,
        value: form.type === 'flat' ? Math.round(form.value * 100) : form.value,
        minOrder: form.minOrder ? Math.round(form.minOrder * 100) : 0,
        maxDiscountCap: form.maxDiscountCap ? Math.round(form.maxDiscountCap * 100) : undefined,
        perUserLimit: Number(form.perUserLimit) || 1,
        usageLimit: form.usageLimit ? Number(form.usageLimit) : undefined,
        startsAt: new Date(form.startsAt).toISOString(),
        endsAt: new Date(form.endsAt).toISOString(),
        // This form has no scope controls, so an edit must carry the coupon's
        // existing scope through untouched — hard-coding 'all' here used to turn a
        // product- or category-limited coupon into a store-wide one on any edit.
        appliesTo: editingCoupon?.appliesTo ?? ('all' as const),
        ...(editingCoupon?.productIds && { productIds: editingCoupon.productIds }),
        ...(editingCoupon?.categoryIds && { categoryIds: editingCoupon.categoryIds }),
        isActive: form.isActive,
        name: form.name.trim() || undefined,
        description: form.description.trim() || undefined,
        autoApply: form.autoApply,
        showOnProductPage: form.showOnProductPage,
        firstOrderOnly: form.firstOrderOnly,
        segments: form.segments,
        excludedProductIds: form.excludedProductIds,
        personalWindowMinutes: form.personalWindowMinutes.trim() ? Math.round(Number(form.personalWindowMinutes)) : null,
        // Sent only when set, or to clear one the coupon had: a coupon without these is saved exactly as before.
        ...(advertised !== null ? { advertisedMaxPercent: advertised } : editingCoupon?.advertisedMaxPercent ? { advertisedMaxPercent: null } : {}),
        ...(form.frameOffer ? { qtyTiers: frameOfferToCoupon(form.frameOffer) } : editingCoupon?.qtyTiers ? { qtyTiers: null } : {}),
      };
      if (form.autoApply && !form.name.trim()) {
        showToast('Give an automatic offer a name: customers see it at checkout.', 'error');
        setIsSaving(false);
        return;
      }

      if (editingCoupon) {
        // The code is the coupon's id (in the URL), not an editable field: the update API rejects it in the body.
        const { code: _code, ...updatePayload } = payload;
        const res = await fetch(`/api/admin/coupons/${editingCoupon.code}`, {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(updatePayload),
        });
        if (!res.ok) {
          const errData = await res.json();
          throw new Error(errData.error?.message || 'Failed to update coupon');
        }
        showToast(`Coupon ${form.code} updated`, 'success');
      } else {
        const res = await fetch('/api/admin/coupons', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          const errData = await res.json();
          throw new Error(errData.error?.message || 'Failed to create coupon');
        }
        showToast(`Coupon ${form.code} created`, 'success');
      }

      setDrawerOpen(false);
      fetchCoupons();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error saving coupon';
      showToast(msg, 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const filteredCoupons = coupons.filter((c) => {
    if (!searchQuery.trim()) return true;
    return c.code.toLowerCase().includes(searchQuery.toLowerCase());
  });

  return (
    <div className="p-6 md:p-8 max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-line pb-4">
        <div>
          <h1 className="text-xl md:text-2xl font-display font-bold text-ink">
            Discount Coupons & Promotional Offers
          </h1>
          <p className="text-xs text-ink/60">
            Create discount codes and automatic offers: percentage, flat or free delivery, with a minimum order, limits, real start and end times, first-order-only and customer groups.
          </p>
        </div>

        <button
          type="button"
          onClick={handleOpenCreate}
          className="px-4 py-2 rounded-xl bg-gold hover:bg-gold-deep text-ink text-xs font-semibold transition-colors shadow-xs"
        >
          + Create Coupon
        </button>
      </div>

      <OfferGroupSettings />

      {/* Search */}
      <div className="flex items-center gap-3">
        <div className="relative flex-1 max-w-md">
          <span className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-ink/40 text-xs">
<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
          </span>
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search coupon by code (e.g. SAVE10)..."
            className="w-full pl-8 pr-3 py-2 text-xs rounded-xl border border-line bg-paper text-ink placeholder:text-ink/40 focus:outline-none focus:border-gold"
          />
        </div>
      </div>

      {/* Table */}
      <div className="rounded-2xl border border-line bg-paper shadow-xs overflow-hidden">
        {loading ? (
          <div className="p-8 space-y-3 animate-pulse">
            <div className="h-10 bg-field rounded-xl" />
            <div className="h-10 bg-field rounded-xl" />
          </div>
        ) : filteredCoupons.length === 0 ? (
          <div className="p-16 text-center text-xs text-ink/50 space-y-3">
            <p>No coupons found.</p>
            <button
              type="button"
              onClick={handleOpenCreate}
              className="px-3.5 py-1.5 rounded-xl bg-gold text-ink text-xs font-semibold"
            >
              Create First Coupon
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="bg-field/70 border-b border-line text-2xs uppercase tracking-wider text-ink/60 font-semibold">
                  <th className="p-3">Coupon Code</th>
                  <th className="p-3">Discount</th>
                  <th className="p-3">Min Order</th>
                  <th className="p-3">Redemptions</th>
                  <th className="p-3">Validity</th>
                  <th className="p-3">Status</th>
                  <th className="p-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {filteredCoupons.map((c) => (
                  <tr key={c.code} className="hover:bg-field/30 transition-colors">
                    <td className="p-3 font-mono font-bold text-ink">
                      {c.code}
                      {(c.autoApply || c.showOnProductPage || c.firstOrderOnly || (c.segments?.length ?? 0) > 0) && (
                        <span className="mt-1 block font-sans text-2xs font-normal text-ink/60">
                          {[c.autoApply && 'Automatic', c.showOnProductPage && 'On product pages', c.firstOrderOnly && 'First order', (c.segments?.length ?? 0) > 0 && `${c.segments!.length} group${c.segments!.length > 1 ? 's' : ''}`].filter(Boolean).join(', ')}
                        </span>
                      )}
                    </td>

                    <td className="p-3 font-bold text-emerald-700">
                      {c.type === 'percent' ? `${c.value}% OFF` : `₹${(c.value / 100).toFixed(0)} OFF`}
                    </td>

                    <td className="p-3 text-ink/70">
                      {c.minOrder ? `₹${(c.minOrder / 100).toFixed(0)}` : 'None'}
                    </td>

                    <td className="p-3 text-ink">
                      <span className="font-bold">{c.usedCount || 0}</span>
                      {c.usageLimit ? <span className="text-ink/40"> / {c.usageLimit}</span> : <span className="text-ink/40"> (Unlimited)</span>}
                    </td>

                    <td className="p-3 text-ink/70 font-mono text-2xs">
                      {formatISTDate(c.startsAt)} → {formatISTDate(c.endsAt)}
                    </td>

                    <td className="p-3">
                      <StatusChip status={c.isActive ? 'published' : 'archived'} size="sm" />
                    </td>

                    <td className="p-3 text-right">
                      <button
                        type="button"
                        onClick={() => handleOpenEdit(c)}
                        className="px-3 py-1.5 rounded-lg bg-gold/10 hover:bg-gold/20 text-gold-deep text-2xs font-bold transition-colors"
                      >
                        Edit
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Drawer */}
      <AdminDrawer
        isOpen={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={editingCoupon ? `Edit Coupon: ${editingCoupon.code}` : 'Create New Coupon'}
        subtitle="Configure discount rules, threshold restrictions, and expiry"
      >
        <div className="space-y-4 text-xs">
          <FormField label="Coupon Code" required hint="e.g. WELCOME10, FESTIVE2026">
            <input
              type="text"
              value={form.code}
              disabled={Boolean(editingCoupon)}
              onChange={(e) => setForm((prev) => ({ ...prev, code: e.target.value.toUpperCase() }))}
              placeholder="FESTIVE20"
              className="w-full px-3 py-2 text-xs rounded-xl border border-line bg-paper text-ink font-mono uppercase focus:outline-none focus:border-gold disabled:opacity-50"
            />
          </FormField>

          <div className="grid grid-cols-2 gap-3">
            <FormField label="Discount Type" required>
              <select
                value={form.type}
                onChange={(e) => setForm((prev) => ({ ...prev, type: e.target.value as 'percent' | 'flat' | 'free_ship' }))}
                className="w-full px-3 py-2 text-xs rounded-xl border border-line bg-paper text-ink focus:outline-none focus:border-gold"
              >
                <option value="percent">Percentage (%)</option>
                <option value="flat">Flat Amount (₹)</option>
              </select>
            </FormField>

            <FormField label={form.type === 'percent' ? 'Discount Percentage (%)' : 'Flat Discount (₹)'} required>
              <input
                type="number"
                min={1}
                max={form.type === 'percent' ? 100 : 50000}
                value={form.value}
                onChange={(e) => setForm((prev) => ({ ...prev, value: Number(e.target.value) || 0 }))}
                className="w-full px-3 py-2 text-xs rounded-xl border border-line bg-paper text-ink font-bold focus:outline-none focus:border-gold"
              />
            </FormField>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <FormField label="Min Order Subtotal (₹)" hint="0 for no minimum">
              <input
                type="number"
                min={0}
                value={form.minOrder || 0}
                onChange={(e) => setForm((prev) => ({ ...prev, minOrder: Number(e.target.value) || 0 }))}
                className="w-full px-3 py-2 text-xs rounded-xl border border-line bg-paper text-ink focus:outline-none focus:border-gold"
              />
            </FormField>

            {form.type === 'percent' && (
              <FormField label="Max Cap Discount (₹)" hint="Optional ceiling">
                <input
                  type="number"
                  min={0}
                  value={form.maxDiscountCap || ''}
                  onChange={(e) => setForm((prev) => ({ ...prev, maxDiscountCap: e.target.value ? Number(e.target.value) : undefined }))}
                  placeholder="e.g. 500"
                  className="w-full px-3 py-2 text-xs rounded-xl border border-line bg-paper text-ink focus:outline-none focus:border-gold"
                />
              </FormField>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <FormField label="Per-User Redemption Limit">
              <input
                type="number"
                min={1}
                value={form.perUserLimit || 1}
                onChange={(e) => setForm((prev) => ({ ...prev, perUserLimit: Number(e.target.value) || 1 }))}
                className="w-full px-3 py-2 text-xs rounded-xl border border-line bg-paper text-ink focus:outline-none focus:border-gold"
              />
            </FormField>

            <FormField label="Total Campaign Usage Cap" hint="Leave empty for unlimited">
              <input
                type="number"
                min={1}
                value={form.usageLimit || ''}
                onChange={(e) => setForm((prev) => ({ ...prev, usageLimit: e.target.value ? Number(e.target.value) : undefined }))}
                placeholder="Unlimited"
                className="w-full px-3 py-2 text-xs rounded-xl border border-line bg-paper text-ink focus:outline-none focus:border-gold"
              />
            </FormField>
          </div>

          <div className="grid grid-cols-2 gap-3 pt-2 border-t border-line">
            <FormField label="Starts At" required>
              <input
                type="datetime-local"
                value={form.startsAt}
                onChange={(e) => setForm((prev) => ({ ...prev, startsAt: e.target.value }))}
                className="w-full px-3 py-1.5 text-2xs rounded-xl border border-line bg-paper text-ink"
              />
            </FormField>

            <FormField label="Ends At" required>
              <input
                type="datetime-local"
                value={form.endsAt}
                onChange={(e) => setForm((prev) => ({ ...prev, endsAt: e.target.value }))}
                className="w-full px-3 py-1.5 text-2xs rounded-xl border border-line bg-paper text-ink"
              />
            </FormField>
          </div>

          <div className="space-y-3 pt-2 border-t border-line">
            <p className="text-xs font-bold text-ink">Who can use it</p>
            <FormField label="Offer name" hint="Shown to customers when it applies automatically">
              <input
                value={form.name}
                maxLength={80}
                onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                placeholder="e.g. Welcome offer: 10% off your first order"
                className="w-full px-3 py-2 text-xs rounded-xl border border-line bg-paper text-ink focus:outline-none focus:border-gold"
              />
            </FormField>
            <FormField label="Description" hint="Optional. Shown under the headline on product pages (if empty: Special offers on your favourite frames!)">
              <input
                value={form.description}
                maxLength={300}
                onChange={(e) => setForm((prev) => ({ ...prev, description: e.target.value }))}
                className="w-full px-3 py-2 text-xs rounded-xl border border-line bg-paper text-ink focus:outline-none focus:border-gold"
              />
            </FormField>
            <label className="flex items-start gap-3 p-3 rounded-xl border border-line bg-field cursor-pointer">
              <input type="checkbox" checked={form.autoApply} onChange={(e) => setForm((prev) => ({ ...prev, autoApply: e.target.checked }))} className="mt-0.5 rounded text-gold focus:ring-gold" />
              <div>
                <span className="text-xs font-bold text-ink block">Apply automatically</span>
                <span className="text-2xs text-ink/60">Customers who qualify get it at checkout without typing the code. If several apply, the one that saves them most is used. Only one offer per order.</span>
              </div>
            </label>
            <label className="flex items-start gap-3 p-3 rounded-xl border border-line bg-field cursor-pointer">
              <input type="checkbox" checked={form.showOnProductPage} onChange={(e) => setForm((prev) => ({ ...prev, showOnProductPage: e.target.checked }))} className="mt-0.5 rounded text-gold focus:ring-gold" data-testid="coupon-show-on-product" />
              <div>
                <span className="text-xs font-bold text-ink block">Show on product pages</span>
                <span className="text-2xs text-ink/60">An offer card with the code and a Copy button on the products it applies to. Hidden from customers who cannot use it (for example returning customers, for a first-order offer). A countdown appears only for a personal time limit or when the offer ends within a week.</span>
              </div>
            </label>
            <label className="flex items-start gap-3 p-3 rounded-xl border border-line bg-field cursor-pointer">
              <input type="checkbox" checked={form.firstOrderOnly} onChange={(e) => setForm((prev) => ({ ...prev, firstOrderOnly: e.target.checked }))} className="mt-0.5 rounded text-gold focus:ring-gold" />
              <div>
                <span className="text-xs font-bold text-ink block">First order only</span>
                <span className="text-2xs text-ink/60">Only for a WhatsApp number with no paid order yet. A new account with the same number does not get it again.</span>
              </div>
            </label>
            <FormField label="Personal time limit (minutes)" hint="Optional. e.g. 10: each customer gets 10 minutes from when they first see it">
              <input
                type="number"
                min={1}
                max={10080}
                value={form.personalWindowMinutes}
                onChange={(e) => setForm((prev) => ({ ...prev, personalWindowMinutes: e.target.value }))}
                placeholder="No personal limit"
                className="w-full px-3 py-2 text-xs rounded-xl border border-line bg-paper text-ink focus:outline-none focus:border-gold"
              />
            </FormField>
            <p className="-mt-2 text-2xs text-ink/55">The timer starts the first time a customer sees the offer (on their WhatsApp number once signed in, or on their browser before that) and is saved on the server, so refreshing never restarts it. The product page countdown shows this limit. It never runs past the offer&rsquo;s end date.</p>
            <FormField label="Maximum advertised discount (%)" hint="Optional. The product page headline (e.g. UP TO 10% OFF) is worked out from the real offer; this can only lower it, never raise it.">
              <input
                type="number"
                min={1}
                max={100}
                value={form.advertisedMaxPercent}
                onChange={(e) => setForm((prev) => ({ ...prev, advertisedMaxPercent: e.target.value }))}
                placeholder="Use the real maximum"
                className="w-full px-3 py-2 text-xs rounded-xl border border-line bg-paper text-ink focus:outline-none focus:border-gold"
                data-testid="coupon-advertised-max"
              />
            </FormField>
            <FrameOfferEditor
              value={form.frameOffer}
              onChange={(next) => setForm((prev) => ({ ...prev, frameOffer: next }))}
              productOptions={productOptions}
              getToken={async () => (user ? user.getIdToken() : null)}
            />
            <fieldset className="space-y-1.5">
              <legend className="text-2xs font-semibold text-ink/70">Customer groups (leave all unticked for everyone)</legend>
              {OFFER_SEGMENTS.map((seg) => (
                <label key={seg} className="flex items-center gap-2 text-xs text-ink">
                  <input
                    type="checkbox"
                    checked={form.segments.includes(seg)}
                    onChange={(e) => setForm((prev) => ({ ...prev, segments: e.target.checked ? [...prev.segments, seg] : prev.segments.filter((x) => x !== seg) }))}
                  />
                  {OFFER_SEGMENT_LABELS[seg]}
                </label>
              ))}
              <p className="text-2xs text-ink/55">Groups, first-order and per-customer limits need the customer to sign in with their WhatsApp number.</p>
            </fieldset>
            <fieldset className="space-y-1.5">
              <legend className="text-2xs font-semibold text-ink/70">
                Products this coupon never discounts {form.excludedProductIds.length > 0 && `(${form.excludedProductIds.length})`}
              </legend>
              <input value={productQuery} onChange={(e) => setProductQuery(e.target.value)} placeholder="Search products" className="w-full px-3 py-1.5 text-2xs rounded-xl border border-line bg-paper text-ink" />
              <div className="max-h-32 overflow-y-auto rounded-xl border border-line bg-paper p-2">
                {productOptions
                  .filter((p) => form.excludedProductIds.includes(p.id) || (productQuery && p.title.toLowerCase().includes(productQuery.toLowerCase())))
                  .slice(0, 100)
                  .map((p) => (
                    <label key={p.id} className="flex items-center gap-2 py-0.5 text-2xs text-ink">
                      <input
                        type="checkbox"
                        checked={form.excludedProductIds.includes(p.id)}
                        onChange={(e) => setForm((prev) => ({ ...prev, excludedProductIds: e.target.checked ? [...prev.excludedProductIds, p.id] : prev.excludedProductIds.filter((x) => x !== p.id) }))}
                      />
                      {p.title}
                    </label>
                  ))}
                {!productQuery && form.excludedProductIds.length === 0 && <p className="text-2xs text-ink/50">Type to find a product.</p>}
              </div>
            </fieldset>
          </div>

          <label className="flex items-start gap-3 p-3 rounded-xl border border-line bg-field cursor-pointer">
            <input
              type="checkbox"
              checked={form.isActive}
              onChange={(e) => setForm((prev) => ({ ...prev, isActive: e.target.checked }))}
              className="mt-0.5 rounded text-gold focus:ring-gold"
            />
            <div>
              <span className="text-xs font-bold text-ink block">Coupon Active</span>
              <span className="text-2xs text-ink/60">
                Can be applied by customers during checkout.
              </span>
            </div>
          </label>

          <div className="flex justify-end gap-2 pt-4 border-t border-line">
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              className="px-4 py-2 rounded-xl border border-line text-xs font-semibold hover:bg-field"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSaveCoupon}
              disabled={isSaving}
              className="px-5 py-2 rounded-xl bg-gold hover:bg-gold-deep text-ink text-xs font-bold transition-colors disabled:opacity-50"
            >
              {isSaving ? 'Saving...' : editingCoupon ? 'Save Changes' : 'Create Coupon'}
            </button>
          </div>
        </div>
      </AdminDrawer>
    </div>
  );
}
