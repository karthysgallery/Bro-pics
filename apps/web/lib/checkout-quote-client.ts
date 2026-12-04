import type { User } from 'firebase/auth';
import type { DeliveryMethod } from '@bro-pics/shared';
import { offerDeviceHeaders } from './offer-device';

export interface CheckoutQuote {
  empty: boolean;
  unavailable: Array<{ variantId: string; reason: string }>;
  lines: Array<{ variantId: string; personalizationId: string; unitPrice: number; qty: number }>;
  /** Combo offers in the bag, each priced as a whole; instanceId is the cart line's own personalizationId. */
  combos?: Array<{ instanceId: string; comboId: string; price: number; mrp: number }>;
  /** Paise. total === subtotal - discount + shipping. */
  subtotal: number;
  discount: number;
  shipping: number;
  /** Non-null: shipping cannot be priced yet (no address, a state with no charge set, a state/PIN mismatch…). */
  shippingFailure?: string | null;
  shippingMessage?: string | null;
  total: number;
  taxLines: Array<{ rate: number; amount: number }>;
  coupon:
    | { requested: false }
    | { requested: true; applied: true; code: string; freeShipping: boolean; auto?: true; name?: string; endsAt?: string }
    | { requested: true; applied: false; reason: string };
  /** What the customer saves (see OrderSavings in lib/order-pricing.ts); absent from an older server. */
  savings?: {
    originalTotal: number;
    priceSavings: number;
    frameOfferDiscount: number;
    frameOfferFrames: number;
    couponDiscount: number;
    totalSavings: number;
  };
}

/**
 * The server's own price summary for the signed-in user's cart (see
 * /api/checkout/quote). Resolves to null on any failure — the page then falls
 * back to its local estimate rather than breaking checkout; create-order
 * recomputes everything authoritatively either way.
 */
export async function fetchCheckoutQuote(
  user: Pick<User, 'getIdToken'>,
  params: { couponCode?: string | null; deliveryMethod: DeliveryMethod; addressId?: string | null },
  signal?: AbortSignal
): Promise<CheckoutQuote | null> {
  try {
    const idToken = await user.getIdToken();
    const response = await fetch('/api/checkout/quote', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}`, ...offerDeviceHeaders() },
      body: JSON.stringify({ couponCode: params.couponCode ?? undefined, deliveryMethod: params.deliveryMethod, addressId: params.addressId ?? undefined }),
      signal,
    });
    if (!response.ok) return null;
    const body = await response.json();
    return body?.empty ? null : (body as CheckoutQuote);
  } catch {
    return null;
  }
}
