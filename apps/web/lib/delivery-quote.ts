import 'server-only';
import type { Firestore } from 'firebase-admin/firestore';
import { deliveryEstimateForPincode, plausibleStatesForPincode, resolveShipping, resolveShippingRules, type IndianState } from '@bro-pics/shared';
import { getShippingSettings } from './firestore-settings';
import { categoryParents, loadShippingRules } from './shipping-rules-loader';

export type DeliveryQuote =
  | { ok: true; charge: number; free: boolean; daysMin?: number; daysMax?: number; state: string }
  | { ok: true; charge: null; varies: true; daysMin?: number; daysMax?: number }
  | { ok: false; reason: 'invalid_pincode' | 'not_serviceable' | 'not_configured' | 'unknown_product'; message: string };

// The product page asks often; the rules and charges are read at most once a minute per server instance here
// (checkout itself always reads them fresh).
let cache: { at: number; value: Promise<[Awaited<ReturnType<typeof getShippingSettings>>, Awaited<ReturnType<typeof loadShippingRules>>]> } | null = null;
function rulesAndSettings(db: Firestore) {
  if (!cache || Date.now() - cache.at > 60_000) {
    const value = Promise.all([getShippingSettings(), loadShippingRules(db)]);
    cache = { at: Date.now(), value };
    value.catch(() => (cache = null));
  }
  return cache.value;
}

/**
 * The delivery charge for ONE frame of a product to a PIN code, worked out with the same rules checkout uses
 * (delivery rules, the product's free-shipping setting, state-wise charges). Shown on the product page as a guide;
 * checkout prices the real cart. When a PIN range is shared by two states and the charges differ, says so instead of
 * guessing.
 */
export async function quoteDeliveryForProduct(db: Firestore, productId: string, pincode: string): Promise<DeliveryQuote> {
  const pin = pincode.trim();
  const states = plausibleStatesForPincode(pin);
  if (!states) return { ok: false, reason: 'invalid_pincode', message: 'Enter a valid 6-digit PIN code.' };
  const estimate = deliveryEstimateForPincode(pin);
  const days = estimate ? { daysMin: estimate.estimatedDaysMin, daysMax: estimate.estimatedDaysMax } : {};

  const productSnap = await db.collection('products').doc(productId).get();
  const product = (productSnap.exists ? productSnap.data() : {}) as { freeShipping?: boolean; categoryId?: string; isActive?: boolean; status?: string };
  // Only products on sale (same rule as the shop's other pages): the same answer for missing, hidden, draft or archived.
  if (!productSnap.exists || product.isActive === false || product.status === 'draft' || product.status === 'archived') return { ok: false, reason: 'unknown_product', message: 'This product is not available.' };
  const [dirSnap, [settings, ruleSet]] = await Promise.all([db.collection('shippingServiceability').doc(pin).get().catch(() => null), rulesAndSettings(db)]);
  const directoryState = dirSnap?.exists ? ((dirSnap.data() as { state?: string }).state ?? null) : null;
  const candidates: string[] = directoryState ? [directoryState] : states;
  const parents = product.categoryId ? await categoryParents(db, [product.categoryId]) : new Map<string, string[]>();
  const categoryIds = product.categoryId ? [product.categoryId, ...(parents.get(product.categoryId) ?? [])] : [];
  const variants = await db.collection('products').doc(productId).collection('variants').where('isActive', '==', true).get();
  const subtotal = Math.min(...variants.docs.map((d) => Number((d.data() as { price?: number }).price) || Infinity), Infinity);

  const results = candidates.map((state) => {
    const base = resolveShipping({ address: { state, pincode: pin }, settings, directoryState });
    if (!base.ok && base.reason !== 'shipping_not_configured') return { kind: 'unknown' as const };
    const fallback = base.ok ? base.amount : null;
    if (ruleSet) {
      const r = resolveShippingRules({
        units: [{ key: 'one', productId, categoryIds, comboId: null, freeShipping: product.freeShipping === true }],
        pincode: pin,
        state: state as IndianState,
        subtotal: Number.isFinite(subtotal) ? subtotal : 0,
        rules: ruleSet.rules,
        config: ruleSet.config,
        fallback,
      });
      if (r.kind === 'blocked') return { kind: 'blocked' as const };
      if (r.kind === 'priced') return { kind: 'priced' as const, charge: r.amount, state };
    }
    if (product.freeShipping === true && base.ok) return { kind: 'priced' as const, charge: 0, state };
    if (fallback === null) return { kind: 'not_configured' as const };
    return { kind: 'priced' as const, charge: fallback, state };
  });

  if (results.every((r) => r.kind === 'blocked')) return { ok: false, reason: 'not_serviceable', message: 'Sorry, we cannot deliver this frame to this PIN code yet. Message us on WhatsApp and we will help.' };
  const priced = results.filter((r): r is { kind: 'priced'; charge: number; state: string } => r.kind === 'priced');
  if (priced.length === 0) return { ok: false, reason: 'not_configured', message: 'We will confirm the delivery charge for this PIN code on WhatsApp before you order.' };
  if (priced.length === results.length && priced.every((r) => r.charge === priced[0].charge)) {
    return { ok: true, charge: priced[0].charge, free: priced[0].charge === 0, state: priced[0].state, ...days };
  }
  return { ok: true, charge: null, varies: true, ...days };
}
