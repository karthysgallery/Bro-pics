import { NextResponse } from 'next/server';
import { getFirestore } from 'firebase-admin/firestore';
import { getAdminApp } from '../../../../../lib/firebase-admin';
import { requirePermission } from '../../../../../lib/require-permission';
import { checkRateLimit } from '../../../../../lib/rate-limit';
import { adminApiError } from '../../../../../lib/admin-api-error';

/**
 * The dashboard's period numbers (7, 30 or 90 days), all counted from real records: paid orders, delivery income,
 * discounts and coupon use, carts recovered after a reminder (each counted once, by its own order), and reviews.
 * No sample or estimated figures: a number that cannot be measured is left out.
 */
const DAY = 86_400_000;

export async function GET(request: Request): Promise<NextResponse> {
  const rl = checkRateLimit(request, 'staff');
  if (!rl.allowed) return NextResponse.json({ error: 'Too many requests, please try again shortly' }, { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds) } });
  const permission = await requirePermission(request, 'analytics:read');
  if (!permission.ok) return adminApiError(permission.status, permission.status === 401 ? 'unauthenticated' : 'forbidden', 'Reports access required');

  const daysParam = Number(new URL(request.url).searchParams.get('days'));
  const days = [7, 30, 90].includes(daysParam) ? daysParam : 30;
  const since = new Date(Date.now() - days * DAY);
  const sinceIso = since.toISOString();
  const db = getFirestore(getAdminApp());

  const [orders, recovered, recoveryStarted, reviews, pendingReviews] = await Promise.all([
    db.collection('orders').where('placedAt', '>=', since).select('paymentStatus', 'total', 'shipping', 'discount', 'couponId', 'subtotal').limit(10_000).get(),
    db.collection('cartRecoveries').where('recoveredAt', '>=', sinceIso).select('recoveredValue', 'recoveredAfterReminder', 'orderId').limit(5000).get(),
    db.collection('cartRecoveries').where('createdAt', '>=', sinceIso).select('closedReason', 'remindersSent').limit(10_000).get(),
    db.collection('reviews').where('createdAt', '>=', since).select('rating', 'status', 'reportCount').limit(5000).get(),
    db.collection('reviews').where('status', '==', 'pending').count().get(),
  ]);

  let paid = 0;
  let revenue = 0;
  let shippingIncome = 0;
  let freeDelivery = 0;
  let discountGiven = 0;
  const coupons = new Map<string, { uses: number; discount: number }>();
  let unpaid = 0;
  for (const d of orders.docs) {
    const o = d.data() as { paymentStatus?: string; total?: number; shipping?: number; discount?: number; couponId?: string };
    if (o.paymentStatus !== 'paid') {
      if (o.paymentStatus === 'pending' || o.paymentStatus === 'failed') unpaid++;
      continue;
    }
    paid++;
    revenue += o.total ?? 0;
    shippingIncome += o.shipping ?? 0;
    if ((o.shipping ?? 0) === 0) freeDelivery++;
    discountGiven += o.discount ?? 0;
    if (o.couponId) {
      const c = coupons.get(o.couponId) ?? { uses: 0, discount: 0 };
      c.uses++;
      c.discount += o.discount ?? 0;
      coupons.set(o.couponId, c);
    }
  }

  // A recovery counts once, only when a reminder was sent before the purchase (a quick purchase is just a sale).
  const seenOrders = new Set<string>();
  let recoveredCount = 0;
  let recoveredValue = 0;
  for (const d of recovered.docs) {
    const r = d.data() as { recoveredValue?: number | null; recoveredAfterReminder?: boolean; orderId?: string | null };
    if (!r.recoveredAfterReminder) continue;
    if (r.orderId) {
      if (seenOrders.has(r.orderId)) continue;
      seenOrders.add(r.orderId);
    }
    recoveredCount++;
    recoveredValue += r.recoveredValue ?? 0;
  }
  const abandoned = recoveryStarted.docs.filter((d) => (d.data() as { closedReason?: string | null }).closedReason !== 'purchased').length;
  const reminded = recoveryStarted.docs.filter((d) => ((d.data() as { remindersSent?: number }).remindersSent ?? 0) > 0).length;

  const reviewRows = reviews.docs.map((d) => d.data() as { rating?: number; status?: string; reportCount?: number });
  const approved = reviewRows.filter((r) => r.status === 'approved');

  return NextResponse.json({
    days,
    orders: { paid, unpaid, revenue, averageOrder: paid ? Math.round(revenue / paid) : 0 },
    delivery: { income: shippingIncome, freeDeliveryOrders: freeDelivery },
    offers: {
      discountGiven,
      couponOrders: [...coupons.values()].reduce((n, c) => n + c.uses, 0),
      topCoupons: [...coupons.entries()].sort((a, b) => b[1].uses - a[1].uses).slice(0, 5).map(([code, c]) => ({ code, ...c })),
    },
    recovery: { carts: abandoned, reminded, recovered: recoveredCount, recoveredValue },
    reviews: {
      received: reviewRows.length,
      approved: approved.length,
      averageRating: approved.length ? Math.round((approved.reduce((n, r) => n + (r.rating ?? 0), 0) / approved.length) * 10) / 10 : null,
      reported: reviewRows.filter((r) => (r.reportCount ?? 0) > 0).length,
      waiting: pendingReviews.data().count,
    },
  });
}
