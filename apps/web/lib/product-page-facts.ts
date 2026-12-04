import 'server-only';
import type { Firestore } from 'firebase-admin/firestore';
import { logger } from '@bro-pics/shared';
import { loadShippingRules } from './shipping-rules-loader';

/** Facts every visitor of a product page shares (so they may sit in the cached page). All from real shop data. */
export interface ProductPageFacts {
  /** Among the shop's top sellers by paid quantity (and sold at least BESTSELLER_MIN_SALES). */
  isBestseller: boolean;
  /** Paid orders that include this product, placed in the last 24 hours. */
  ordersLast24h: number;
  /** A delivery rule made for this product alone, the same charge everywhere: replaces the shop-wide promise. */
  deliveryCharge: number | null;
}

export const EMPTY_PRODUCT_PAGE_FACTS: ProductPageFacts = { isBestseller: false, ordersLast24h: 0, deliveryCharge: null };

const BESTSELLER_TOP = 3;
const BESTSELLER_MIN_SALES = 5;
const CACHE_MS = 60_000;

let cache: { at: number; bestsellers: Set<string>; orders: Map<string, number> } | null = null;

async function loadShared(db: Firestore): Promise<{ bestsellers: Set<string>; orders: Map<string, number> }> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache;
  // Top sellers: salesCount is raised in the payment transaction, one per frame paid for. Single-field order, no
  // composite index needed; products not on sale are skipped in code.
  const bestsellers = new Set<string>();
  try {
    const top = await db.collection('products').orderBy('salesCount', 'desc').limit(BESTSELLER_TOP * 4).get();
    for (const doc of top.docs) {
      const d = doc.data() as { salesCount?: number; isActive?: boolean };
      if (d.isActive !== true || (d.salesCount ?? 0) < BESTSELLER_MIN_SALES) continue;
      if (bestsellers.size < BESTSELLER_TOP) bestsellers.add(doc.id);
    }
  } catch (error) {
    logger.warn('Bestsellers could not be read', { error: String(error) });
  }
  // Orders of the last day: one range query on placedAt (no composite index), counted per product in code.
  const orders = new Map<string, number>();
  try {
    const since = new Date(Date.now() - 86_400_000);
    const snap = await db.collection('orders').where('placedAt', '>=', since).select('paymentStatus', 'productIds').limit(2000).get();
    for (const doc of snap.docs) {
      const o = doc.data() as { paymentStatus?: string; productIds?: unknown };
      if (o.paymentStatus !== 'paid' || !Array.isArray(o.productIds)) continue;
      for (const id of new Set(o.productIds.filter((x): x is string => typeof x === 'string'))) orders.set(id, (orders.get(id) ?? 0) + 1);
    }
  } catch (error) {
    logger.warn('Recent orders could not be counted', { error: String(error) });
  }
  cache = { at: Date.now(), bestsellers, orders };
  return cache;
}

/** A rule that names only this product and charges the same everywhere (no PIN, state or order-value limits). */
async function productDeliveryCharge(db: Firestore, productId: string): Promise<number | null> {
  try {
    const loaded = await loadShippingRules(db);
    if (!loaded) return null;
    const own = loaded.rules.filter(
      (r) =>
        r.enabled &&
        !r.blocked &&
        r.productIds.length === 1 &&
        r.productIds[0] === productId &&
        r.categoryIds.length === 0 &&
        r.comboIds.length === 0 &&
        r.pincodes.length === 0 &&
        r.pincodeRanges.length === 0 &&
        r.states.length === 0 &&
        r.minOrderValue === null &&
        r.maxOrderValue === null
    );
    if (own.length !== 1) return null;
    return own[0]!.charge;
  } catch {
    return null;
  }
}

export async function getProductPageFacts(db: Firestore, productId: string): Promise<ProductPageFacts> {
  const [shared, deliveryCharge] = await Promise.all([loadShared(db), productDeliveryCharge(db, productId)]);
  return { isBestseller: shared.bestsellers.has(productId), ordersLast24h: shared.orders.get(productId) ?? 0, deliveryCharge };
}
