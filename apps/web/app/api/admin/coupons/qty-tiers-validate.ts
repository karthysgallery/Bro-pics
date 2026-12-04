import type { z } from 'zod';
import type { QtyTiersBodySchema } from './coupon-request-schema';

/**
 * Frame-count rules must point at real products, and every bundle size must be a variant of one of those products
 * (otherwise the shop could advertise a bundle checkout never gives, or the reverse). Returns a message, or null.
 */
export async function validateQtyTiers(db: FirebaseFirestore.Firestore, tiers: z.infer<typeof QtyTiersBodySchema>): Promise<string | null> {
  const productSnaps = await db.getAll(...tiers.productIds.map((id) => db.collection('products').doc(id)));
  const missing = productSnaps.filter((s) => !s.exists).map((s) => s.id);
  if (missing.length > 0) return `Unknown product(s) in frame-count pricing: ${missing.join(', ')}`;
  const wanted = [...new Set((tiers.bundles ?? []).flatMap((b) => b.variantIds))];
  if (wanted.length === 0) return null;
  const owned = new Set<string>();
  for (const pid of tiers.productIds) {
    const snaps = await db.getAll(...wanted.map((v) => db.collection('products').doc(pid).collection('variants').doc(v)));
    for (const s of snaps) if (s.exists) owned.add(s.id);
  }
  const stray = wanted.filter((v) => !owned.has(v));
  return stray.length > 0 ? `Bundle size(s) not found on the chosen products: ${stray.join(', ')}` : null;
}
