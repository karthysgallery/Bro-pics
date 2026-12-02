import { NextRequest, NextResponse } from 'next/server';
import { checkRateLimit } from '../../../lib/rate-limit';
import { deliveryEstimateForPincode } from '@bro-pics/shared';
import { getFirestore } from 'firebase-admin/firestore';
import { getAdminApp } from '../../../lib/firebase-admin';
import { quoteDeliveryForProduct } from '../../../lib/delivery-quote';

// [BE-21] Pure computation, no Firestore lookup — see
// packages/shared/src/shipping/pincode-zones.ts for the zone data and its
// "coarse approximation pending real courier-zone data" caveat.
export async function GET(request: NextRequest): Promise<NextResponse> {
  const rateLimit = checkRateLimit(request, 'read');
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { error: 'Too many requests, please try again shortly' },
      { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfterSeconds) } }
    );
  }

  const pincode = request.nextUrl.searchParams.get('pincode') ?? '';
  // With a product: the real delivery charge for one frame to this PIN (same rules as checkout).
  const productId = request.nextUrl.searchParams.get('productId');
  if (productId) {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(productId)) return NextResponse.json({ serviceable: false, error: 'Unknown product' }, { status: 400 });
    const quote = await quoteDeliveryForProduct(getFirestore(getAdminApp()), productId, pincode);
    const cache = { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600' };
    if (!quote.ok) {
      const status = quote.reason === 'invalid_pincode' ? 400 : quote.reason === 'unknown_product' ? 404 : 200;
      return NextResponse.json({ serviceable: false, reason: quote.reason, error: quote.message }, { status, headers: status === 200 ? cache : undefined });
    }
    return NextResponse.json({
      serviceable: true,
      estimatedDaysMin: quote.daysMin,
      estimatedDaysMax: quote.daysMax,
      charge: quote.charge,
      ...('varies' in quote && { chargeVaries: true }),
    }, { headers: cache });
  }
  const estimate = deliveryEstimateForPincode(pincode);
  if (!estimate) {
    return NextResponse.json({ serviceable: false, error: 'Invalid pincode' }, { status: 400 });
  }

  // Every valid Indian pincode is serviceable (see shipping-policy's "we
  // deliver across India") — the estimate is the only thing that varies
  // by zone, never whether the order can be placed at all.
  return NextResponse.json({ serviceable: true, ...estimate }, { status: 200 });
}
