'use client';

import type { CalendarAddon } from '@bro-pics/shared';
import { formatPaise } from '../../lib/format-price';

/**
 * The daily calendar choice on a product page: "frame only" or "frame + calendar", with the pad's picture and the
 * real extra price from the product (set in Admin). A product that includes the calendar shows it as part of the
 * frame, with no choice.
 */
export function CalendarChoice({ offer, on, onChange, productNoun = 'Photo Frame' }: { offer: CalendarAddon; on: boolean; onChange: (on: boolean) => void; productNoun?: string }) {
  if (offer.included) {
    return (
      <div className="my-3 flex items-center gap-3 rounded-2xl border border-line bg-paper p-3" data-testid="calendar-included">
        {offer.padImageUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={offer.padImageUrl} alt="" className="h-14 w-14 shrink-0 rounded-lg border border-line object-cover" />
        )}
        <div>
          <p className="text-sm font-semibold text-ink">{offer.label} included</p>
          <p className="text-2xs text-ink/60">{offer.description || 'Fixed to the frame, ready to hang.'}</p>
        </div>
      </div>
    );
  }
  const options = [
    { value: false, name: `${productNoun} only`, note: 'Just the frame' },
    { value: true, name: `${productNoun} + ${offer.label}`, note: offer.price > 0 ? `+${formatPaise(offer.price)}` : 'Free, no extra charge' },
  ];
  return (
    <section className="my-4 overflow-hidden rounded-2xl border border-gold/50 bg-gradient-to-br from-[#fff8e6] to-paper" data-testid="calendar-choice" aria-labelledby="calendar-heading">
      <div className="flex items-start gap-3 p-3.5">
        {offer.padImageUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={offer.padImageUrl} alt={`${offer.label} preview`} className="h-20 w-20 shrink-0 rounded-xl border border-line bg-paper object-cover shadow-sm" />
        )}
        <div className="min-w-0">
          <h3 id="calendar-heading" className="font-display text-base font-bold leading-snug text-ink">
            {offer.heading || `Add a ${offer.label} to your frame`}
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-ink/70">{offer.description || 'A tear-off daily calendar fixed to the frame by our team, so your frame is also your calendar all year.'}</p>
        </div>
      </div>
      <div role="radiogroup" aria-label={offer.heading || offer.label} className="grid grid-cols-1 gap-2 px-3.5 pb-3.5 sm:grid-cols-2">
        {options.map((o) => {
          const selected = on === o.value;
          return (
            <button
              key={o.name}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onChange(o.value)}
              className={`rounded-2xl border px-3 py-2.5 text-left transition-colors ${selected ? 'border-ink bg-paper ring-1 ring-ink' : 'border-line bg-paper/70 hover:border-ink/60'}`}
            >
              <span className="block text-sm font-semibold text-ink">{o.name}</span>
              <span className={`block text-2xs ${o.value ? 'font-semibold text-gold-deep' : 'text-ink/60'}`}>{o.note}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
