import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Coupon, CustomerOfferFacts } from '@bro-pics/shared';

let settings: Record<string, unknown> | null = null;
let coupon: Coupon | null = null;
let userId: string | null = null;
let facts: CustomerOfferFacts | null = null;
const docs: Record<string, Record<string, unknown>> = {
  'categories/cat_collage': { name: 'Collage Frames' },
  'products/v': { title: 'One Last Vijay Photo Frame' },
  'products/y': { title: 'Your Photo Frame' },
};

vi.mock('../../../../lib/firebase-admin', () => ({ getAdminApp: vi.fn(() => ({})) }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => ({
    collection: (name: string) => ({
      doc: (id: string) => ({
        get: async () => {
          if (name === 'offerConfig' && id === 'popup') return { exists: settings !== null, data: () => settings ?? undefined };
          const d = docs[`${name}/${id}`];
          return { exists: Boolean(d), data: () => d };
        },
      }),
    }),
  }),
}));
vi.mock('../../../../lib/coupon-lookup', () => ({ findCouponByCode: async () => coupon }));
vi.mock('../../../../lib/verify-id-token', () => ({ getUserIdFromAuthHeader: async () => userId }));
vi.mock('../../../../lib/customer-offer-facts', () => ({ loadCustomerOfferFacts: async () => facts }));

import { POST } from './route';
import { resetRateLimitState } from '../../../../lib/rate-limit';

const justForYou = (over: Partial<Coupon> = {}): Coupon => ({
  code: 'JUSTFORYOU',
  type: 'percent',
  value: 20,
  startsAt: new Date(Date.now() - 86_400_000),
  endsAt: new Date(Date.now() + 86_400_000),
  appliesTo: 'category',
  categoryIds: ['cat_collage'],
  usedCount: 0,
  isActive: true,
  firstOrderOnly: true,
  qtyTiers: { productIds: ['v', 'y'], singleMinPercent: 5, singleMaxPercent: 8, multiPercent: 10 },
  ...over,
});
const facts0 = (paidOrderCount: number): CustomerOfferFacts => ({ hasVerifiedPhone: true, customerKey: 'k', paidOrderCount, totalSpentPaise: 0, lastPaidAt: null, hasAbandonedCart: false, usesOf: () => 0 });
const call = async () => (await POST(new Request('https://example.com/api/offers/popup', { method: 'POST' }))).json();

describe('POST /api/offers/popup', () => {
  beforeEach(() => {
    resetRateLimitState();
    settings = { enabled: true, couponCode: 'JUSTFORYOU' };
    coupon = justForYou();
    userId = null;
    facts = null;
  });

  it('shows the popup with wording worked out from the coupon', async () => {
    const { popup } = await call();
    expect(popup).toMatchObject({ code: 'JUSTFORYOU', headline: 'Just for You!', offerHeadline: 'UP TO 20% OFF ON FRAMES', eligible: null });
    expect(popup.terms).toEqual([
      '20% off Collage Frames',
      'One Last Vijay & Your Photo Frame: 5–8% off 1 frame, 10% off 2 or more',
      'For your first order. One code per order.',
    ]);
  });

  it('shows nothing when switched off, or the coupon is missing, off, ended or used up', async () => {
    settings = { enabled: false };
    expect((await call()).popup).toBeNull();
    settings = { enabled: true };
    for (const c of [null, justForYou({ isActive: false }), justForYou({ endsAt: new Date(Date.now() - 1000) }), justForYou({ usageLimit: 3, usedCount: 3 }), justForYou({ assignedUserId: 'u9' })]) {
      coupon = c;
      expect((await call()).popup).toBeNull();
    }
  });

  it('never shows a first-order code to a returning customer', async () => {
    userId = 'u1';
    facts = facts0(1);
    expect((await call()).popup).toBeNull();
    facts = facts0(0);
    expect((await call()).popup.eligible).toBe(true);
  });
});
