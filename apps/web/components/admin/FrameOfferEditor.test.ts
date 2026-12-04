import { describe, it, expect } from 'vitest';
import { frameOfferFromCoupon, frameOfferToCoupon } from './FrameOfferEditor';

describe('FrameOfferEditor conversion', () => {
  it('opening and saving the live JUSTFORYOU rules changes nothing', () => {
    // Exactly as stored on JUSTFORYOU (Vijay + Your Photo Frame; 3 A4 frames for ₹1000).
    const live = {
      productIds: ['iSJ2smF9IpXzCmQjxZZM', 'rf7rEI7xA2dhZuIqxMo4'],
      singleMinPercent: 5,
      singleMaxPercent: 8,
      multiPercent: 10,
      bundles: [{ variantIds: ['rf7rEI7xA2dhZuIqxMo4_8x12_normal-frame-1-inch', 'rf7rEI7xA2dhZuIqxMo4_12x8_normal-frame-1-inch'], qty: 3, totalPaise: 100000 }],
    };
    const form = frameOfferFromCoupon(live)!;
    expect(form.bundles[0].totalRupees).toBe(1000);
    const saved = frameOfferToCoupon(form);
    expect(saved).toEqual(live);
  });

  it('no rules stays no rules, and rules without bundles save without a bundles field', () => {
    expect(frameOfferFromCoupon(undefined)).toBeNull();
    const saved = frameOfferToCoupon({ productIds: ['a'], singleMinPercent: 0, singleMaxPercent: 0, multiPercent: 10, bundles: [] });
    expect(saved).not.toHaveProperty('bundles');
  });

  it('rupees with paise convert exactly', () => {
    const saved = frameOfferToCoupon({ productIds: ['a'], singleMinPercent: 0, singleMaxPercent: 0, multiPercent: 10, bundles: [{ qty: 2, totalRupees: 999.9, variantIds: ['v'] }] });
    expect(saved.bundles?.[0].totalPaise).toBe(99990);
  });
});
