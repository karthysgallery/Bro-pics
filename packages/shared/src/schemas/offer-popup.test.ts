import { describe, expect, it } from 'vitest';
import { couponHeadline, couponMaxPercent, parseOfferPopupSettings } from './offer-popup';

const tiers = { productIds: ['v'], singleMinPercent: 5, singleMaxPercent: 8, multiPercent: 10 };

describe('offer popup wording comes from the coupon', () => {
  it('says UP TO only with the real top percent', () => {
    expect(couponHeadline({ type: 'percent', value: 20, qtyTiers: tiers })).toBe('UP TO 20% OFF');
    expect(couponMaxPercent({ type: 'percent', value: 20, qtyTiers: tiers })).toBe(20);
    expect(couponHeadline({ type: 'percent', value: 10 })).toBe('10% OFF');
    expect(couponHeadline({ type: 'percent', value: 0, qtyTiers: tiers })).toBe('UP TO 10% OFF');
    expect(couponHeadline({ type: 'flat', value: 10000 })).toBe('₹100 OFF');
    expect(couponHeadline({ type: 'free_ship', value: 0 })).toBeNull();
  });
  it('fills defaults and refuses bad settings', () => {
    const d = parseOfferPopupSettings(null);
    expect(d).toMatchObject({ enabled: false, couponCode: 'JUSTFORYOU', headline: 'Just for You!', frequencyHours: 24 });
    expect(parseOfferPopupSettings({ enabled: true, couponCode: 'justforyou' }).couponCode).toBe('JUSTFORYOU');
    expect(parseOfferPopupSettings({ enabled: true, ctaHref: 'https://evil.example' }).enabled).toBe(false);
    expect(parseOfferPopupSettings({ enabled: true, ctaHref: '//evil.example' }).enabled).toBe(false);
    expect(parseOfferPopupSettings({ enabled: true, ctaHref: '/offers/flat-50' }).enabled).toBe(true);
  });
});
