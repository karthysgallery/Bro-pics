import { z } from 'zod';
import type { Coupon } from './coupon';

/**
 * The welcome offer popup shown once to a visitor on whichever page they land (ad link, product link, search result,
 * home page). Set in Admin > Marketing > Offers; saved at offerConfig/popup. The discount it advertises is never typed
 * in: it is worked out from the coupon itself (see couponMaxPercent), so the popup cannot promise more than checkout gives.
 */
export const OfferPopupSettingsSchema = z.object({
  enabled: z.boolean().default(false),
  /** An existing coupon code (coupons/{code}). The popup is not shown while that coupon cannot be used. */
  couponCode: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{3,30}$/, 'Use 3 to 30 letters or numbers').default('JUSTFORYOU'),
  headline: z.string().trim().min(1).max(40).default('Just for You!'),
  message: z.string().trim().max(160).default('Discover special savings on your favourite photo frames and personalized gifts.'),
  /** Where "Explore frames" goes (a page of this shop). */
  ctaLabel: z.string().trim().min(1).max(30).default('Explore frames'),
  // One leading slash only: "//host" is another website to a browser.
  ctaHref: z.string().trim().regex(/^\/(?!\/)[A-Za-z0-9/_?=&.-]*$/, 'Use a page of this shop, starting with /').max(200).default('/photo-frames'),
  /** Shown again to the same visitor only after this many hours (closing it or copying the code counts as seen). */
  frequencyHours: z.number().int().min(1).max(720).default(24),
  /** Seconds after the page opens. */
  delaySeconds: z.number().int().min(0).max(30).default(2),
});
export type OfferPopupSettings = z.infer<typeof OfferPopupSettingsSchema>;

export function parseOfferPopupSettings(raw: unknown): OfferPopupSettings {
  const parsed = OfferPopupSettingsSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : OfferPopupSettingsSchema.parse({});
}

/** The biggest percent this coupon really gives on some frame (0 for a flat or free-shipping coupon). */
export function couponMaxPercent(coupon: Pick<Coupon, 'type' | 'value' | 'qtyTiers'>): number {
  const own = coupon.type === 'percent' ? coupon.value : 0;
  const t = coupon.qtyTiers;
  const tiers = t ? Math.max(t.multiPercent, t.singleMinPercent, t.singleMaxPercent) : 0;
  return Math.max(own, tiers);
}

/** The headline amount: "UP TO 20% OFF", "10% OFF", or "₹100 OFF". Null when the coupon gives no discount. */
export function couponHeadline(coupon: Pick<Coupon, 'type' | 'value' | 'qtyTiers'>): string | null {
  if (coupon.type === 'flat') return coupon.value > 0 ? `₹${Math.round(coupon.value / 100).toLocaleString('en-IN')} OFF` : null;
  const max = couponMaxPercent(coupon);
  if (max <= 0) return null;
  const t = coupon.qtyTiers;
  const varies = Boolean(t && (t.multiPercent !== max || t.singleMinPercent !== max || t.singleMaxPercent !== max || (coupon.type === 'percent' && coupon.value !== max)));
  return `${varies ? 'UP TO ' : ''}${max}% OFF`;
}
