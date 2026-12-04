'use client';

import { useCallback, useEffect, useState } from 'react';
import { COUNTDOWN_WITHIN_MS } from '@bro-pics/shared';
import { useOptionalAuth } from '../../lib/auth-context';
import { useTimeLeft, endLabel } from '../offers/LiveCountdown';
import type { ProductOfferResponse } from '../../app/api/offers/product/route';

type Offer = NonNullable<ProductOfferResponse['offer']>;

/**
 * The offer the admin chose to advertise on this product (Admin > Coupons > "Show on product pages"), with a Copy
 * button, and a countdown only to a real end: the customer's own saved window, or the campaign's end when it is
 * within a week. Hidden when there is no such offer, when this customer cannot use it, and once it ends. The code is
 * checked again at checkout.
 */
export function ProductOfferCard({ productId, onSale }: { productId: string; onSale: boolean }) {
  const auth = useOptionalAuth();
  const user = auth?.user ?? null;
  // Without the sign-in context (never on the shop) nothing is fetched.
  const loading = auth ? auth.loading : true;
  const [offer, setOffer] = useState<Offer | null>(null);
  const [ended, setEnded] = useState(false);
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);

  useEffect(() => {
    if (loading) return;
    let cancelled = false;
    (async () => {
      try {
        const token = user ? await user.getIdToken() : null;
        const res = await fetch('/api/offers/product', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
          body: JSON.stringify({ productId }),
          cache: 'no-store',
        });
        const data = (await res.json().catch(() => null)) as ProductOfferResponse | null;
        if (!cancelled) {
          setOffer(res.ok ? (data?.offer ?? null) : null);
          setEnded(false);
        }
      } catch {
        if (!cancelled) setOffer(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [productId, user, loading]);

  // The real end to count down: the customer's own window first, else the campaign's end when close.
  const campaignClose = offer ? Date.parse(offer.endsAt) - Date.now() <= COUNTDOWN_WITHIN_MS : false;
  const countdownEnd = offer ? (offer.windowEndsAt ?? (campaignClose ? offer.endsAt : null)) : null;
  const onEnd = useCallback(() => setEnded(true), []);
  const left = useTimeLeft(countdownEnd ?? offer?.endsAt ?? null, onEnd);

  if (!offer || ended) return null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(offer.code);
      setCopied('yes');
    } catch {
      setCopied('no');
    }
    window.setTimeout(() => setCopied(null), 2500);
  };

  const title = offer.firstOrderOnly ? 'New customer offer' : offer.name || 'Offer';
  const what = `${onSale ? 'Extra ' : ''}${offer.label.replace(' OFF', ' off')}${offer.firstOrderOnly ? ' on your first order' : ''}`;

  return (
    <div className="my-3 space-y-2" data-testid="product-offer">
      <div className="rounded-2xl border border-gold/60 bg-paper px-3.5 py-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-2xs font-semibold text-burgundy">{title}</p>
            <p className="text-sm font-bold text-ink">{what}</p>
            {offer.description && <p className="mt-0.5 text-2xs text-ink/60">{offer.description}</p>}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <span className="rounded-lg border border-dashed border-burgundy/50 bg-field px-2 py-1 font-mono text-xs font-bold tracking-wide text-burgundy" data-testid="offer-code">
              {offer.code}
            </span>
            <button
              type="button"
              onClick={copy}
              className="h-8 min-h-[32px] rounded-lg bg-burgundy px-2.5 text-2xs font-bold text-white hover:bg-burgundy-deep transition-colors"
              data-testid="copy-offer-code"
            >
              {copied === 'yes' ? 'Copied' : 'Copy code'}
            </button>
          </div>
        </div>
        <p className="mt-1.5 text-2xs text-ink/55" aria-live="polite">
          {copied === 'no'
            ? `Copy did not work here. Type ${offer.code} at checkout.`
            : offer.eligible === true
              ? 'You qualify. Enter it at checkout.'
              : offer.firstOrderOnly
                ? 'Enter it at checkout. Checked against your WhatsApp number when you sign in.'
                : 'Enter it at checkout.'}
          {offer.personalWindowMinutes && !offer.windowEndsAt ? ` After you sign in you have ${offer.personalWindowMinutes} minutes to use it.` : ''}
        </p>
      </div>

      {countdownEnd && left && (
        <div className="flex items-center justify-between gap-3 rounded-2xl bg-burgundy px-3.5 py-2.5 text-white" data-testid="offer-countdown">
          <div className="min-w-0">
            <p className="text-2xs font-semibold text-gold">Offer ends in</p>
            <p className="text-2xs text-white/70">{offer.windowEndsAt ? 'Your own time for this offer' : `Ends ${endLabel(countdownEnd)}`}</p>
          </div>
          <span className="font-display text-xl font-bold tabular-nums text-gold" role="timer" aria-live="off">
            {left}
          </span>
        </div>
      )}
    </div>
  );
}
