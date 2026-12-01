import { describe, expect, it } from 'vitest';
import { DEFAULT_OFFER_SEGMENT_SETTINGS, checkCustomerEligibility, parseOfferSegmentSettings, segmentsFor, type CustomerOfferFacts } from './offer-eligibility';

const now = new Date('2026-12-02T06:00:00Z');
const facts = (over: Partial<CustomerOfferFacts> = {}): CustomerOfferFacts => ({
  hasVerifiedPhone: true,
  paidOrderCount: 0,
  totalSpentPaise: 0,
  lastPaidAt: null,
  hasAbandonedCart: false,
  usesOf: () => 0,
  ...over,
});

describe('segmentsFor', () => {
  it('new vs returning, high value, inactive, abandoned cart', () => {
    expect(segmentsFor(facts(), DEFAULT_OFFER_SEGMENT_SETTINGS, now)).toEqual(['new_customer']);
    expect(segmentsFor(facts({ paidOrderCount: 2, totalSpentPaise: 500000, lastPaidAt: new Date('2026-06-01'), hasAbandonedCart: true }), DEFAULT_OFFER_SEGMENT_SETTINGS, now)).toEqual(['returning', 'high_value', 'inactive', 'abandoned_cart']);
    expect(segmentsFor(facts({ paidOrderCount: 1, totalSpentPaise: 50000, lastPaidAt: new Date('2026-11-30') }), DEFAULT_OFFER_SEGMENT_SETTINGS, now)).toEqual(['returning']);
  });
  it('settings are read safely', () => {
    expect(parseOfferSegmentSettings({ highValueMinPaise: -1, inactiveDays: 2 })).toEqual(DEFAULT_OFFER_SEGMENT_SETTINGS);
    expect(parseOfferSegmentSettings({ highValueMinPaise: 100000, inactiveDays: 30 })).toEqual({ highValueMinPaise: 100000, inactiveDays: 30 });
  });
});

describe('checkCustomerEligibility', () => {
  const s = DEFAULT_OFFER_SEGMENT_SETTINGS;
  it('plain coupons need no customer facts', () => {
    expect(checkCustomerEligibility({ code: 'X' }, null, s, now)).toEqual({ ok: true });
  });
  it('first order / groups / limits need a verified number', () => {
    expect(checkCustomerEligibility({ code: 'X', firstOrderOnly: true }, null, s, now)).toEqual({ ok: false, reason: 'phone_required' });
    expect(checkCustomerEligibility({ code: 'X', segments: ['returning'] }, facts({ hasVerifiedPhone: false }), s, now)).toEqual({ ok: false, reason: 'phone_required' });
  });
  it('first order only', () => {
    expect(checkCustomerEligibility({ code: 'X', firstOrderOnly: true }, facts(), s, now)).toEqual({ ok: true });
    expect(checkCustomerEligibility({ code: 'X', firstOrderOnly: true }, facts({ paidOrderCount: 1 }), s, now)).toEqual({ ok: false, reason: 'first_order_only' });
  });
  it('per-customer limit counts uses across the number', () => {
    expect(checkCustomerEligibility({ code: 'X', perUserLimit: 2 }, facts({ usesOf: () => 2 }), s, now)).toEqual({ ok: false, reason: 'per_user_limit_reached' });
    expect(checkCustomerEligibility({ code: 'X', perUserLimit: 2 }, facts({ usesOf: () => 1 }), s, now)).toEqual({ ok: true });
  });
  it('groups: any one matching group is enough', () => {
    expect(checkCustomerEligibility({ code: 'X', segments: ['returning', 'abandoned_cart'] }, facts({ hasAbandonedCart: true }), s, now)).toEqual({ ok: true });
    expect(checkCustomerEligibility({ code: 'X', segments: ['high_value'] }, facts({ paidOrderCount: 1, totalSpentPaise: 1000 }), s, now)).toEqual({ ok: false, reason: 'not_for_you' });
  });
});
