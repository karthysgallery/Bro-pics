'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { COUNTDOWN_WITHIN_MS, countdownParts } from '@bro-pics/shared';
import { useOptionalAuth } from '../../lib/auth-context';
import { getOfferDeviceId } from '../../lib/offer-device';
import type { ProductOfferResponse } from '../../app/api/offers/product/route';

export type ProductOffer = NonNullable<ProductOfferResponse['offer']>;

interface ProductOfferState {
  offer: ProductOffer | null;
  /** The one real end being counted down (the visitor's saved window, or the campaign's end when close). */
  countdownEnd: string | null;
  /** Time left to countdownEnd, ticking once a second; null before the first tick or with no countdown. */
  left: ReturnType<typeof countdownParts>;
}

const ProductOfferContext = createContext<ProductOfferState>({ offer: null, countdownEnd: null, left: null });

/**
 * Fetches the product page's offer ONCE and keeps ONE clock, so the offer card, the timer above Buy now and the
 * mobile bar all show the same server-saved end and stay in step. When the end passes, everything is hidden together
 * (the server refuses the code after it too).
 */
export function ProductOfferProvider({ productId, enabled = true, children }: { productId: string; enabled?: boolean; children: ReactNode }) {
  const auth = useOptionalAuth();
  const user = auth?.user ?? null;
  // Without the sign-in context (never on the shop) nothing is fetched.
  const loading = auth ? auth.loading : true;
  const [offer, setOffer] = useState<ProductOffer | null>(null);
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => {
    if (!enabled || loading) return;
    let cancelled = false;
    (async () => {
      try {
        const token = user ? await user.getIdToken() : null;
        const deviceId = getOfferDeviceId();
        const res = await fetch('/api/offers/product', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
          body: JSON.stringify({ productId, ...(deviceId && { deviceId }) }),
          cache: 'no-store',
        });
        const data = (await res.json().catch(() => null)) as ProductOfferResponse | null;
        if (!cancelled) setOffer(res.ok ? (data?.offer ?? null) : null);
      } catch {
        if (!cancelled) setOffer(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [productId, user, loading, enabled]);

  const countdownEnd = useMemo(() => {
    if (!offer) return null;
    if (offer.windowEndsAt) return offer.windowEndsAt;
    return Date.parse(offer.endsAt) - Date.now() <= COUNTDOWN_WITHIN_MS ? offer.endsAt : null;
  }, [offer]);
  const end = countdownEnd ? Date.parse(countdownEnd) : NaN;

  useEffect(() => {
    if (!Number.isFinite(end)) return;
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [end]);

  const over = now !== null && Number.isFinite(end) && end <= now;
  const clear = useCallback(() => setOffer(null), []);
  useEffect(() => {
    if (over) clear();
  }, [over, clear]);

  const left = now !== null && Number.isFinite(end) ? countdownParts(end - now) : null;
  const value = useMemo(() => ({ offer: over ? null : offer, countdownEnd: over ? null : countdownEnd, left }), [offer, countdownEnd, left, over]);
  return <ProductOfferContext.Provider value={value}>{children}</ProductOfferContext.Provider>;
}

export const useProductOffer = () => useContext(ProductOfferContext);

/** "09:42", or "1d 02:09:42" when a day or more is left. */
export function shortTimeLeft(left: NonNullable<ReturnType<typeof countdownParts>>): string {
  if (left.days > 0) return `${left.days}d ${left.hours}:${left.minutes}:${left.seconds}`;
  return left.hours === '00' ? `${left.minutes}:${left.seconds}` : `${left.hours}:${left.minutes}:${left.seconds}`;
}
