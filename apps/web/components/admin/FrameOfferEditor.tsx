'use client';

import { useEffect, useState } from 'react';
import type { Coupon } from '@bro-pics/shared';

/** The frame-count rules as the form edits them (bundle totals in rupees). */
export interface FrameOfferForm {
  productIds: string[];
  singleMinPercent: number;
  singleMaxPercent: number;
  multiPercent: number;
  bundles: Array<{ qty: number; totalRupees: number; variantIds: string[] }>;
}

export function frameOfferFromCoupon(tiers: Coupon['qtyTiers']): FrameOfferForm | null {
  if (!tiers) return null;
  return {
    productIds: tiers.productIds,
    singleMinPercent: tiers.singleMinPercent,
    singleMaxPercent: tiers.singleMaxPercent,
    multiPercent: tiers.multiPercent,
    bundles: (tiers.bundles ?? []).map((b) => ({ qty: b.qty, totalRupees: b.totalPaise / 100, variantIds: b.variantIds })),
  };
}

/** The saved shape (bundle totals in paise), exactly as checkout reads it. */
export function frameOfferToCoupon(form: FrameOfferForm): NonNullable<Coupon['qtyTiers']> {
  return {
    productIds: form.productIds,
    singleMinPercent: form.singleMinPercent,
    singleMaxPercent: form.singleMaxPercent,
    multiPercent: form.multiPercent,
    ...(form.bundles.length > 0 && {
      bundles: form.bundles.map((b) => ({ qty: b.qty, totalPaise: Math.round(b.totalRupees * 100), variantIds: b.variantIds })),
    }),
  };
}

const field = 'w-full px-3 py-2 text-xs rounded-xl border border-line bg-paper text-ink focus:outline-none focus:border-gold';

/**
 * "Buy more, save more" in Admin: which products count together, the one-frame percent (fixed per customer within the
 * range), the 2-or-more percent, and bundles (N frames of chosen sizes for a total). The product page cards and the
 * checkout both read exactly these numbers; nothing is typed into the shop's pages by hand.
 */
export function FrameOfferEditor({
  value,
  onChange,
  productOptions,
  getToken,
}: {
  value: FrameOfferForm | null;
  onChange: (next: FrameOfferForm | null) => void;
  productOptions: Array<{ id: string; title: string }>;
  getToken: () => Promise<string | null>;
}) {
  const [sizes, setSizes] = useState<Record<string, Array<{ id: string; label: string }>>>({});
  const ids = value?.productIds ?? [];

  useEffect(() => {
    const missing = ids.filter((id) => !sizes[id]);
    if (missing.length === 0) return;
    let cancelled = false;
    void (async () => {
      const token = await getToken();
      if (!token) return;
      const loaded = await Promise.all(
        missing.map(async (id) => {
          try {
            const res = await fetch(`/api/admin/products/${encodeURIComponent(id)}/variants`, { headers: { Authorization: `Bearer ${token}` } });
            const data = (await res.json().catch(() => ({}))) as { variants?: Array<{ id: string; sizeLabel?: string; frameColour?: string; isActive?: boolean }> };
            return [id, (data.variants ?? []).filter((v) => v.isActive !== false).map((v) => ({ id: v.id, label: [v.sizeLabel, v.frameColour].filter(Boolean).join(' · ') || v.id }))] as const;
          } catch {
            return [id, []] as const;
          }
        })
      );
      if (!cancelled) setSizes((prev) => ({ ...prev, ...Object.fromEntries(loaded) }));
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids.join('|')]);

  if (!value) {
    return (
      <button
        type="button"
        onClick={() => onChange({ productIds: [], singleMinPercent: 0, singleMaxPercent: 0, multiPercent: 10, bundles: [] })}
        className="w-full rounded-xl border border-dashed border-line bg-field px-3 py-2.5 text-left text-xs font-semibold text-ink hover:border-gold"
        data-testid="frame-offer-add"
      >
        + Add frame-count pricing (Buy more, save more)
      </button>
    );
  }

  const set = (patch: Partial<FrameOfferForm>) => onChange({ ...value, ...patch });
  const num = (v: string) => Math.max(0, Math.min(100, Math.round(Number(v) || 0)));
  const titleOf = (id: string) => productOptions.find((p) => p.id === id)?.title ?? id;

  return (
    <fieldset className="space-y-3 rounded-xl border border-line bg-field p-3" data-testid="frame-offer-editor">
      <div className="flex items-start justify-between gap-2">
        <legend className="text-xs font-bold text-ink">Frame-count pricing (Buy more, save more)</legend>
        <button type="button" onClick={() => onChange(null)} className="text-2xs font-semibold text-alert hover:underline">
          Remove
        </button>
      </div>
      <p className="text-2xs text-ink/60">
        For the products below, frames count together: one frame gets the one-frame percent, two or more get the 2+ percent, and each full set of a
        bundle&rsquo;s sizes is charged the bundle total instead (only when that saves more). These products get this pricing even if they normally
        take no codes. The product page shows these exact numbers.
      </p>

      <div>
        <p className="mb-1 text-2xs font-semibold text-ink/70">Products</p>
        <select
          className={field}
          value=""
          onChange={(e) => e.target.value && !ids.includes(e.target.value) && set({ productIds: [...ids, e.target.value] })}
        >
          <option value="">Add a product…</option>
          {productOptions.filter((p) => !ids.includes(p.id)).map((p) => (
            <option key={p.id} value={p.id}>
              {p.title}
            </option>
          ))}
        </select>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {ids.map((id) => (
            <span key={id} className="inline-flex items-center gap-1 rounded-full bg-paper px-2.5 py-1 text-2xs text-ink">
              {titleOf(id)}
              <button
                type="button"
                aria-label={`Remove ${titleOf(id)}`}
                onClick={() =>
                  set({ productIds: ids.filter((x) => x !== id), bundles: value.bundles.map((b) => ({ ...b, variantIds: b.variantIds.filter((v) => !(sizes[id] ?? []).some((s) => s.id === v)) })) })
                }
                className="text-ink/50 hover:text-alert"
              >
                ×
              </button>
            </span>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <label className="text-2xs font-semibold text-ink/70">
          1 frame: from %
          <input type="number" min={0} max={100} className={field} value={value.singleMinPercent} onChange={(e) => set({ singleMinPercent: num(e.target.value) })} />
        </label>
        <label className="text-2xs font-semibold text-ink/70">
          1 frame: to %
          <input type="number" min={0} max={100} className={field} value={value.singleMaxPercent} onChange={(e) => set({ singleMaxPercent: num(e.target.value) })} />
        </label>
        <label className="text-2xs font-semibold text-ink/70">
          2 or more %
          <input type="number" min={0} max={100} className={field} value={value.multiPercent} onChange={(e) => set({ multiPercent: num(e.target.value) })} data-testid="frame-offer-multi" />
        </label>
      </div>
      <p className="-mt-1 text-2xs text-ink/55">Each customer gets one fixed one-frame percent in that range (the same every time).</p>

      <div className="space-y-2">
        <p className="text-2xs font-semibold text-ink/70">Bundles</p>
        {value.bundles.map((b, i) => (
          <div key={i} className="space-y-1.5 rounded-xl border border-line bg-paper p-2.5">
            <div className="flex items-end gap-2">
              <label className="flex-1 text-2xs font-semibold text-ink/70">
                Frames
                <input
                  type="number"
                  min={2}
                  className={field}
                  value={b.qty}
                  onChange={(e) => set({ bundles: value.bundles.map((x, j) => (j === i ? { ...x, qty: Math.max(2, Math.round(Number(e.target.value) || 2)) } : x)) })}
                />
              </label>
              <label className="flex-1 text-2xs font-semibold text-ink/70">
                Total (₹)
                <input
                  type="number"
                  min={1}
                  step="0.01"
                  className={field}
                  value={b.totalRupees}
                  onChange={(e) => set({ bundles: value.bundles.map((x, j) => (j === i ? { ...x, totalRupees: Math.max(0, Number(e.target.value) || 0) } : x)) })}
                />
              </label>
              <button type="button" onClick={() => set({ bundles: value.bundles.filter((_, j) => j !== i) })} className="pb-2 text-2xs font-semibold text-alert hover:underline">
                Remove
              </button>
            </div>
            <p className="text-2xs text-ink/60">Sizes that count for this bundle:</p>
            {ids.map((pid) => (
              <div key={pid}>
                <p className="text-[10px] font-semibold text-ink/50">{titleOf(pid)}</p>
                <div className="flex flex-wrap gap-x-3 gap-y-1">
                  {(sizes[pid] ?? []).map((s) => (
                    <label key={s.id} className="flex items-center gap-1 text-2xs text-ink">
                      <input
                        type="checkbox"
                        checked={b.variantIds.includes(s.id)}
                        onChange={(e) =>
                          set({
                            bundles: value.bundles.map((x, j) =>
                              j === i ? { ...x, variantIds: e.target.checked ? [...x.variantIds, s.id] : x.variantIds.filter((v) => v !== s.id) } : x
                            ),
                          })
                        }
                      />
                      {s.label}
                    </label>
                  ))}
                  {!sizes[pid] && <span className="text-[10px] text-ink/40">Loading sizes…</span>}
                </div>
              </div>
            ))}
            {/* Sizes saved earlier that are no longer listed (switched off or removed) stay counted until unticked. */}
            {b.variantIds.filter((v) => !ids.some((pid) => (sizes[pid] ?? []).some((s) => s.id === v))).length > 0 && Object.keys(sizes).length >= ids.length && (
              <p className="text-[10px] text-ink/50">
                Also saved: {b.variantIds.filter((v) => !ids.some((pid) => (sizes[pid] ?? []).some((s) => s.id === v))).join(', ')}
              </p>
            )}
          </div>
        ))}
        <button
          type="button"
          onClick={() => set({ bundles: [...value.bundles, { qty: 3, totalRupees: 0, variantIds: [] }] })}
          className="text-2xs font-semibold text-accent hover:underline"
        >
          + Add a bundle
        </button>
      </div>
    </fieldset>
  );
}
