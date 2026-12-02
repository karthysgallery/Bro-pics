import 'server-only';
import type { Firestore } from 'firebase-admin/firestore';
import type { CustomerOfferFacts } from '@bro-pics/shared';

const CHUNK = 30; // Firestore 'in' limit

/**
 * What the shop knows about a customer for offers, read on the server. Orders are counted across EVERY account that
 * signed in with the same verified WhatsApp number (the number comes from the sign-in token, stored on users/{uid}),
 * so making a new account does not make someone a "new customer" again. Returns null when the account has no number.
 */
export async function loadCustomerOfferFacts(db: Firestore, userId: string): Promise<CustomerOfferFacts | null> {
  const userSnap = await db.collection('users').doc(userId).get();
  const phone = userSnap.exists ? (userSnap.data() as { phone?: unknown }).phone : null;
  if (typeof phone !== 'string' || !/^\+?\d{10,15}$/.test(phone.replace(/\s/g, ''))) return null;

  const sameNumber = await db.collection('users').where('phone', '==', phone).limit(50).get();
  const uids = [...new Set([userId, ...sameNumber.docs.map((d) => d.id)])];

  let paidOrderCount = 0;
  let totalSpentPaise = 0;
  let lastPaidAt: Date | null = null;
  const couponUses = new Map<string, number>();
  let hasAbandonedCart = false;
  for (let i = 0; i < uids.length; i += CHUNK) {
    const chunk = uids.slice(i, i + CHUNK);
    const [orders, recoveries] = await Promise.all([
      db.collection('orders').where('userId', 'in', chunk).select('paymentStatus', 'total', 'couponId', 'createdAt').get(),
      db.collection('cartRecoveries').where('userId', 'in', chunk).select('active', 'segment', 'remindersSent', 'lastActivityAt').get().catch(() => ({ docs: [] })),
    ]);
    for (const doc of orders.docs) {
      const o = doc.data() as { paymentStatus?: string; total?: number; couponId?: string; createdAt?: { toDate?: () => Date } | string };
      // Refunded orders were paid: they still count as "has ordered before".
      if (o.paymentStatus !== 'paid' && o.paymentStatus !== 'refunded') continue;
      paidOrderCount++;
      if (o.paymentStatus === 'paid' && typeof o.total === 'number') totalSpentPaise += o.total;
      const at = typeof o.createdAt === 'string' ? new Date(o.createdAt) : o.createdAt?.toDate?.();
      if (at && !Number.isNaN(at.getTime()) && (!lastPaidAt || at > lastPaidAt)) lastPaidAt = at;
      // A refunded order gave the customer nothing, so it does not use up a coupon.
      if (o.couponId && o.paymentStatus === 'paid') couponUses.set(o.couponId, (couponUses.get(o.couponId) ?? 0) + 1);
    }
    for (const doc of recoveries.docs) {
      const r = doc.data() as { active?: boolean; segment?: string; remindersSent?: number; lastActivityAt?: string };
      const idleFor = r.lastActivityAt ? Date.now() - new Date(r.lastActivityAt).getTime() : 0;
      // Only a cart really left behind (a reminder went out, or an hour without activity), not one being filled now.
      const left = (r.remindersSent ?? 0) > 0 || idleFor >= 60 * 60_000;
      if (r.active === true && left && (r.segment === 'abandoned_cart' || r.segment === 'abandoned_checkout' || r.segment === 'failed_payment')) hasAbandonedCart = true;
    }
  }
  return { hasVerifiedPhone: true, customerKey: `p${phone.replace(/\D/g, '')}`, paidOrderCount, totalSpentPaise, lastPaidAt, hasAbandonedCart, usesOf: (code) => couponUses.get(code) ?? 0 };
}
