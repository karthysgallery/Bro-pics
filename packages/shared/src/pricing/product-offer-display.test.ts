import { describe, it, expect } from 'vitest';
import { productOfferHeadline, bundleOfferCards, framesTowardCard, countdownParts } from './product-offer-display';

const tiers = {
  productIds: ['vijay', 'ypf'],
  singleMinPercent: 5,
  singleMaxPercent: 8,
  multiPercent: 10,
  bundles: [{ variantIds: ['ypf_8x12', 'ypf_12x8'], qty: 3, totalPaise: 100000 }],
};
const coupon = { type: 'percent' as const, value: 20, qtyTiers: tiers };

describe('productOfferHeadline', () => {
  it('shows the real maximum for the product, never the coupon-wide one', () => {
    expect(productOfferHeadline(coupon, 'vijay')).toEqual({ headline: 'UP TO 10% OFF', maxPercent: 10 });
    expect(productOfferHeadline(coupon, 'collage1')).toEqual({ headline: '20% OFF', maxPercent: 20 });
  });
  it('lets the admin maximum lower the figure but not raise it', () => {
    expect(productOfferHeadline({ ...coupon, advertisedMaxPercent: 15 }, 'collage1')).toEqual({ headline: 'UP TO 15% OFF', maxPercent: 15 });
    expect(productOfferHeadline({ ...coupon, advertisedMaxPercent: 50 }, 'collage1')).toEqual({ headline: '20% OFF', maxPercent: 20 });
  });
  it('handles flat and empty coupons', () => {
    expect(productOfferHeadline({ type: 'flat', value: 10000 }, 'x')?.headline).toBe('₹100 OFF');
    expect(productOfferHeadline({ type: 'free_ship', value: 0 }, 'x')).toBeNull();
  });
});

describe('bundleOfferCards', () => {
  const ypfVariants = [
    { id: 'ypf_8x12', sizeLabel: '8x12 in' },
    { id: 'ypf_12x8', sizeLabel: '12x8 in' },
    { id: 'ypf_12x18', sizeLabel: '12x18 in' },
  ];
  it('gives the 2-frame percent and the bundles covering this product', () => {
    expect(bundleOfferCards(coupon, 'ypf', ypfVariants)).toEqual([
      { frames: 2, value: '10% off every frame', sizesNote: null, variantIds: null },
      { frames: 3, value: '3 for ₹1,000', sizesNote: 'Sizes: 8x12 in, 12x8 in', variantIds: ['ypf_8x12', 'ypf_12x8'] },
    ]);
  });
  it('gives no 3-frame card where no bundle covers the product', () => {
    expect(bundleOfferCards(coupon, 'vijay', [{ id: 'v_12x18', sizeLabel: '12x18 in' }]).map((c) => c.frames)).toEqual([2]);
    expect(bundleOfferCards(coupon, 'collage1', [])).toEqual([]);
  });
});

describe('framesTowardCard', () => {
  it('counts the cart frames of the given sizes', () => {
    const cart = [
      { variantId: 'v_12x18', qty: 1 },
      { variantId: 'ypf_8x12', qty: 2 },
      { variantId: 'c1', qty: 4 },
    ];
    expect(framesTowardCard(['v_12x18', 'ypf_8x12', 'ypf_12x8'], cart)).toBe(3);
    expect(framesTowardCard(['ypf_8x12', 'ypf_12x8'], cart)).toBe(2);
  });
});

describe('countdownParts', () => {
  it('splits the time left and ends at zero', () => {
    expect(countdownParts(9 * 60_000 + 42_000)).toEqual({ days: 0, hours: '00', minutes: '09', seconds: '42' });
    expect(countdownParts(0)).toBeNull();
  });
});
