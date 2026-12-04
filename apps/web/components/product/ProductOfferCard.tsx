'use client';

import { useState } from 'react';
import { useProductOffer } from './ProductOfferContext';

const DEFAULT_LINE = 'Special offers on your favourite frames!';

/**
 * The offer on a product page, kept simple: one headline worked out on the server for THIS product ("UP TO 10% OFF",
 * never more than checkout gives it), one supporting line (the coupon's description in Admin, or a plain default), the
 * code with a Copy button, and the real countdown when the offer has a personal time limit. Frame-count details live
 * in the "Buy more, save more" cards instead.
 */
export function ProductOfferCard() {
  const { offer, countdownEnd, left } = useProductOffer();
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);
  if (!offer) return null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(offer.code);
      setCopied('yes');
    } catch {
      setCopied('no');
    }
    window.setTimeout(() => setCopied(null), 2500);
  };

  return (
    <div className="my-3 overflow-hidden rounded-2xl border border-gold/60 bg-paper shadow-xs" data-testid="product-offer">
      <div className="px-4 pb-3 pt-3.5">
        {offer.firstOrderOnly && <p className="text-2xs font-semibold text-burgundy">New customer offer</p>}
        <p className="font-display text-[1.65rem] font-bold leading-tight tracking-tight text-burgundy" data-testid="offer-headline">
          {offer.headline}
        </p>
        <p className="mt-0.5 text-xs text-ink/70">{offer.description || DEFAULT_LINE}</p>
        <div className="mt-3 flex items-center gap-2">
          <span
            className="min-w-0 flex-1 truncate rounded-xl border border-dashed border-burgundy/50 bg-field px-3 py-2 text-center font-mono text-sm font-bold tracking-[0.18em] text-burgundy"
            data-testid="offer-code"
          >
            {offer.code}
          </span>
          <button
            type="button"
            onClick={copy}
            className="h-10 min-h-[40px] shrink-0 rounded-xl bg-burgundy px-3.5 text-xs font-bold text-white transition-colors hover:bg-burgundy-deep"
            data-testid="copy-offer-code"
          >
            {copied === 'yes' ? 'Copied' : 'Copy code'}
          </button>
        </div>
        <p className="mt-1.5 text-2xs text-ink/55" aria-live="polite">
          {copied === 'no'
            ? `Copy did not work here. Type ${offer.code} at checkout.`
            : `Enter it at checkout${offer.firstOrderOnly ? ', on your first order' : ''}.`}
        </p>
      </div>

      {countdownEnd && left && (
        <div className="flex items-center justify-between gap-3 bg-burgundy px-4 py-2.5 text-white" data-testid="offer-countdown">
          <p className="text-2xs font-semibold uppercase leading-snug tracking-wide text-gold">
            Your special offer
            <br />
            ends in
          </p>
          <div className="flex items-center gap-1 font-display tabular-nums" role="timer" aria-live="off" aria-label="Time left on this offer">
            {left.days > 0 && (
              <>
                <TimeBox value={String(left.days)} unit="d" />
                <Colon />
              </>
            )}
            <TimeBox value={left.hours} unit="h" />
            <Colon />
            <TimeBox value={left.minutes} unit="m" />
            <Colon />
            <TimeBox value={left.seconds} unit="s" />
          </div>
        </div>
      )}
    </div>
  );
}

function TimeBox({ value, unit }: { value: string; unit: string }) {
  return (
    <span className="flex min-w-[2.4rem] flex-col items-center rounded-lg bg-white/10 px-1.5 py-1">
      <span className="text-lg font-bold leading-none text-gold">{value}</span>
      <span className="mt-0.5 text-[9px] font-semibold uppercase text-white/60">{unit}</span>
    </span>
  );
}

function Colon() {
  return <span className="pb-3 text-base font-bold text-gold/70">:</span>;
}
