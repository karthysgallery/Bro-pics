import type { Coupon } from '../schemas/coupon';
import { eligibleSubtotalForCoupon } from './coupon-eligibility';
import { qtyTierLabel } from './qty-tier-offer';

/**
 * What a product page may show to encourage a purchase. Every value here comes from real shop data (a coupon the
 * admin set up, the variant's own stock count, real prices, paid orders). Nothing is invented: when the data is
 * missing, the signal is simply not shown.
 */

/** The offer may be shown on this product: a public, active, running coupon the admin marked for product pages. */
export function couponCoversProduct(
  coupon: Coupon,
  product: { id: string; categoryId?: string | null; couponsExcluded?: boolean },
  now: Date
): boolean {
  if (coupon.showOnProductPage !== true) return false;
  if (coupon.isActive === false) return false;
  if (coupon.assignedUserId) return false;
  if (now < coupon.startsAt || now >= coupon.endsAt) return false;
  if (coupon.usageLimit !== undefined && coupon.usageLimit > 0 && coupon.usedCount >= coupon.usageLimit) return false;
  if (coupon.type === 'free_ship') return false;
  // Frame-count pricing reaches its named products even when they opt out of codes.
  if (coupon.qtyTiers?.productIds.includes(product.id)) return true;
  const covered = eligibleSubtotalForCoupon(
    [{ productId: product.id, categoryId: product.categoryId ?? undefined, lineTotalPaise: 1, couponsExcluded: product.couponsExcluded }],
    coupon
  );
  return covered > 0;
}

/** The one offer to show on a product page: the biggest percent first, then the biggest flat amount. */
export function pickProductPageOffer(
  coupons: Coupon[],
  product: { id: string; categoryId?: string | null; couponsExcluded?: boolean },
  now: Date
): Coupon | null {
  const shown = coupons.filter((c) => couponCoversProduct(c, product, now));
  shown.sort((a, b) => (a.type === b.type ? b.value - a.value : a.type === 'percent' ? -1 : 1) || a.code.localeCompare(b.code));
  return shown[0] ?? null;
}

/** Customer-facing size of an offer: "10% OFF" or "₹100 OFF" (or the frame-count wording on a tiered product). */
export function offerValueLabel(coupon: Pick<Coupon, 'type' | 'value'> & { qtyTiers?: Coupon['qtyTiers'] }, productId?: string): string {
  if (productId && coupon.qtyTiers?.productIds.includes(productId)) return qtyTierLabel(coupon.qtyTiers);
  return coupon.type === 'percent' ? `${coupon.value}% OFF` : `₹${Math.round(coupon.value / 100).toLocaleString('en-IN')} OFF`;
}

/** At or below this many pieces a tracked variant shows "Only N left". */
export const LOW_STOCK_THRESHOLD = 10;

/**
 * "Only N left": only for a variant whose stock the shop really counts (made-to-order frames do not), and only while
 * the real count is low. `fill` is the count against the threshold, for the bar.
 */
export function lowStockInfo(
  variant: { trackStock?: boolean; stockQty?: number; stockStatus?: string } | null | undefined,
  threshold: number = LOW_STOCK_THRESHOLD
): { left: number; fill: number } | null {
  if (!variant || variant.trackStock !== true) return null;
  if (variant.stockStatus && variant.stockStatus !== 'in_stock') return null;
  const qty = variant.stockQty;
  if (typeof qty !== 'number' || !Number.isInteger(qty) || qty <= 0 || qty > threshold) return null;
  return { left: qty, fill: qty / threshold };
}

/** The real saving against the original price, as a whole percent (rounded down, never overstated). 0 when none. */
export function realSavingPercent(price: number, compareAtPrice: number | null | undefined): number {
  if (!compareAtPrice || compareAtPrice <= price || price <= 0) return 0;
  return Math.floor(((compareAtPrice - price) / compareAtPrice) * 100);
}

/** Admin badge wording that claims a percentage: replaced by the real, worked-out saving. */
const PERCENT_CLAIM = /\d+\s*%/;

export type RibbonKind = 'bestseller' | 'most_loved' | 'limited' | 'discount' | 'custom';
export interface Ribbon {
  kind: RibbonKind;
  label: string;
}

/**
 * Ribbons for the product picture. Bestseller comes from real sales (or the admin's own "Bestseller" badge); the
 * discount from the selected size's real prices. An admin badge with a typed-in percentage ("Flat 50% OFF") is never
 * repeated, because the real figure can differ; the worked-out one is shown instead. At most two ribbons.
 */
export function productRibbons(input: {
  badges?: string[] | null;
  isBestseller: boolean;
  price: number;
  compareAtPrice?: number | null;
}): Ribbon[] {
  const out: Ribbon[] = [];
  const badges = (input.badges ?? []).map((b) => b.trim()).filter(Boolean);
  const has = (re: RegExp) => badges.some((b) => re.test(b));
  if (input.isBestseller || has(/best[\s-]?sell/i)) out.push({ kind: 'bestseller', label: 'Bestseller' });
  const pct = realSavingPercent(input.price, input.compareAtPrice);
  if (pct >= 5) out.push({ kind: 'discount', label: `${pct}% OFF` });
  if (has(/most\s+loved/i)) out.push({ kind: 'most_loved', label: 'Most loved' });
  if (has(/limited/i) && !badges.some((b) => /limited/i.test(b) && PERCENT_CLAIM.test(b))) out.push({ kind: 'limited', label: 'Limited offer' });
  return out.slice(0, 2);
}

/** The admin's first badge for the pill above the title, unless it is a typed-in percentage claim (see productRibbons). */
export function titleBadge(badges: string[] | null | undefined): string | null {
  const first = (badges ?? []).map((b) => b.trim()).find(Boolean);
  if (!first || PERCENT_CLAIM.test(first)) return null;
  return first;
}

/** Time left, as a clock: "09:58" under an hour, "03:09:58" under a day, "2d 03:09:58" beyond. Null once over. */
export function formatTimeLeft(ms: number): string | null {
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const total = Math.floor(ms / 1000);
  const d = Math.floor(total / 86_400);
  const h = Math.floor((total % 86_400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const two = (n: number) => String(n).padStart(2, '0');
  if (d > 0) return `${d}d ${two(h)}:${two(m)}:${two(s)}`;
  if (h > 0) return `${two(h)}:${two(m)}:${two(s)}`;
  return `${two(m)}:${two(s)}`;
}

/** A campaign end is only counted down on the page when it is this close; further away, the end date is shown. */
export const COUNTDOWN_WITHIN_MS = 7 * 86_400_000;
