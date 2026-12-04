import { describe, expect, it } from 'vitest';
import type { Coupon } from '../schemas/coupon';
import {
  couponCoversProduct,
  realSavingPercent,
  formatTimeLeft,
  lowStockInfo,
  offerValueLabel,
  pickProductPageOffer,
  productRibbons,
  titleBadge,
} from './product-page-signals';

const now = new Date('2026-12-04T10:00:00Z');
const coupon = (over: Partial<Coupon> = {}): Coupon => ({
  code: 'WELCOME10',
  type: 'percent',
  value: 10,
  startsAt: new Date('2026-12-01T00:00:00Z'),
  endsAt: new Date('2027-12-01T00:00:00Z'),
  appliesTo: 'all',
  usedCount: 0,
  showOnProductPage: true,
  firstOrderOnly: true,
  ...over,
});
const product = { id: 'p1', categoryId: 'c1' };

describe('couponCoversProduct', () => {
  it('shows a public running coupon marked for product pages', () => {
    expect(couponCoversProduct(coupon(), product, now)).toBe(true);
  });
  it('never shows one the admin did not mark', () => {
    expect(couponCoversProduct(coupon({ showOnProductPage: undefined }), product, now)).toBe(false);
  });
  it('hides inactive, personal, not started, ended and used-up coupons', () => {
    expect(couponCoversProduct(coupon({ isActive: false }), product, now)).toBe(false);
    expect(couponCoversProduct(coupon({ assignedUserId: 'u1' }), product, now)).toBe(false);
    expect(couponCoversProduct(coupon({ startsAt: new Date('2026-12-05T00:00:00Z') }), product, now)).toBe(false);
    expect(couponCoversProduct(coupon({ endsAt: now }), product, now)).toBe(false);
    expect(couponCoversProduct(coupon({ usageLimit: 5, usedCount: 5 }), product, now)).toBe(false);
  });
  it('follows the coupon scope, exclusions and the product opt-out', () => {
    expect(couponCoversProduct(coupon({ appliesTo: 'product', productIds: ['p2'] }), product, now)).toBe(false);
    expect(couponCoversProduct(coupon({ appliesTo: 'product', productIds: ['p1'] }), product, now)).toBe(true);
    expect(couponCoversProduct(coupon({ appliesTo: 'category', categoryIds: ['c1'] }), product, now)).toBe(true);
    expect(couponCoversProduct(coupon({ excludedProductIds: ['p1'] }), product, now)).toBe(false);
    expect(couponCoversProduct(coupon(), { ...product, couponsExcluded: true }, now)).toBe(false);
  });
});

describe('pickProductPageOffer', () => {
  it('picks the biggest percent offer', () => {
    const best = pickProductPageOffer([coupon({ code: 'A', value: 5 }), coupon({ code: 'B', value: 15 }), coupon({ code: 'C', type: 'flat', value: 50000 })], product, now);
    expect(best?.code).toBe('B');
  });
  it('returns null when nothing applies', () => {
    expect(pickProductPageOffer([coupon({ showOnProductPage: false })], product, now)).toBeNull();
  });
});

describe('offerValueLabel', () => {
  it('formats percent and flat values', () => {
    expect(offerValueLabel({ type: 'percent', value: 10 })).toBe('10% OFF');
    expect(offerValueLabel({ type: 'flat', value: 10000 })).toBe('₹100 OFF');
  });
});

describe('lowStockInfo', () => {
  it('is hidden for made-to-order variants', () => {
    expect(lowStockInfo({ stockQty: 3 })).toBeNull();
    expect(lowStockInfo({ trackStock: false, stockQty: 3 })).toBeNull();
  });
  it('shows the real count only while low', () => {
    expect(lowStockInfo({ trackStock: true, stockQty: 3, stockStatus: 'in_stock' })).toEqual({ left: 3, fill: 0.3 });
    expect(lowStockInfo({ trackStock: true, stockQty: 11 })).toBeNull();
    expect(lowStockInfo({ trackStock: true, stockQty: 0 })).toBeNull();
    expect(lowStockInfo({ trackStock: true, stockQty: 2, stockStatus: 'out_of_stock' })).toBeNull();
  });
});

describe('realSavingPercent and ribbons', () => {
  it('rounds the real saving down', () => {
    expect(realSavingPercent(55500, 100000)).toBe(44);
    expect(realSavingPercent(50000, 100000)).toBe(50);
    expect(realSavingPercent(100000, 100000)).toBe(0);
    expect(realSavingPercent(100000, undefined)).toBe(0);
  });
  it('replaces a typed-in percentage with the real one', () => {
    expect(productRibbons({ badges: ['Flat 50% OFF'], isBestseller: false, price: 55500, compareAtPrice: 100000 })).toEqual([{ kind: 'discount', label: '44% OFF' }]);
    expect(titleBadge(['Flat 50% OFF'])).toBeNull();
    expect(titleBadge(['Ready to hang'])).toBe('Ready to hang');
  });
  it('shows Bestseller from sales or the admin badge, at most two ribbons', () => {
    expect(productRibbons({ badges: [], isBestseller: true, price: 100, compareAtPrice: null })).toEqual([{ kind: 'bestseller', label: 'Bestseller' }]);
    expect(productRibbons({ badges: ['Bestseller', 'Most loved size', 'Limited offer'], isBestseller: false, price: 50000, compareAtPrice: 100000 }).map((r) => r.label)).toEqual(['Bestseller', '50% OFF']);
    expect(productRibbons({ badges: [], isBestseller: false, price: 100, compareAtPrice: null })).toEqual([]);
  });
});

describe('formatTimeLeft', () => {
  it('formats a clock and stops at zero', () => {
    expect(formatTimeLeft(10 * 60_000)).toBe('10:00');
    expect(formatTimeLeft(3 * 3600_000 + 9 * 60_000 + 58_000)).toBe('03:09:58');
    expect(formatTimeLeft(2 * 86_400_000 + 1000)).toBe('2d 00:00:01');
    expect(formatTimeLeft(0)).toBeNull();
    expect(formatTimeLeft(-5)).toBeNull();
  });
});
