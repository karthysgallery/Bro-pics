import type { Coupon } from '../schemas/coupon';

type OfferCoupon = Pick<Coupon, 'type' | 'value' | 'qtyTiers' | 'advertisedMaxPercent'>;

/**
 * The headline of the product-page offer for ONE product, worked out from the coupon so it never promises more than
 * checkout gives on that product: a frame-count product shows the largest of its percents ("UP TO 10% OFF" when the
 * one-frame percent is lower), any other product the coupon's own value ("20% OFF"). Bundle prices are left out: they
 * are shown in their own cards. The admin's advertised maximum can only lower the figure, never raise it.
 */
export function productOfferHeadline(coupon: OfferCoupon, productId: string): { headline: string; maxPercent: number | null } | null {
  const tiers = coupon.qtyTiers && coupon.qtyTiers.productIds.includes(productId) ? coupon.qtyTiers : null;
  if (!tiers && coupon.type === 'flat') {
    return coupon.value > 0 ? { headline: `₹${Math.round(coupon.value / 100).toLocaleString('en-IN')} OFF`, maxPercent: null } : null;
  }
  const percents = tiers ? [tiers.singleMinPercent, tiers.singleMaxPercent, tiers.multiPercent] : coupon.type === 'percent' ? [coupon.value] : [];
  const real = Math.max(0, ...percents);
  if (real <= 0) return null;
  const cap = coupon.advertisedMaxPercent;
  const max = cap && cap > 0 && cap < real ? cap : real;
  const varies = max < real || percents.some((p) => p !== real);
  return { headline: `${varies ? 'UP TO ' : ''}${max}% OFF`, maxPercent: max };
}

export interface BundleOfferCard {
  /** Frames needed in the cart. */
  frames: number;
  /** "10% off every frame", "3 for ₹1,000". */
  value: string;
  /** Which frames count, when only some sizes do ("A4 sizes: 8x12 in, 12x8 in"). */
  sizesNote: string | null;
  /** The variants that count (all of the offer's products when null). */
  variantIds: string[] | null;
}

/**
 * The "Buy more, save more" cards for one product, straight from the coupon's frame-count rules: the multi-frame
 * percent, and each bundle that covers one of this product's sizes. None for a product without frame-count pricing.
 */
export function bundleOfferCards(
  coupon: Pick<Coupon, 'qtyTiers'>,
  productId: string,
  productVariants: { id: string; sizeLabel: string }[]
): BundleOfferCard[] {
  const tiers = coupon.qtyTiers;
  if (!tiers || !tiers.productIds.includes(productId)) return [];
  const cards: BundleOfferCard[] = [];
  if (tiers.multiPercent > 0) cards.push({ frames: 2, value: `${tiers.multiPercent}% off every frame`, sizesNote: null, variantIds: null });
  const labelOf = new Map(productVariants.map((v) => [v.id, v.sizeLabel]));
  for (const bundle of tiers.bundles ?? []) {
    const here = bundle.variantIds.filter((id) => labelOf.has(id));
    if (here.length === 0) continue;
    const sizes = [...new Set(here.map((id) => labelOf.get(id)!))];
    cards.push({
      frames: bundle.qty,
      value: `${bundle.qty} for ₹${Math.round(bundle.totalPaise / 100).toLocaleString('en-IN')}`,
      sizesNote: `Sizes: ${sizes.join(', ')}`,
      variantIds: bundle.variantIds,
    });
  }
  return cards.sort((a, b) => a.frames - b.frames);
}

/** How many frames in the cart count towards a card: the frames whose size is one of the card's. */
export function framesTowardCard(variantIds: string[], cartLines: { variantId: string; qty: number }[]): number {
  const sizes = new Set(variantIds);
  return cartLines.reduce((n, l) => (sizes.has(l.variantId) ? n + l.qty : n), 0);
}

/** "00:09:42" style parts of the time left, for a countdown; null once over. */
export function countdownParts(ms: number): { days: number; hours: string; minutes: string; seconds: string } | null {
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const total = Math.floor(ms / 1000);
  const two = (n: number) => String(n).padStart(2, '0');
  return {
    days: Math.floor(total / 86_400),
    hours: two(Math.floor((total % 86_400) / 3600)),
    minutes: two(Math.floor((total % 3600) / 60)),
    seconds: two(total % 60),
  };
}
