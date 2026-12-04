'use client';

import { productRibbons } from '@bro-pics/shared';
import { useProductPageFacts } from './ProductPageFactsContext';

/**
 * Ribbons on the product picture, from real data only (sales, the admin's badges, the selected size's real prices).
 * pointer-events-none so they never block the photo editor underneath.
 */
export function ProductRibbons({ badges, price, compareAtPrice }: { badges?: string[] | null; price: number; compareAtPrice?: number | null }) {
  const { isBestseller } = useProductPageFacts();
  const ribbons = productRibbons({ badges, isBestseller, price, compareAtPrice });
  if (ribbons.length === 0) return null;
  return (
    <div className="pointer-events-none absolute left-3 top-3 z-10 flex flex-col items-start gap-1.5" data-testid="product-ribbons">
      {ribbons.map((r) => (
        <span
          key={r.kind}
          className={`rounded-r-full rounded-l-sm px-2.5 py-1 text-2xs font-bold shadow-xs ${r.kind === 'discount' ? 'bg-gold text-ink' : 'bg-burgundy text-white'}`}
        >
          {r.label}
        </span>
      ))}
    </div>
  );
}
