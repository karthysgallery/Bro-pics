import 'server-only';
import type { Firestore } from 'firebase-admin/firestore';
import { calculateCouponDiscount, glitterOffer, resolveShipping, splitGstFromInclusiveTotal, type DeliveryMethod, type ShippingBasis, type ShippingFailure, type ShippingAddress } from '@bro-pics/shared';
import { getShippingSettings, getGstSettings } from './firestore-settings';
import { findVariantById } from './variant-lookup';
import { isComboLine, priceComboLines, type PricedCombo } from './combo-pricing';
import { firestoreComboDeps } from './firestore-combos';
import { findCouponByCode } from './coupon-lookup';
import { computeEligibleSubtotal } from './coupon-eligibility';
import {
  priceCartLines,
  calculateSubtotal,
  type CartLineInput,
  type PricedCartLine,
  type UnavailableLine,
} from './checkout-calc';

export type CouponOutcome =
  | { requested: false }
  | { requested: true; applied: true; code: string; freeShipping: boolean }
  | { requested: true; applied: false; reason: string };

export interface TaxLine {
  gstin?: string;
  rate: number;
  /** Paise. */
  amount: number;
}

export interface OrderPricing {
  /** One line per frame for a Combo Offer (its price split across them), one line per cart line otherwise. */
  priced: PricedCartLine[];
  /** The Combo Offers in the cart, priced as wholes. */
  combos: PricedCombo[];
  /** Non-empty => the cart can't be bought as-is; totals below are all 0. */
  unavailable: UnavailableLine[];
  /** Paise. total === subtotal - discount + shipping. */
  subtotal: number;
  discount: number;
  shipping: number;
  total: number;
  coupon: CouponOutcome;
  taxLines: TaxLine[];
  /**
   * Set when shipping cannot be priced (no address yet, a state with no charge, a state/PIN mismatch…).
   * An order must NOT be placed while this is set: `shipping` is 0 only because it is unknown, never because it is free.
   */
  shippingFailure: ShippingFailure | null;
  /** How the shipping amount was decided, and for which state (kept on the order so a later price change never rewrites it). */
  shippingBasis: ShippingBasis | null;
  shippingState: string | null;
  /** PIN directory check for the delivery PIN; see ShippingResult. Null when shipping could not be priced. */
  shippingPin: { verified: boolean; ambiguous: boolean } | null;
}

/**
 * THE one place an order's money is worked out. checkout's coupon check,
 * the totals quote the checkout page renders, and create-order (which
 * actually charges) all call this, so what a customer is shown and what they
 * are charged cannot drift apart. Everything is derived server-side from the
 * live catalogue and settings; the only client inputs are which variants, how
 * many, which coupon code, and the delivery method.
 *
 * Coupon rules live here too, deliberately — in particular the per-user limit
 * counts only PAID uses. (The old coupon-validate route counted every order
 * that ever carried the code, so one abandoned checkout made a one-use coupon
 * unusable on retry, while create-order disagreed and would have allowed it.)
 */
export async function computeOrderPricing(
  db: Firestore,
  input: {
    userId: string;
    cartItems: CartLineInput[];
    couponCode: string | null;
    deliveryMethod: DeliveryMethod;
    /** The delivery address as the SERVER read it (never a value sent by the browser). Null until one is chosen. */
    address?: ShippingAddress | null;
  }
): Promise<OrderPricing> {
  const { userId, cartItems, couponCode, deliveryMethod, address = null } = input;

  const comboCartLines = cartItems.filter(isComboLine);
  const regularCartLines = cartItems.filter((item) => !isComboLine(item));

  const uniqueVariantIds = [...new Set(regularCartLines.map((item) => item.variantId))];
  const variantEntries = await Promise.all(
    uniqueVariantIds.map(async (variantId) => [variantId, await findVariantById(db, variantId)] as const)
  );
  const variantsById = new Map(
    variantEntries.filter(([, variant]) => variant !== null) as [string, NonNullable<(typeof variantEntries)[number][1]>][]
  );

  // Glitter is priced from the product the customer is buying, read here — a price in the cart is never used.
  const glitterProductIds = [
    ...new Set(
      regularCartLines
        .filter((item) => item.finish === 'glitter')
        .map((item) => variantsById.get(item.variantId)?.productId)
        .filter((id): id is string => typeof id === 'string')
    ),
  ];
  const glitterExtraByProductId = new Map<string, number>();
  await Promise.all(
    glitterProductIds.map(async (productId) => {
      const snap = await db.collection('products').doc(productId).get();
      const offer = snap.exists ? glitterOffer((snap.data() as { glitter?: { enabled: boolean; extraPrice: number } }) ?? {}) : null;
      const status = snap.exists ? (snap.data() as { isActive?: boolean }).isActive : false;
      if (offer && status !== false) glitterExtraByProductId.set(productId, offer.extraPrice);
    })
  );

  const regular = priceCartLines(regularCartLines, variantsById, glitterExtraByProductId);
  const comboResult = comboCartLines.length > 0 ? await priceComboLines(comboCartLines, firestoreComboDeps(db)) : { priced: [], combos: [], unavailable: [] };
  const priced = [...regular.priced, ...comboResult.priced];
  const unavailable = [...regular.unavailable, ...comboResult.unavailable];
  const combos = comboResult.combos;
  if (unavailable.length > 0) {
    return {
      priced,
      combos: [],
      unavailable,
      subtotal: 0,
      discount: 0,
      shipping: 0,
      total: 0,
      coupon: couponCode ? { requested: true, applied: false, reason: 'items_unavailable' } : { requested: false },
      taxLines: [],
      shippingFailure: null,
      shippingBasis: null,
      shippingState: null,
      shippingPin: null,
    };
  }

  const subtotal = calculateSubtotal(priced);
  const shippingSettings = await getShippingSettings();
  // The shop's own PIN directory (shippingServiceability, imported by an admin) is authoritative when it has the PIN.
  // It is read here, on the server, from the PIN in the stored address; a missing document just means "not in the directory".
  const pin = address && typeof address.pincode === 'string' ? address.pincode.trim() : '';
  let directoryState: string | null = null;
  if (/^[1-8][0-9]{5}$/.test(pin)) {
    try {
      const dirSnap = await db.collection('shippingServiceability').doc(pin).get();
      const dirData = dirSnap?.exists ? (dirSnap.data() as { state?: unknown } | undefined) : undefined;
      directoryState = typeof dirData?.state === 'string' ? dirData.state : null;
    } catch {
      directoryState = null;
    }
  }
  const shippingResult = resolveShipping({ address, deliveryMethod, settings: shippingSettings, directoryState });
  let shipping = shippingResult.ok ? shippingResult.amount : 0;
  const shippingFailure: ShippingFailure | null = shippingResult.ok ? null : shippingResult.reason;
  let shippingBasis: ShippingBasis | null = shippingResult.ok ? shippingResult.basis : null;
  const shippingState = shippingResult.ok ? shippingResult.state : (shippingResult.state ?? null);
  const shippingPin = shippingResult.ok ? { verified: shippingResult.pinVerified, ambiguous: shippingResult.pinAmbiguous } : null;
  // Free-shipping products: when EVERY frame in the order is one, standard delivery to any state is free. Read from
  // the products on the server, never from the cart. A charge that could not be worked out is never hidden.
  if (shippingResult.ok && shipping > 0 && deliveryMethod !== 'express' && priced.length > 0) {
    const ids = [...new Set(priced.map((line) => line.productId))];
    const snaps = await Promise.all(ids.map((id) => db.collection('products').doc(id).get()));
    if (snaps.every((snap) => snap.exists && (snap.data() as { freeShipping?: unknown }).freeShipping === true)) {
      shipping = 0;
      shippingBasis = 'product_free';
    }
  }
  const gstSettings = await getGstSettings();

  let discount = 0;
  let coupon: CouponOutcome = { requested: false };

  if (couponCode) {
    const found = await findCouponByCode(db, couponCode);
    if (!found) {
      coupon = { requested: true, applied: false, reason: 'unknown_coupon' };
    } else {
      let perUserOk = true;
      if (found.perUserLimit) {
        const usedSnapshot = await db
          .collection('orders')
          .where('userId', '==', userId)
          .where('couponId', '==', found.code)
          .where('paymentStatus', '==', 'paid')
          .get();
        perUserOk = usedSnapshot.size < found.perUserLimit;
      }
      if (!perUserOk) {
        coupon = { requested: true, applied: false, reason: 'per_user_limit_reached' };
      } else {
        // A combo is already priced as an offer: coupons only touch it if the combo allows them.
        const couponsAllowed = new Map(combos.map((c) => [c.instanceId, c.couponsAllowed]));
        const eligibleLines = priced.filter((line) => !line.combo || couponsAllowed.get(line.combo.instanceId) === true);
        const eligibleSubtotal = await computeEligibleSubtotal(db, eligibleLines, found);
        const result = calculateCouponDiscount(eligibleSubtotal, found, new Date(), userId);
        if (result.valid) {
          discount = result.discountPaise;
          const freeShipping = found.type === 'free_ship';
          // A free-shipping coupon only waives a charge that was actually worked out; it never hides a missing one.
          if (freeShipping && shippingResult.ok && shipping > 0) {
            shipping = 0;
            shippingBasis = 'coupon_waived';
          }
          coupon = { requested: true, applied: true, code: found.code, freeShipping };
        } else {
          coupon = { requested: true, applied: false, reason: result.reason ?? 'invalid' };
        }
      }
    }
  }

  const total = subtotal - discount + shipping;
  const taxLines: TaxLine[] = gstSettings.gstEnabled
    ? [
        {
          ...(gstSettings.gstin && { gstin: gstSettings.gstin }),
          rate: gstSettings.taxRate,
          amount: splitGstFromInclusiveTotal(total, gstSettings.taxRate).gstAmountPaise,
        },
      ]
    : [];

  return { priced, combos, unavailable: [], subtotal, discount, shipping, total, coupon, taxLines, shippingFailure, shippingBasis, shippingState, shippingPin };
}
