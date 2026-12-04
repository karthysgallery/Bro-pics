import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Coupon, CustomerOfferFacts } from '@bro-pics/shared';

const coupons: Coupon[] = [];
let product: Record<string, unknown> | null = null;
let userId: string | null = null;
let facts: CustomerOfferFacts | null = null;
const startWindow = vi.fn();

vi.mock('../../../../lib/firebase-admin', () => ({ getAdminApp: vi.fn(() => ({})) }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => ({
    collection: (name: string) => ({
      doc: (id: string) => ({
        get: async () =>
          name === 'products'
            ? { exists: product !== null, id, data: () => product }
            : { exists: false, id, data: () => undefined },
      }),
    }),
  }),
}));
vi.mock('../../../../lib/coupon-lookup', () => ({ listProductPageCoupons: async () => coupons }));
vi.mock('../../../../lib/verify-id-token', () => ({ getUserIdFromAuthHeader: async () => userId }));
vi.mock('../../../../lib/customer-offer-facts', () => ({ loadCustomerOfferFacts: async () => facts }));
vi.mock('../../../../lib/offer-windows', () => ({ startPersonalWindow: (...a: unknown[]) => startWindow(...a) }));

import { POST } from './route';
import { resetRateLimitState } from '../../../../lib/rate-limit';

const welcome = (over: Partial<Coupon> = {}): Coupon => ({
  code: 'WELCOME10',
  type: 'percent',
  value: 10,
  startsAt: new Date(Date.now() - 86_400_000),
  endsAt: new Date(Date.now() + 365 * 86_400_000),
  appliesTo: 'all',
  usedCount: 0,
  isActive: true,
  firstOrderOnly: true,
  showOnProductPage: true,
  ...over,
});
const factsFor = (paidOrderCount: number): CustomerOfferFacts => ({
  hasVerifiedPhone: true,
  customerKey: 'p919000012345',
  paidOrderCount,
  totalSpentPaise: 0,
  lastPaidAt: null,
  hasAbandonedCart: false,
  usesOf: () => 0,
});
const call = (productId = 'p1') =>
  POST(new Request('https://example.com/api/offers/product', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ productId }) }));

describe('POST /api/offers/product', () => {
  beforeEach(() => {
    resetRateLimitState();
    coupons.length = 0;
    product = { isActive: true, categoryId: 'c1' };
    userId = null;
    facts = null;
    startWindow.mockReset();
  });

  it('shows a guest the offer marked for product pages, never cached', async () => {
    coupons.push(welcome());
    const res = await call();
    expect(res.headers.get('Cache-Control')).toContain('no-store');
    const body = await res.json();
    expect(body.offer).toMatchObject({ code: 'WELCOME10', label: '10% OFF', firstOrderOnly: true, eligible: null, windowEndsAt: null });
  });

  it('shows nothing when no offer is marked, or the product is not on sale', async () => {
    coupons.push(welcome({ showOnProductPage: false }));
    expect((await (await call()).json()).offer).toBeNull();
    coupons.length = 0;
    coupons.push(welcome());
    product = { isActive: false };
    expect((await (await call()).json()).offer).toBeNull();
  });

  it('hides a first-order offer from a returning customer', async () => {
    coupons.push(welcome());
    userId = 'u1';
    facts = factsFor(2);
    expect((await (await call()).json()).offer).toBeNull();
  });

  it('starts and returns a new customer’s own saved window', async () => {
    coupons.push(welcome({ personalWindowMinutes: 10 }));
    userId = 'u1';
    facts = factsFor(0);
    const started = new Date(Date.now() - 2 * 60_000);
    startWindow.mockResolvedValue(started);
    const body = await (await call()).json();
    expect(startWindow).toHaveBeenCalledWith(expect.anything(), 'WELCOME10', 'p919000012345', expect.any(Date));
    expect(body.offer.eligible).toBe(true);
    expect(Date.parse(body.offer.windowEndsAt)).toBe(started.getTime() + 10 * 60_000);
  });

  it('hides the offer once the customer’s window is over', async () => {
    coupons.push(welcome({ personalWindowMinutes: 10 }));
    userId = 'u1';
    facts = factsFor(0);
    startWindow.mockResolvedValue(new Date(Date.now() - 11 * 60_000));
    expect((await (await call()).json()).offer).toBeNull();
  });

  it('rejects a malformed product id', async () => {
    expect((await call('../x')).status).toBe(400);
  });
});
