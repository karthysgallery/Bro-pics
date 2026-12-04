'use client';

import { createContext, useContext, type ReactNode } from 'react';
import type { ProductPageFacts } from '../../lib/product-page-facts';

const EMPTY: ProductPageFacts = { isBestseller: false, ordersLast24h: 0, deliveryCharge: null };
const Ctx = createContext<ProductPageFacts>(EMPTY);

/** Real, shared facts about the product on this page (bestseller, recent orders, its own delivery charge). */
export function ProductPageFactsProvider({ facts, children }: { facts: ProductPageFacts; children: ReactNode }) {
  return <Ctx.Provider value={facts}>{children}</Ctx.Provider>;
}

export function useProductPageFacts(): ProductPageFacts {
  return useContext(Ctx);
}
