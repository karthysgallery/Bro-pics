'use client';

import { framesTowardCard } from '@bro-pics/shared';
import { useCart } from '../../lib/cart-context';
import { useProductOffer, shortTimeLeft } from './ProductOfferContext';

/**
 * "Buy more, save more": one card per frame-count rule of the advertised offer (2 or more frames, and any bundle that
 * covers this product's sizes), with the real amounts from Admin. A card shows as unlocked once the cart holds enough
 * of the frames that count, the same frames checkout counts. The discount itself is applied at checkout with the code.
 */
export function BundleOfferCards() {
  const { offer } = useProductOffer();
  const { items } = useCart();
  if (!offer || offer.bundles.length === 0) return null;
  const lines = items.filter((i) => !i.variantId.startsWith('combo:')).map((i) => ({ variantId: i.variantId, qty: i.qty }));

  return (
    <section className="my-3" aria-labelledby="buy-more-heading" data-testid="bundle-offers">
      <h3 id="buy-more-heading" className="mb-2 text-xs font-bold uppercase tracking-wide text-ink">
        Buy more, save more
      </h3>
      <div className={`grid gap-2 ${offer.bundles.length > 1 ? 'grid-cols-2' : 'grid-cols-1'}`}>
        {offer.bundles.map((card) => {
          const have = framesTowardCard(card.variantIds, lines);
          const unlocked = have >= card.frames;
          return (
            <div
              key={`${card.frames}-${card.value}`}
              className={`relative rounded-2xl border p-3 transition-colors ${unlocked ? 'border-[#1f9d55]/60 bg-[#1f9d55]/[0.06]' : 'border-line bg-field'}`}
              data-testid="bundle-card"
              data-unlocked={unlocked || undefined}
            >
              <div className="flex items-center gap-1" aria-hidden="true">
                {Array.from({ length: card.frames }, (_, i) => (
                  <span key={i} className={`h-3.5 w-3 rounded-[3px] border-2 ${i < have ? (unlocked ? 'border-[#1f9d55] bg-[#1f9d55]/20' : 'border-burgundy bg-burgundy/15') : 'border-ink/25'}`} />
                ))}
              </div>
              <p className="mt-1.5 text-xs font-bold text-ink">Add {card.frames} frames to your cart</p>
              <p className="text-sm font-bold text-burgundy">{card.value}</p>
              {card.sizesNote && <p className="text-[10px] text-ink/55">{card.sizesNote}</p>}
              <p className={`mt-1 text-2xs font-semibold ${unlocked ? 'text-[#1f9d55]' : 'text-ink/60'}`}>
                {unlocked ? '✓ Unlocked' : have > 0 ? `${have} of ${card.frames} in your cart` : `Unlock your ${card.frames}-frame offer`}
              </p>
            </div>
          );
        })}
      </div>
      <p className="mt-1.5 text-2xs text-ink/55">
        With code <strong className="font-semibold tracking-wide text-ink/75">{offer.code}</strong> at checkout{offer.firstOrderOnly ? ', on your first order' : ''}. Mixed frames count together.
      </p>
    </section>
  );
}

/** The same countdown, compact, right above Buy now (no second clock: it reads the page's one offer state). */
export function BuyNowOfferTimer() {
  const { countdownEnd, left } = useProductOffer();
  if (!countdownEnd || !left) return null;
  return (
    <p className="flex items-center justify-center gap-1.5 rounded-full bg-burgundy/[0.07] px-3 py-1.5 text-xs text-burgundy" data-testid="buynow-offer-timer">
      <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
        <circle cx="12" cy="13" r="8" />
        <path d="M12 9v4l2.5 2M9 2h6" strokeLinecap="round" />
      </svg>
      <span>
        Your special offer ends in <strong className="font-bold tabular-nums">{shortTimeLeft(left)}</strong>
      </span>
    </p>
  );
}

/** One line for the mobile bar beside Buy now. */
export function StickyOfferTimer({ fallback }: { fallback: string }) {
  const { countdownEnd, left } = useProductOffer();
  if (!countdownEnd || !left) return <div className="text-3xs text-ink/60 truncate">{fallback}</div>;
  return (
    <div className="flex items-center gap-1 whitespace-nowrap text-[11px] font-semibold text-burgundy" data-testid="sticky-offer-timer" aria-label={`Offer ends in ${shortTimeLeft(left)}`}>
      <svg viewBox="0 0 24 24" className="h-3 w-3 shrink-0" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
        <circle cx="12" cy="13" r="8" />
        <path d="M12 9v4l2.5 2M9 2h6" strokeLinecap="round" />
      </svg>
      <span className="tabular-nums">{shortTimeLeft(left)}</span>
      <span>left</span>
    </div>
  );
}
