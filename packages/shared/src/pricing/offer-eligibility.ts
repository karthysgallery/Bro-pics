import type { Coupon } from '../schemas/coupon';

/**
 * Who an offer is for. Worked out on the server from the customer's own paid orders, counted across EVERY account
 * that signed in with the same verified WhatsApp number, so a new account, cleared cookies or another phone never
 * earns a first-order discount again.
 */
export const OFFER_SEGMENTS = ['new_customer', 'returning', 'high_value', 'inactive', 'abandoned_cart'] as const;
export type OfferSegment = (typeof OFFER_SEGMENTS)[number];

export const OFFER_SEGMENT_LABELS: Record<OfferSegment, string> = {
  new_customer: 'New customers (no paid order yet)',
  returning: 'Returning customers (at least one paid order)',
  high_value: 'High-value customers (spent above your amount)',
  inactive: 'Inactive customers (no order for a while)',
  abandoned_cart: 'Customers who left items in their cart',
};

export interface OfferSegmentSettings {
  /** Paise spent on paid orders, in total, to count as high value. */
  highValueMinPaise: number;
  /** Days since the last paid order to count as inactive. */
  inactiveDays: number;
}

export const DEFAULT_OFFER_SEGMENT_SETTINGS: OfferSegmentSettings = { highValueMinPaise: 3_000_00, inactiveDays: 90 };

export function parseOfferSegmentSettings(raw: unknown): OfferSegmentSettings {
  const d = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const int = (v: unknown, min: number, max: number) => (typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : null);
  return {
    highValueMinPaise: int(d.highValueMinPaise, 0, 100_000_000) ?? DEFAULT_OFFER_SEGMENT_SETTINGS.highValueMinPaise,
    inactiveDays: int(d.inactiveDays, 7, 3650) ?? DEFAULT_OFFER_SEGMENT_SETTINGS.inactiveDays,
  };
}

/** What the server knows about the customer. Never sent by the browser. */
export interface CustomerOfferFacts {
  /** False for a customer without a verified WhatsApp number: first-order and segment offers need one. */
  hasVerifiedPhone: boolean;
  paidOrderCount: number;
  totalSpentPaise: number;
  lastPaidAt: Date | null;
  /** The customer has a cart the shop's recovery records count as abandoned. */
  hasAbandonedCart: boolean;
  /** Paid orders that used this coupon, across every account with the same number. */
  usesOf: (code: string) => number;
  /** A stable key for the customer (their verified number), used for personal offer windows. */
  customerKey?: string;
}

export function segmentsFor(facts: CustomerOfferFacts, settings: OfferSegmentSettings, now: Date): OfferSegment[] {
  const out: OfferSegment[] = [];
  if (facts.paidOrderCount === 0) out.push('new_customer');
  else out.push('returning');
  if (facts.totalSpentPaise >= settings.highValueMinPaise && facts.paidOrderCount > 0) out.push('high_value');
  if (facts.lastPaidAt && now.getTime() - facts.lastPaidAt.getTime() >= settings.inactiveDays * 86_400_000) out.push('inactive');
  if (facts.hasAbandonedCart) out.push('abandoned_cart');
  return out;
}

export type OfferIneligibleReason = 'phone_required' | 'first_order_only' | 'not_for_you' | 'per_user_limit_reached';

/** True when checking this coupon needs the customer's order history. */
export const couponNeedsCustomerFacts = (coupon: Pick<Coupon, 'firstOrderOnly' | 'segments' | 'perUserLimit' | 'personalWindowMinutes'>): boolean =>
  coupon.firstOrderOnly === true || (coupon.segments?.length ?? 0) > 0 || (coupon.perUserLimit ?? 0) > 0 || (coupon.personalWindowMinutes ?? 0) > 0;

/**
 * A customer's personal window for a time-limited offer: starts when first shown, ends after the coupon's minutes or
 * at the offer's own end, whichever is first. Pure; the server stores `startedAt` once.
 */
export function personalWindowEnd(coupon: Pick<Coupon, 'personalWindowMinutes' | 'endsAt'>, startedAt: Date): Date | null {
  if (!coupon.personalWindowMinutes) return null;
  const end = new Date(startedAt.getTime() + coupon.personalWindowMinutes * 60_000);
  return end < coupon.endsAt ? end : coupon.endsAt;
}

/** The customer-side checks (dates, minimum order and limits are checked by calculateCouponDiscount). */
export function checkCustomerEligibility(
  coupon: Pick<Coupon, 'code' | 'firstOrderOnly' | 'segments' | 'perUserLimit' | 'personalWindowMinutes'>,
  facts: CustomerOfferFacts | null,
  settings: OfferSegmentSettings,
  now: Date
): { ok: true } | { ok: false; reason: OfferIneligibleReason } {
  if (!couponNeedsCustomerFacts(coupon)) return { ok: true };
  if (!facts || !facts.hasVerifiedPhone) return { ok: false, reason: 'phone_required' };
  if (coupon.perUserLimit && facts.usesOf(coupon.code) >= coupon.perUserLimit) return { ok: false, reason: 'per_user_limit_reached' };
  if (coupon.firstOrderOnly && facts.paidOrderCount > 0) return { ok: false, reason: 'first_order_only' };
  const wanted = coupon.segments ?? [];
  if (wanted.length > 0) {
    const mine = segmentsFor(facts, settings, now);
    if (!wanted.some((s) => mine.includes(s))) return { ok: false, reason: 'not_for_you' };
  }
  return { ok: true };
}

/** Customer-facing wording for every reason a coupon is refused. */
export const COUPON_REASON_TEXT: Record<string, string> = {
  unknown_coupon: 'This coupon code does not exist.',
  below_min_order: 'Your cart is below this offer’s minimum order.',
  expired: 'This offer has ended.',
  not_started: 'This offer has not started yet.',
  usage_limit_reached: 'This offer has been fully used.',
  per_user_limit_reached: 'You have already used this offer.',
  inactive: 'This offer is not active.',
  not_assigned_to_you: 'This coupon is for another customer.',
  phone_required: 'Sign in with your WhatsApp number to use this offer.',
  offer_time_over: 'Your time for this offer has ended.',
  first_order_only: 'This offer is for your first order only.',
  not_for_you: 'This offer is not available on your account.',
  nothing_eligible: 'None of the items in your cart are part of this offer.',
  items_unavailable: 'Some items in your cart need attention first.',
};
