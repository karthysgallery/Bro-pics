import type { Variant, DeliveryMethod } from '@bro-pics/shared';

export interface PricedCartLine {
  variantId: string;
  productId: string;
  personalizationId: string;
  title: string;
  unitPrice: number;
  /**
   * The size's admin-set reference price for one frame, with the same extras as unitPrice, when it is above the
   * selling price. Only for the checkout's savings summary: never charged, never stored on the order.
   */
  compareAtUnit?: number;
  qty: number;
  previewPath: string | null;
  /** The customer was not shown this design before ordering (set from the product, server-side). */
  previewHidden?: true;
  // Variant details frozen onto the order (see OrderItemSchema).
  sku: string;
  sizeLabel: string;
  frameColour: string;
  material: string;
  widthIn: number;
  heightIn: number;
  /** Verified snapshot, attached by create-order for lines that carry v2 personalization. */
  personalization?: import('@bro-pics/shared').OrderPersonalizationSnapshot;
  /** Set when this line is one frame of a Combo Offer (see lib/combo-pricing.ts); its unitPrice is that frame's share. */
  combo?: import('@bro-pics/shared').OrderItemCombo;
  /** The printing finish chosen ("glitter") and the extra it added to unitPrice, worked out here from the product. */
  finish?: 'glitter';
  finishExtra?: number;
  /** A daily calendar fixed to the frame, its extra (0 when the product includes it) and its name. */
  calendar?: true;
  calendarExtra?: number;
  calendarLabel?: string;
}

export interface UnavailableLine {
  variantId: string;
  reason:
    | 'not_found'
    | 'inactive'
    | 'out_of_stock'
    // A combo in the cart that can't be bought as it is: gone/unpublished, edited since it was
    // added (price or contents), or not matching its definition.
    | 'combo_unavailable'
    | 'combo_changed'
    | 'combo_invalid'
    // The line asks for a finish (glitter) the product does not offer (any more).
    | 'finish_unavailable'
    // The line asks for a calendar the product does not offer (any more).
    | 'calendar_unavailable';
}

export interface CartLineInput {
  variantId: string;
  personalizationId: string;
  title: string;
  qty: number;
  previewPath?: string;
  /**
   * Structured personalization (template v2 + state) as CLAIMED by the browser. Never trusted
   * as-is: create-order rebuilds it into a verified snapshot (see lib/personalization-order.ts).
   */
  personalization?: { templateId: string; templateVersion: number; state: unknown };
  /** A Combo Offer parent line: carries every frame's own variant, personalization and uploads. */
  combo?: import('@bro-pics/shared').CartCombo;
  /** A printing finish as CLAIMED by the browser; only honoured when the product offers it, and priced here. */
  finish?: 'glitter';
  /** A daily calendar as CLAIMED by the browser; only honoured when the product offers it, and priced here. */
  calendar?: true;
}

/** A product's calendar offer as the server read it. */
export interface CalendarPrice {
  price: number;
  included: boolean;
  label: string;
  /** Frame sizes that offer it (empty = every size). */
  sizes?: string[];
}

/**
 * Re-derives every line's price from the server-fetched variant — the
 * cart's own unitPriceSnapshot is a display value, never money (see
 * PROJECT_STATUS.md's tracked gap from Plan A's final review). Also gates
 * on stock/active status. Pure — callers fetch variants first (Firestore
 * reads), then hand this function the results, so it stays unit-testable
 * without a live database.
 */
export function priceCartLines(
  cartItems: CartLineInput[],
  variantsById: Map<string, Variant>,
  // productId -> the glitter extra (paise) for products that currently offer glitter; others are absent.
  glitterExtraByProductId: ReadonlyMap<string, number> = new Map(),
  // productId -> the daily calendar the product offers now (absent = none).
  calendarByProductId: ReadonlyMap<string, CalendarPrice> = new Map()
): { priced: PricedCartLine[]; unavailable: UnavailableLine[] } {
  const priced: PricedCartLine[] = [];
  const unavailable: UnavailableLine[] = [];

  for (const item of cartItems) {
    const variant = variantsById.get(item.variantId);
    if (!variant) {
      unavailable.push({ variantId: item.variantId, reason: 'not_found' });
      continue;
    }
    if (!variant.isActive) {
      unavailable.push({ variantId: item.variantId, reason: 'inactive' });
      continue;
    }
    if (variant.stockStatus !== 'in_stock') {
      unavailable.push({ variantId: item.variantId, reason: 'out_of_stock' });
      continue;
    }
    // The finish extra comes from the product, never from the cart line.
    let finishExtra = 0;
    if (item.finish !== undefined) {
      const extra = item.finish === 'glitter' ? glitterExtraByProductId.get(variant.productId) : undefined;
      if (extra === undefined) {
        unavailable.push({ variantId: item.variantId, reason: 'finish_unavailable' });
        continue;
      }
      finishExtra = extra;
    }
    // A calendar the product includes is always on the line (no extra); an optional one only when chosen, priced
    // from the product.
    const offered = calendarByProductId.get(variant.productId);
    // Only on the frame sizes the product offers it for.
    const cal = offered && (!offered.sizes?.length || offered.sizes.includes(variant.sizeLabel)) ? offered : undefined;
    let calendarExtra = 0;
    let withCalendar = false;
    if (cal?.included) withCalendar = true;
    else if (item.calendar === true) {
      if (!cal) {
        unavailable.push({ variantId: item.variantId, reason: 'calendar_unavailable' });
        continue;
      }
      withCalendar = true;
      calendarExtra = cal.price;
    }
    priced.push({
      variantId: item.variantId,
      productId: variant.productId,
      personalizationId: item.personalizationId,
      title: item.title,
      unitPrice: variant.price + finishExtra + calendarExtra,
      ...(typeof variant.compareAtPrice === 'number' && variant.compareAtPrice > variant.price && { compareAtUnit: variant.compareAtPrice + finishExtra + calendarExtra }),
      ...(item.finish !== undefined && { finish: item.finish, finishExtra }),
      ...(withCalendar && cal && { calendar: true as const, calendarExtra, calendarLabel: cal.label }),
      qty: item.qty,
      previewPath: item.previewPath ?? null,
      sku: variant.sku,
      sizeLabel: variant.sizeLabel,
      frameColour: variant.frameColour,
      material: variant.material,
      widthIn: variant.widthIn,
      heightIn: variant.heightIn,
    });
  }

  return { priced, unavailable };
}

export function calculateSubtotal(priced: PricedCartLine[]): number {
  return priced.reduce((sum, line) => sum + line.unitPrice * line.qty, 0);
}

// Same-day delivery is deliberately not offered: every order is a
// personalized, freshly-printed product with its own dispatchDaysMin/Max
// production time (see DeliveryTimeline.tsx) — no delivery method can skip
// that, so promising same-day would be a promise this business can't keep.
// Standard vs. express only changes the COURIER TRANSIT time after
// dispatch, not the production time before it.
export const DELIVERY_METHODS: DeliveryMethod[] = ['standard', 'express'];

// Shipping is no longer worked out here: it is state-wise (free in Tamil Nadu, an owner-set charge per other
// state) and is priced on the server by `resolveShipping` in @bro-pics/shared, from the address the server holds.
