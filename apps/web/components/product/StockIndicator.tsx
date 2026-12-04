'use client';

import { lowStockInfo } from '@bro-pics/shared';
import type { Variant } from '@bro-pics/shared';

/** "Only N left": only for a variant whose stock the shop really counts, and only while the real count is low. */
export function StockIndicator({ variant }: { variant: Variant | null | undefined }) {
  const info = lowStockInfo(variant);
  if (!info) return null;
  return (
    <div className="my-2" data-testid="stock-indicator">
      <p className="text-xs font-semibold text-burgundy">Only {info.left} left in this size</p>
      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-tint" aria-hidden="true">
        <div className="h-full rounded-full bg-burgundy" style={{ width: `${Math.max(8, Math.round(info.fill * 100))}%` }} />
      </div>
    </div>
  );
}
