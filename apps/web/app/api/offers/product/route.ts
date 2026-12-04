import { NextResponse } from 'next/server';
import { getFirestore } from 'firebase-admin/firestore';
import { z } from 'zod';
import {
  bundleOfferCards,
  checkCustomerEligibility,
  logger,
  offerValueLabel,
  parseOfferSegmentSettings,
  personalWindowEnd,
  pickProductPageOffer,
  productOfferHeadline,
  type BundleOfferCard,
  type Coupon,
} from '@bro-pics/shared';
import { getAdminApp } from '../../../../lib/firebase-admin';
import { checkRateLimit } from '../../../../lib/rate-limit';
import { getUserIdFromAuthHeader } from '../../../../lib/verify-id-token';
import { listProductPageCoupons } from '../../../../lib/coupon-lookup';
import { loadCustomerOfferFacts } from '../../../../lib/customer-offer-facts';
import { parseOfferDeviceId, startDeviceWindow, startPersonalWindow } from '../../../../lib/offer-windows';

const BodySchema = z
  .object({
    productId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
    /** This browser's random offer id (lib/offer-device.ts), for a visitor's own saved countdown. */
    deviceId: z.string().max(64).optional(),
  })
  .strict();
const NO_STORE = { 'Cache-Control': 'private, no-store' };

export interface ProductOfferResponse {
  offer: {
    code: string;
    /** Detailed wording (kept for older callers); the card shows `headline`. */
    label: string;
    /** "UP TO 10% OFF": the most this product can get with the code, never more. */
    headline: string;
    name: string | null;
    description: string | null;
    firstOrderOnly: boolean;
    /** The campaign's own end (ISO). */
    endsAt: string;
    /** Minutes each customer gets from first seeing it, when the admin set a personal time limit. */
    personalWindowMinutes: number | null;
    /** This visitor's or customer's own end (ISO), saved on the server: the countdown. */
    windowEndsAt: string | null;
    /** True/false for a signed-in customer; null when signed out (checked at checkout). */
    eligible: boolean | null;
    /** "Buy more, save more" cards from the coupon's frame-count rules (with the cart sizes that count); empty when the product has none. */
    bundles: Array<BundleOfferCard & { variantIds: string[] }>;
  } | null;
}

/**
 * The offer advertised on a product page, for THIS visitor. Per visitor, so it is never cached (the product page
 * itself is shared by everyone). Signed in: a customer who cannot use it (say, a returning customer and a first-order
 * offer) gets nothing. With a personal time limit the window starts now, the moment the offer is first shown, and is
 * saved on the server: for a signed-in customer against their WhatsApp number (taking over any earlier window this
 * browser started), for a visitor against this browser's id. Checkout enforces the same window, so the countdown is
 * real. Once it is over the offer is not shown again.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const rateLimit = checkRateLimit(request, 'read');
  if (!rateLimit.allowed) {
    return NextResponse.json({ error: 'Too many requests, please try again shortly' }, { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfterSeconds) } });
  }
  const parsed = BodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400, headers: NO_STORE });
  const deviceId = parseOfferDeviceId(parsed.data.deviceId);

  const none = () => NextResponse.json({ offer: null } satisfies ProductOfferResponse, { headers: NO_STORE });
  try {
    const db = getFirestore(getAdminApp());
    const productRef = db.collection('products').doc(parsed.data.productId);
    const productSnap = await productRef.get();
    if (!productSnap.exists) return none();
    const product = productSnap.data() as { categoryId?: string; couponsExcluded?: boolean; isActive?: boolean };
    if (product.isActive !== true) return none();

    const now = new Date();
    const coupon: Coupon | null = pickProductPageOffer(await listProductPageCoupons(db), { id: productSnap.id, categoryId: product.categoryId, couponsExcluded: product.couponsExcluded }, now);
    if (!coupon) return none();
    const headline = productOfferHeadline(coupon, productSnap.id);
    if (!headline) return none();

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
        const end = personalWindowEnd(coupon, await startPersonalWindow(db, coupon.code, facts.customerKey, now, deviceId));
        if (!end || end <= now) return none();
        windowEndsAt = end.toISOString();
      }
    }
    // A visitor (or a signed-in customer not yet verified) gets this browser's own saved window.
    if (!windowEndsAt && coupon.personalWindowMinutes && deviceId) {
      const end = personalWindowEnd(coupon, await startDeviceWindow(db, coupon.code, deviceId, now));
      if (!end || end <= now) return none();
      windowEndsAt = end.toISOString();
    }

    let bundles: Array<BundleOfferCard & { variantIds: string[] }> = [];
    const tiers = coupon.qtyTiers;
    if (tiers?.productIds.includes(productSnap.id)) {
      // Every size of every offer product counts towards "2 or more" (they count together, as at checkout).
      const perProduct = await Promise.all(
        tiers.productIds.map(async (id) => {
          const snap = await db.collection('products').doc(id).collection('variants').where('isActive', '==', true).get();
          return { id, variants: snap.docs.map((d) => ({ id: d.id, sizeLabel: String((d.data() as { sizeLabel?: unknown }).sizeLabel ?? '') })) };
        })
      );
      const allSizes = perProduct.flatMap((p) => p.variants.map((v) => v.id));
      const own = perProduct.find((p) => p.id === productSnap.id)?.variants ?? [];
      bundles = bundleOfferCards(coupon, productSnap.id, own).map((card) => ({ ...card, variantIds: card.variantIds ?? allSizes }));
    }

    return NextResponse.json(
      {
        offer: {
          code: coupon.code,
          label: offerValueLabel(coupon, productSnap.id),
          headline: headline.headline,
          name: coupon.name ?? null,
          description: coupon.description ?? null,
          firstOrderOnly: coupon.firstOrderOnly === true,
          endsAt: coupon.endsAt.toISOString(),
          personalWindowMinutes: coupon.personalWindowMinutes ?? null,
          windowEndsAt,
          eligible,
          bundles,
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
