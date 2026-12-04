import { NextResponse } from 'next/server';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import {
  checkCustomerEligibility,
  couponHeadline,
  logger,
  parseOfferPopupSettings,
  parseOfferSegmentSettings,
  qtyTierLabel,
  type Coupon,
} from '@bro-pics/shared';
import { getAdminApp } from '../../../../lib/firebase-admin';
import { checkRateLimit } from '../../../../lib/rate-limit';
import { getUserIdFromAuthHeader } from '../../../../lib/verify-id-token';
import { findCouponByCode } from '../../../../lib/coupon-lookup';
import { loadCustomerOfferFacts } from '../../../../lib/customer-offer-facts';

const NO_STORE = { 'Cache-Control': 'private, no-store' };

export interface OfferPopupResponse {
  popup: {
    code: string;
    headline: string;
    /** Worked out from the coupon ("UP TO 20% OFF"), never typed in. */
    offerHeadline: string;
    message: string;
    /** What the code gives, in plain words, from the coupon's own rules. */
    terms: string[];
    ctaLabel: string;
    ctaHref: string;
    frequencyHours: number;
    delaySeconds: number;
    /** True/false for a signed-in customer; null when signed out (checked at checkout). */
    eligible: boolean | null;
  } | null;
}

/** The coupon can be used by the public right now. */
function usable(c: Coupon, now: Date): boolean {
  if (c.isActive === false || c.assignedUserId) return false;
  if (now < c.startsAt || now > c.endsAt) return false;
  if (c.usageLimit !== undefined && c.usageLimit > 0 && c.usedCount >= c.usageLimit) return false;
  return c.type !== 'free_ship';
}

async function names(db: Firestore, collection: 'categories' | 'products', ids: string[], field: 'name' | 'title'): Promise<string[]> {
  const snaps = await Promise.all(ids.slice(0, 10).map((id) => db.collection(collection).doc(id).get()));
  return snaps.filter((s) => s.exists).map((s) => String(s.data()?.[field] ?? '').trim()).filter(Boolean);
}

/** "One Last Vijay Photo Frame" reads "One Last Vijay"; "Your Photo Frame" stays whole. */
function shortTitle(title: string): string {
  const short = title.replace(/ Photo Frame$/i, '');
  return short.split(/\s+/).length > 1 ? short : title;
}

/** Plain-words rules of the coupon, from its own settings. */
async function termsFor(db: Firestore, c: Coupon): Promise<string[]> {
  const out: string[] = [];
  const amount = c.type === 'percent' ? `${c.value}% off` : `₹${Math.round(c.value / 100).toLocaleString('en-IN')} off`;
  if (c.value > 0) {
    if (c.appliesTo === 'all') out.push(`${amount} your order`);
    else if (c.appliesTo === 'category') {
      const cats = await names(db, 'categories', c.categoryIds ?? [], 'name');
      if (cats.length) out.push(`${amount} ${cats.join(', ')}`);
    } else {
      const prods = await names(db, 'products', c.productIds ?? [], 'title');
      if (prods.length) out.push(`${amount} ${prods.join(', ')}`);
    }
  }
  if (c.qtyTiers) {
    const prods = await names(db, 'products', c.qtyTiers.productIds, 'title');
    if (prods.length) out.push(`${prods.map(shortTitle).join(' & ')}: ${qtyTierLabel(c.qtyTiers)}`);
  }
  if (c.minOrder) out.push(`On orders of ₹${Math.round(c.minOrder / 100).toLocaleString('en-IN')} or more`);
  out.push(c.firstOrderOnly ? 'For your first order. One code per order.' : 'One code per order.');
  return out;
}

/**
 * The welcome offer popup for THIS visitor, on any page they land on. Only shown while its coupon really works:
 * missing, switched off, ended or used up means no popup. Signed in, a customer who cannot use it (a returning customer
 * and a first-order code) gets nothing. Checkout checks everything again on the server.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const rateLimit = checkRateLimit(request, 'read');
  if (!rateLimit.allowed) {
    return NextResponse.json({ error: 'Too many requests, please try again shortly' }, { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfterSeconds) } });
  }
  const none = () => NextResponse.json({ popup: null } satisfies OfferPopupResponse, { headers: NO_STORE });
  try {
    const db = getFirestore(getAdminApp());
    const settings = parseOfferPopupSettings((await db.collection('offerConfig').doc('popup').get()).data() ?? null);
    if (!settings.enabled) return none();
    const coupon = await findCouponByCode(db, settings.couponCode);
    const now = new Date();
    if (!coupon || !usable(coupon, now)) return none();
    const offerHeadline = couponHeadline(coupon);
    if (!offerHeadline) return none();

    let eligible: boolean | null = null;
    const userId = await getUserIdFromAuthHeader(request);
    if (userId) {
      const facts = await loadCustomerOfferFacts(db, userId);
      const groups = (coupon.segments?.length ?? 0) > 0
        ? parseOfferSegmentSettings((await db.collection('offerConfig').doc('segments').get()).data() ?? null)
        : parseOfferSegmentSettings(null);
      const check = checkCustomerEligibility(coupon, facts, groups, now);
      if (!check.ok && check.reason !== 'phone_required') return none();
      eligible = check.ok;
    }

    return NextResponse.json(
      {
        popup: {
          code: coupon.code,
          headline: settings.headline,
          offerHeadline: `${offerHeadline} ON FRAMES`,
          message: settings.message,
          terms: await termsFor(db, coupon),
          ctaLabel: settings.ctaLabel,
          ctaHref: settings.ctaHref,
          frequencyHours: settings.frequencyHours,
          delaySeconds: settings.delaySeconds,
          eligible,
        },
      } satisfies OfferPopupResponse,
      { headers: NO_STORE }
    );
  } catch (error) {
    // The popup is optional: on any failure it is simply not shown.
    logger.warn('Offer popup could not be worked out', { error: String(error) });
    return none();
  }
}
