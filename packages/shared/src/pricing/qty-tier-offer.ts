import type { Coupon } from '../schemas/coupon';

export type QtyTiers = NonNullable<Coupon['qtyTiers']>;

export interface QtyTierLine {
  productId: string;
  variantId: string;
  /** Price of one frame, as charged. */
  unitPrice: number;
  qty: number;
}

/** A small stable hash (FNV-1a), so the same customer always gets the same percent for the same code. */
function stableHash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/**
 * The one-frame percent for this customer: picked from the range by their verified WhatsApp number and the code, so
 * the quote, the coupon check and the charged order always agree, and re-entering the code never changes it.
 * Without a number (never the case for a first-order offer, which needs one) the lowest percent is used.
 */
export function singleFramePercent(tiers: QtyTiers, code: string, customerKey: string | null | undefined): number {
  const lo = Math.min(tiers.singleMinPercent, tiers.singleMaxPercent);
  const hi = Math.max(tiers.singleMinPercent, tiers.singleMaxPercent);
  if (!customerKey) return lo;
  return lo + (stableHash(`${code.toUpperCase()}|${customerKey}`) % (hi - lo + 1));
}

/**
 * The discount (paise) frame-count pricing gives the tiered lines of a cart. Frames of every tiered product count
 * together. One frame: the customer's own percent. Two or more: each full group of a bundle's sizes is charged the
 * bundle total, every other tiered frame gets multiPercent.
 */
export function qtyTierDiscount(
  allLines: QtyTierLine[],
  tiers: QtyTiers,
  code: string,
  customerKey: string | null | undefined
): { discountPaise: number; frames: number } {
  const ids = new Set(tiers.productIds);
  const lines = allLines.filter((l) => ids.has(l.productId) && l.qty > 0 && l.unitPrice > 0);
  const frames = lines.reduce((n, l) => n + l.qty, 0);
  if (frames === 0) return { discountPaise: 0, frames: 0 };
  if (frames === 1) {
    const pct = singleFramePercent(tiers, code, customerKey);
    return { discountPaise: Math.round((lines[0]!.unitPrice * pct) / 100), frames };
  }
  // One entry per frame, so bundles can take frames from several lines.
  const units = lines.flatMap((l) => Array.from({ length: l.qty }, () => ({ variantId: l.variantId, price: l.unitPrice, used: false })));
  let discount = 0;
  for (const bundle of tiers.bundles ?? []) {
    const sizes = new Set(bundle.variantIds);
    const pool = units.filter((u) => !u.used && sizes.has(u.variantId)).sort((a, b) => b.price - a.price);
    for (let i = 0; i + bundle.qty <= pool.length; i += bundle.qty) {
      const group = pool.slice(i, i + bundle.qty);
      const full = group.reduce((s, u) => s + u.price, 0);
      const groupPct = Math.round((full * tiers.multiPercent) / 100);
      // A bundle is only used when it beats the plain multi-frame percent.
      if (full - bundle.totalPaise <= groupPct) break;
      group.forEach((u) => (u.used = true));
      discount += full - bundle.totalPaise;
    }
  }
  const rest = units.filter((u) => !u.used).reduce((s, u) => s + u.price, 0);
  discount += Math.round((rest * tiers.multiPercent) / 100);
  return { discountPaise: discount, frames };
}

/** Wording for the product-page card on a tiered product: "5–8% off 1 frame, 10% off 2 or more". */
export function qtyTierLabel(tiers: QtyTiers): string {
  const lo = Math.min(tiers.singleMinPercent, tiers.singleMaxPercent);
  const hi = Math.max(tiers.singleMinPercent, tiers.singleMaxPercent);
  const one = lo === hi ? `${lo}%` : `${lo}–${hi}%`;
  return `${one} off 1 frame, ${tiers.multiPercent}% off 2 or more`;
}
