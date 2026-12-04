import { describe, expect, it } from 'vitest';
import { qtyTierDiscount, qtyTierLabel, singleFramePercent, type QtyTiers } from './qty-tier-offer';
import { couponCoversProduct, offerValueLabel } from './product-page-signals';
import type { Coupon } from '../schemas/coupon';

const tiers: QtyTiers = {
  productIds: ['vijay', 'ypf'],
  singleMinPercent: 5,
  singleMaxPercent: 8,
  multiPercent: 10,
  bundles: [{ variantIds: ['ypf_8x12', 'ypf_12x8'], qty: 3, totalPaise: 100000 }],
};
const line = (variantId: string, unitPrice: number, qty = 1, productId = variantId.startsWith('ypf') ? 'ypf' : 'vijay') => ({ productId, variantId, unitPrice, qty });

describe('frame-count pricing', () => {
  it('gives one frame a 5-8% that never changes for the same customer', () => {
    const seen = new Set<number>();
    for (let i = 0; i < 200; i++) {
      const pct = singleFramePercent(tiers, 'JUST4U', `p91900000${String(i).padStart(4, '0')}`);
      expect(pct).toBeGreaterThanOrEqual(5);
      expect(pct).toBeLessThanOrEqual(8);
      seen.add(pct);
    }
    expect([...seen].sort()).toEqual([5, 6, 7, 8]);
    expect(singleFramePercent(tiers, 'JUST4U', 'p919000012345')).toBe(singleFramePercent(tiers, 'just4u', 'p919000012345'));
    const pct = singleFramePercent(tiers, 'JUST4U', 'p919000012345');
    expect(qtyTierDiscount([line('ypf_12x18', 55500)], tiers, 'JUST4U', 'p919000012345').discountPaise).toBe(Math.round(55500 * pct / 100));
  });
  it('charges exactly ₹999 for two ₹555 frames', () => {
    const d = qtyTierDiscount([line('ypf_12x18', 55500, 2)], tiers, 'JUST4U', 'k').discountPaise;
    expect(111000 - d).toBe(99900);
  });
  it('gives two ₹444 frames 10% and three of them exactly ₹1000', () => {
    expect(qtyTierDiscount([line('ypf_8x12', 44400, 2)], tiers, 'JUST4U', 'k').discountPaise).toBe(8880);
    const three = qtyTierDiscount([line('ypf_8x12', 44400, 2), line('ypf_12x8', 44400)], tiers, 'JUST4U', 'k');
    expect(133200 - three.discountPaise).toBe(100000);
  });
  it('counts Vijay and Your Photo Frame together; extra frames get 10%', () => {
    expect(qtyTierDiscount([line('vijay_12x18', 66600), line('ypf_8x12', 44400)], tiers, 'JUST4U', 'k').discountPaise).toBe(11100);
    const four = qtyTierDiscount([line('ypf_8x12', 44400, 4)], tiers, 'JUST4U', 'k');
    expect(177600 - four.discountPaise).toBe(100000 + 39960);
  });
  it('ignores other products', () => {
    expect(qtyTierDiscount([line('c1', 59900, 1, 'collage')], tiers, 'JUST4U', 'k')).toEqual({ discountPaise: 0, frames: 0 });
  });
  it('shows tier wording, not the collage percent, on the tiered products', () => {
    const coupon: Coupon = { code: 'JUST4U', type: 'percent', value: 20, startsAt: new Date(0), endsAt: new Date(4e12), appliesTo: 'category', categoryIds: ['cat_collage'], excludedProductIds: ['ypf'], usedCount: 0, showOnProductPage: true, qtyTiers: tiers };
    expect(couponCoversProduct(coupon, { id: 'ypf', categoryId: 'cat_frames', couponsExcluded: true }, new Date())).toBe(true);
    expect(couponCoversProduct(coupon, { id: 'other', categoryId: 'cat_frames', couponsExcluded: true }, new Date())).toBe(false);
    expect(offerValueLabel(coupon, 'ypf')).toBe('5–8% off 1 frame, 10% off 2 or more');
    expect(offerValueLabel(coupon, 'collage1')).toBe('20% OFF');
    expect(qtyTierLabel(tiers)).toContain('10% off 2 or more');
  });
});
