import 'server-only';
import type { Firestore } from 'firebase-admin/firestore';
import { logger, calendarOffer, calculateCouponDiscount, qtyTierDiscount, checkCustomerEligibility, personalWindowEnd, couponNeedsCustomerFacts, glitterOffer, parseOfferSegmentSettings, type Coupon, type CustomerOfferFacts, type OfferSegmentSettings, parseShippingRule, parseShippingRuleConfig, resolveShipping, resolveShippingRules, splitGstFromInclusiveTotal, type AppliedShippingRule, type DeliveryMethod, type ShippingBasis, type ShippingFailure, type ShippingAddress, type ShippingRule, type ShippingUnit } from '@bro-pics/shared';
import { getShippingSettings, getGstSettings } from './firestore-settings';
import { findVariantById } from './variant-lookup';
import { isComboLine, priceComboLines, type PricedCombo } from './combo-pricing';
import { firestoreComboDeps } from './firestore-combos';
import { findCouponByCode, listAutoApplyCoupons } from './coupon-lookup';
import { categoryParents, loadShippingRules } from './shipping-rules-loader';
import { loadCustomerOfferFacts } from './customer-offer-facts';
import { computeEligibleSubtotal } from './coupon-eligibility';
import { startPersonalWindow } from './offer-windows';
import {
  priceCartLines,
  calculateSubtotal,
  type CalendarPrice,
  type CartLineInput,
  type PricedCartLine,
  type UnavailableLine,
} from './checkout-calc';

export type CouponOutcome =
  | { requested: false }
  | {
      requested: true;
      applied: true;
      code: string;
      freeShipping: boolean;
      /** Applied automatically (no code typed): its customer-facing name and real end time. */
      auto?: true;
      name?: string;
      endsAt?: string;
    }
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
  /** The admin delivery rules that decided `shipping` (empty when the state-wise charge did). */
  shippingRules: AppliedShippingRule[];
  shippingMode: 'highest' | 'sum' | 'order_rule' | null;
  /**
   * What the customer saves, for the checkout's summary only (it never changes `total`). Every figure is paise and
   * comes from admin-set prices: the size's reference price against its selling price, and the discount above,
   * split into its frame-count part and the coupon's own part. Shipping is never counted as a saving.
   */
  savings: OrderSavings;
}

export interface OrderSavings {
  /** Reference prices of everything in the cart (the selling price where no higher reference price is set). */
  originalTotal: number;
  /** originalTotal - subtotal. */
  priceSavings: number;
  /** The frame-count part of `discount` (one-frame percent, 2+ percent, bundles). */
  frameOfferDiscount: number;
  /** How many frame-count frames that part covered (1 = the one-frame percent). */
  frameOfferFrames: number;
  /** The rest of `discount`. */
  couponDiscount: number;
  /** priceSavings + discount. */
  totalSavings: number;
}

/** The savings summary for a priced cart and its discount. */
export function computeSavings(
  priced: Pick<PricedCartLine, 'unitPrice' | 'qty' | 'compareAtUnit' | 'combo'>[],
  combos: Pick<PricedCombo, 'price' | 'mrp'>[],
  discount: number,
  frameOffer: { discount: number; frames: number }
): OrderSavings {
  let priceSavings = 0;
  for (const line of priced) {
    if (line.combo) continue;
    if (line.compareAtUnit && line.compareAtUnit > line.unitPrice) priceSavings += (line.compareAtUnit - line.unitPrice) * line.qty;
  }
  for (const combo of combos) if (combo.mrp > combo.price) priceSavings += combo.mrp - combo.price;
  const subtotal = calculateSubtotal(priced as PricedCartLine[]);
  const frameOfferDiscount = Math.min(frameOffer.discount, discount);
  return {
    originalTotal: subtotal + priceSavings,
    priceSavings,
    frameOfferDiscount,
    frameOfferFrames: frameOfferDiscount > 0 ? frameOffer.frames : 0,
    couponDiscount: discount - frameOfferDiscount,
    totalSavings: priceSavings + discount,
  };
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
    /** This browser's offer id (lib/offer-device.ts): a countdown it already showed before sign-in counts. */
    deviceId?: string | null;
  }
): Promise<OrderPricing> {
  const { userId, cartItems, couponCode, deliveryMethod, address = null, deviceId = null } = input;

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

  // Daily calendars, priced from the product (never from the cart): every product in the cart is checked, because a
  // product can include one in every frame.
  const calendarByProductId = new Map<string, CalendarPrice>();
  const lineProductIds = [...new Set(regularCartLines.map((item) => variantsById.get(item.variantId)?.productId).filter((id): id is string => typeof id === 'string'))];
  await Promise.all(
    lineProductIds.map(async (productId) => {
      const snap = await db.collection('products').doc(productId).get();
      if (!snap?.exists) return;
      const offer = calendarOffer((snap.data() as { calendarAddon?: unknown }) as never);
      if (offer) calendarByProductId.set(productId, { price: offer.price, included: offer.included, label: offer.label, sizes: offer.sizes });
    })
  );

  const regular = priceCartLines(regularCartLines, variantsById, glitterExtraByProductId, calendarByProductId);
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
      shippingRules: [],
      shippingMode: null,
      savings: { originalTotal: 0, priceSavings: 0, frameOfferDiscount: 0, frameOfferFrames: 0, couponDiscount: 0, totalSavings: 0 },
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
  let shippingFailure: ShippingFailure | null = shippingResult.ok ? null : shippingResult.reason;
  let shippingBasis: ShippingBasis | null = shippingResult.ok ? shippingResult.basis : null;
  const shippingState = shippingResult.ok ? shippingResult.state : (shippingResult.state ?? null);
  const shippingPin = shippingResult.ok ? { verified: shippingResult.pinVerified, ambiguous: shippingResult.pinAmbiguous } : null;
  let shippingRules: AppliedShippingRule[] = [];
  let shippingMode: OrderPricing['shippingMode'] = null;

  // Standard delivery to a valid address (or a state with no charge set, which rules may still cover).
  const canUseRules = deliveryMethod !== 'express' && priced.length > 0 && (shippingResult.ok || (shippingResult.reason === 'shipping_not_configured' && shippingResult.state));
  if (canUseRules) {
    const ids = [...new Set(priced.map((line) => line.productId))];
    const snaps = await Promise.all(ids.map((id) => db.collection('products').doc(id).get()));
    const products = new Map(
      snaps.map((snap, i) => {
        const data = (snap.exists ? snap.data() : {}) as { freeShipping?: unknown; categoryId?: unknown };
        return [ids[i], { exists: snap.exists, freeShipping: data.freeShipping === true, categoryId: typeof data.categoryId === 'string' ? data.categoryId : null }] as const;
      })
    );
    const ruleSet = await loadShippingRules(db);
    let decidedByRules = false;
    if (ruleSet) {
      const parents = await categoryParents(db, [...products.values()].map((p) => p.categoryId).filter((c): c is string => !!c));
      const units: ShippingUnit[] = [];
      const seenCombos = new Set<string>();
      priced.forEach((line, i) => {
        if (line.combo) {
          if (seenCombos.has(line.combo.instanceId)) return;
          seenCombos.add(line.combo.instanceId);
          const combo = combos.find((c) => c.instanceId === line.combo?.instanceId);
          const memberProductIds = [...new Set((combo?.frames ?? []).map((f) => f.productId))];
          const memberCategoryIds = memberProductIds.flatMap((id) => {
            const cat = products.get(id)?.categoryId;
            return cat ? [cat, ...(parents.get(cat) ?? [])] : [];
          });
          units.push({ key: `combo:${line.combo.instanceId}`, productId: null, categoryIds: [], comboId: combo?.comboId ?? null, freeShipping: false, memberProductIds, memberCategoryIds });
          return;
        }
        const product = products.get(line.productId);
        const categoryIds = product?.categoryId ? [product.categoryId, ...(parents.get(product.categoryId) ?? [])] : [];
        units.push({ key: `line:${i}`, productId: line.productId, categoryIds, comboId: null, freeShipping: product?.freeShipping === true });
      });
      const result = resolveShippingRules({
        units,
        pincode: pin,
        state: shippingResult.ok ? shippingResult.state : (shippingResult.state as NonNullable<typeof shippingResult.state>),
        subtotal,
        rules: ruleSet.rules,
        config: ruleSet.config,
        fallback: shippingResult.ok ? shippingResult.amount : null,
      });
      if (result.kind === 'blocked') {
        shipping = 0;
        shippingFailure = 'not_serviceable';
        shippingBasis = null;
        decidedByRules = true;
      } else if (result.kind === 'priced') {
        shipping = result.amount;
        shippingFailure = null;
        shippingBasis = 'shipping_rule';
        shippingRules = result.applied;
        shippingMode = result.mode;
        decidedByRules = true;
      }
    }
    // Free-shipping products: when EVERY frame in the order is one, standard delivery to any state is free. Read from
    // the products on the server, never from the cart. A charge that could not be worked out is never hidden.
    if (!decidedByRules && shippingResult.ok && shipping > 0 && [...products.values()].every((p) => p.exists && p.freeShipping)) {
      shipping = 0;
      shippingBasis = 'product_free';
    }
  }
  const gstSettings = await getGstSettings();

  let discount = 0;
  let coupon: CouponOutcome = { requested: false };

  // Customer facts (paid orders across every account with the same verified number) are read once, only when an
  // offer needs them. Segment thresholds are the admin's.
  let factsPromise: Promise<CustomerOfferFacts | null> | null = null;
  const customerFacts = () => (factsPromise ??= loadCustomerOfferFacts(db, userId));
  // null = the admin's thresholds could not be read: group-limited offers are then refused (never given on a guess).
  let segmentSettingsPromise: Promise<OfferSegmentSettings | null> | null = null;
  const segmentSettings = () =>
    (segmentSettingsPromise ??= (async () => {
      try {
        const snap = await db.collection('offerConfig').doc('segments').get();
        return parseOfferSegmentSettings(snap?.exists ? snap.data() : null);
      } catch (error) {
        logger.warn('Offer group settings could not be read; group-limited offers are refused', { error: String(error) });
        return null;
      }
    })());

  // A combo is already priced as an offer: coupons only touch it if the combo allows them.
  const couponsAllowed = new Map(combos.map((c) => [c.instanceId, c.couponsAllowed]));
  const couponLines = priced.filter((line) => !line.combo || couponsAllowed.get(line.combo.instanceId) === true);
  const now = new Date();

  /** Everything one coupon would do to this order, or why it cannot be used. */
  type CouponResult = { discount: number; freeShipping: boolean; windowEnd?: Date; frameOffer: { discount: number; frames: number } };
  const tryCoupon = async (found: Coupon): Promise<({ ok: true } & CouponResult) | { ok: false; reason: string }> => {
    let windowEnd: Date | undefined;
    if (couponNeedsCustomerFacts(found)) {
      const groupSettings = (found.segments?.length ?? 0) > 0 ? await segmentSettings() : parseOfferSegmentSettings(null);
      if (!groupSettings) return { ok: false, reason: 'not_for_you' };
      const eligible = checkCustomerEligibility(found, await customerFacts(), groupSettings, now);
      if (!eligible.ok) return { ok: false, reason: eligible.reason };
      // A personal time limit: the customer's own window, started on the server the first time it is worked out for
      // them and saved, so a refresh, a new session or another device never restarts it.
      if (found.personalWindowMinutes) {
        const key = (await customerFacts())?.customerKey;
        if (!key) return { ok: false, reason: 'phone_required' };
        const startedAt = await startPersonalWindow(db, found.code, key, now, deviceId);
        const end = personalWindowEnd(found, startedAt);
        if (!end || now > end) return { ok: false, reason: 'offer_time_over' };
        windowEnd = end;
      }
    }
    // Frame-count pricing (qtyTiers) prices its own products; the coupon's normal rule covers the rest of the cart.
    const tiers = found.qtyTiers;
    const tierIds = new Set(tiers?.productIds ?? []);
    const regularLines = tiers ? couponLines.filter((line) => !tierIds.has(line.productId)) : couponLines;
    const eligibleSubtotal = await computeEligibleSubtotal(db, regularLines, found);
    const result = calculateCouponDiscount(eligibleSubtotal, found, now, userId);
    if (!result.valid) return { ok: false, reason: result.reason ?? 'invalid' };
    let discountPaise = result.discountPaise;
    const frameOffer = { discount: 0, frames: 0 };
    if (tiers && found.type !== 'free_ship') {
      const tierLines = couponLines.filter((line) => tierIds.has(line.productId));
      if (tierLines.length > 0) {
        const key = (await customerFacts())?.customerKey ?? null;
        const tier = qtyTierDiscount(tierLines, tiers, found.code, key);
        const regularPart = discountPaise;
        discountPaise += tier.discountPaise;
        const couponSubtotal = couponLines.reduce((sum, line) => sum + line.unitPrice * line.qty, 0);
        discountPaise = Math.min(discountPaise, couponSubtotal);
        // The frame-count share of the (capped) discount, for the savings summary only.
        frameOffer.discount = discountPaise - Math.min(regularPart, discountPaise);
        frameOffer.frames = tier.frames;
      }
    }
    const freeShipping = found.type === 'free_ship';
    if (!freeShipping && discountPaise === 0) return { ok: false, reason: 'nothing_eligible' };
    return { ok: true, discount: discountPaise, freeShipping, frameOffer, ...(windowEnd && { windowEnd }) };
  };
  let frameOffer = { discount: 0, frames: 0 };
  const applyOutcome = (found: Coupon, r: CouponResult, auto: boolean) => {
    discount = r.discount;
    frameOffer = r.frameOffer;
    // A free-shipping coupon only waives a charge that was actually worked out; it never hides a missing one.
    if (r.freeShipping && shippingFailure === null && shipping > 0) {
      shipping = 0;
      shippingBasis = 'coupon_waived';
    }
    coupon = {
      requested: true,
      applied: true,
      code: found.code,
      freeShipping: r.freeShipping,
      ...(auto && { auto: true as const, name: found.name ?? found.code }),
      // The real end the customer sees counting down: their personal window, else the offer's own end (automatic).
      ...((auto || r.windowEnd) && { endsAt: (r.windowEnd ?? found.endsAt).toISOString() }),
    };
  };

  if (couponCode) {
    const found = await findCouponByCode(db, couponCode);
    if (!found) {
      coupon = { requested: true, applied: false, reason: 'unknown_coupon' };
    } else {
      const r = await tryCoupon(found);
      if (r.ok) applyOutcome(found, r, false);
      else coupon = { requested: true, applied: false, reason: r.reason };
    }
  } else if (couponLines.length > 0) {
    // Automatic offers: the one that saves the customer the most, worked out here so the order charges exactly it.
    const autos = await listAutoApplyCoupons(db);
    let best: { found: Coupon; r: CouponResult; saving: number } | null = null;
    for (const found of autos) {
      const r = await tryCoupon(found);
      if (!r.ok) continue;
      const saving = r.discount + (r.freeShipping && shippingFailure === null ? shipping : 0);
      if (saving > 0 && (!best || saving > best.saving)) best = { found, r, saving };
    }
    if (best) applyOutcome(best.found, best.r, true);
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

  const savings = computeSavings(priced, combos, discount, frameOffer);
  return { priced, combos, unavailable: [], subtotal, discount, shipping, total, coupon, taxLines, shippingFailure, shippingBasis, shippingState, shippingPin, shippingRules, shippingMode, savings };
}
