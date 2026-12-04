import { NextResponse } from 'next/server';
import { getFirestore } from 'firebase-admin/firestore';
import { z } from 'zod';
import {
  checkCustomerEligibility,
  logger,
  offerValueLabel,
  parseOfferSegmentSettings,
  personalWindowEnd,
  pickProductPageOffer,
  type Coupon,
} from '@bro-pics/shared';
import { getAdminApp } from '../../../../lib/firebase-admin';
import { checkRateLimit } from '../../../../lib/rate-limit';
import { getUserIdFromAuthHeader } from '../../../../lib/verify-id-token';
import { listProductPageCoupons } from '../../../../lib/coupon-lookup';
import { loadCustomerOfferFacts } from '../../../../lib/customer-offer-facts';
import { startPersonalWindow } from '../../../../lib/offer-windows';

const BodySchema = z.object({ productId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/) }).strict();
const NO_STORE = { 'Cache-Control': 'private, no-store' };

export interface ProductOfferResponse {
  offer: {
    code: string;
    label: string;
    name: string | null;
    description: string | null;
    firstOrderOnly: boolean;
    /** The campaign's own end (ISO). */
    endsAt: string;
    /** Minutes each customer gets from first seeing it, when the admin set a personal time limit. */
    personalWindowMinutes: number | null;
    /** This customer's own end (ISO), signed in and eligible only. */
    windowEndsAt: string | null;
    /** True/false for a signed-in customer; null when signed out (checked at checkout). */
    eligible: boolean | null;
  } | null;
}

/**
 * The offer advertised on a product page, for THIS visitor. Per customer, so it is never cached (the product page
 * itself is shared by everyone). Signed in: a customer who cannot use it (say, a returning customer and a first-order
 * offer) gets nothing; an eligible one with a personal time limit has their window started now, the moment the offer
 * is first shown, and saved on the server. Checkout checks everything again.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const rateLimit = checkRateLimit(request, 'read');
  if (!rateLimit.allowed) {
    return NextResponse.json({ error: 'Too many requests, please try again shortly' }, { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfterSeconds) } });
  }
  const parsed = BodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400, headers: NO_STORE });

  const none = () => NextResponse.json({ offer: null } satisfies ProductOfferResponse, { headers: NO_STORE });
  try {
    const db = getFirestore(getAdminApp());
    const productSnap = await db.collection('products').doc(parsed.data.productId).get();
    if (!productSnap.exists) return none();
    const product = productSnap.data() as { categoryId?: string; couponsExcluded?: boolean; isActive?: boolean };
    if (product.isActive !== true) return none();

    const now = new Date();
    const coupon: Coupon | null = pickProductPageOffer(await listProductPageCoupons(db), { id: productSnap.id, categoryId: product.categoryId, couponsExcluded: product.couponsExcluded }, now);
    if (!coupon) return none();

    let eligible: boolean | null = null;
    let windowEndsAt: string | null = null;
    const userId = await getUserIdFromAuthHeader(request);
    if (userId) {
      const facts = await loadCustomerOfferFacts(db, userId);
      const needsGroups = (coupon.segments?.length ?? 0) > 0;
      const settings = needsGroups
        ? parseOfferSegmentSettings((await db.collection('offerConfig').doc('segments').get()).data() ?? null)
        : parseOfferSegmentSettings(null);
      const check = checkCustomerEligibility(coupon, facts, settings, now);
      if (!check.ok && check.reason !== 'phone_required') return none();
      eligible = check.ok;
      if (check.ok && coupon.personalWindowMinutes && facts?.customerKey) {
        const end = personalWindowEnd(coupon, await startPersonalWindow(db, coupon.code, facts.customerKey, now));
        if (!end || end <= now) return none();
        windowEndsAt = end.toISOString();
      }
    }

    return NextResponse.json(
      {
        offer: {
          code: coupon.code,
          label: offerValueLabel(coupon, productSnap.id),
          name: coupon.name ?? null,
          description: coupon.description ?? null,
          firstOrderOnly: coupon.firstOrderOnly === true,
          endsAt: coupon.endsAt.toISOString(),
          personalWindowMinutes: coupon.personalWindowMinutes ?? null,
          windowEndsAt,
          eligible,
        },
      } satisfies ProductOfferResponse,
      { headers: NO_STORE }
    );
  } catch (error) {
    // The card is optional: on any failure it is simply not shown.
    logger.warn('Product page offer could not be worked out', { error: String(error) });
    return none();
  }
}
