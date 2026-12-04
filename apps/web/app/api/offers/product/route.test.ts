import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Coupon, CustomerOfferFacts } from '@bro-pics/shared';

const coupons: Coupon[] = [];
let product: Record<string, unknown> | null = null;
let userId: string | null = null;
let facts: CustomerOfferFacts | null = null;
const startWindow = vi.fn();
const startDevice = vi.fn();
const variantsOf: Record<string, Array<{ id: string; sizeLabel: string }>> = {};

vi.mock('../../../../lib/firebase-admin', () => ({ getAdminApp: vi.fn(() => ({})) }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => ({
    collection: (name: string) => ({
      doc: (id: string) => ({
        collection: () => ({
          where: () => ({ get: async () => ({ docs: (variantsOf[id] ?? []).map((v) => ({ id: v.id, data: () => ({ sizeLabel: v.sizeLabel, isActive: true }) })) }) }),
        }),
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
vi.mock('../../../../lib/offer-windows', () => ({
  // Same rule as the real one (that module is server-only, so it is not imported here).
  parseOfferDeviceId: (raw: unknown) => (typeof raw === 'string' && /^[A-Za-z0-9-]{16,64}$/.test(raw) ? raw : null),
  startPersonalWindow: (...a: unknown[]) => startWindow(...a),
  startDeviceWindow: (...a: unknown[]) => startDevice(...a),
}));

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
const DEVICE = 'a1b2c3d4-e5f6-4789-abcd-0123456789ab';
const call = (productId = 'p1', deviceId?: string) =>
  POST(new Request('https://example.com/api/offers/product', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ productId, ...(deviceId && { deviceId }) }) }));
const tiered = (over: Partial<Coupon> = {}) =>
  welcome({
    code: 'JUSTFORYOU',
    value: 20,
    qtyTiers: { productIds: ['p1', 'p2'], singleMinPercent: 5, singleMaxPercent: 8, multiPercent: 10, bundles: [{ qty: 3, totalPaise: 100000, variantIds: ['p1-a4'] }] },
    ...over,
  });

describe('POST /api/offers/product', () => {
  beforeEach(() => {
    resetRateLimitState();
    coupons.length = 0;
    product = { isActive: true, categoryId: 'c1' };
    userId = null;
    facts = null;
    startWindow.mockReset();
    startDevice.mockReset();
    for (const k of Object.keys(variantsOf)) delete variantsOf[k];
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
    expect(startWindow).toHaveBeenCalledWith(expect.anything(), 'WELCOME10', 'p919000012345', expect.any(Date), null);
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

  it('gives a visitor this browser’s own saved window, and no clock without a browser id', async () => {
    coupons.push(welcome({ personalWindowMinutes: 10 }));
    const started = new Date(Date.now() - 60_000);
    startDevice.mockResolvedValue(started);
    const body = await (await call('p1', DEVICE)).json();
    expect(startDevice).toHaveBeenCalledWith(expect.anything(), 'WELCOME10', DEVICE, expect.any(Date));
    expect(Date.parse(body.offer.windowEndsAt)).toBe(started.getTime() + 10 * 60_000);
    startDevice.mockReset();
    const noId = await (await call('p1')).json();
    expect(startDevice).not.toHaveBeenCalled();
    expect(noId.offer.windowEndsAt).toBeNull();
  });

  it('hides the offer from a visitor whose window is over', async () => {
    coupons.push(welcome({ personalWindowMinutes: 10 }));
    startDevice.mockResolvedValue(new Date(Date.now() - 11 * 60_000));
    expect((await (await call('p1', DEVICE)).json()).offer).toBeNull();
  });

  it('passes the browser id to a signed-in customer’s window so an earlier visitor clock carries over', async () => {
    coupons.push(welcome({ personalWindowMinutes: 10 }));
    userId = 'u1';
    facts = factsFor(0);
    startWindow.mockResolvedValue(new Date());
    await call('p1', DEVICE);
    expect(startWindow).toHaveBeenCalledWith(expect.anything(), 'WELCOME10', 'p919000012345', expect.any(Date), DEVICE);
    expect(startDevice).not.toHaveBeenCalled();
  });

  it('a frame-count product gets an honest UP TO headline and its Buy more cards with the sizes that count', async () => {
    coupons.push(tiered());
    variantsOf.p1 = [{ id: 'p1-a4', sizeLabel: '8x12 in' }, { id: 'p1-a3', sizeLabel: '12x18 in' }];
    variantsOf.p2 = [{ id: 'p2-a4', sizeLabel: '8x12 in' }];
    const body = await (await call('p1')).json();
    expect(body.offer.headline).toBe('UP TO 10% OFF');
    expect(body.offer.bundles).toEqual([
      expect.objectContaining({ frames: 2, value: '10% off every frame', variantIds: ['p1-a4', 'p1-a3', 'p2-a4'] }),
      expect.objectContaining({ frames: 3, value: '3 for ₹1,000', variantIds: ['p1-a4'] }),
    ]);
  });

  it('a product outside the frame-count rule gets the coupon value and no cards', async () => {
    coupons.push(tiered());
    const body = await (await call('p9')).json();
    expect(body.offer.headline).toBe('20% OFF');
    expect(body.offer.bundles).toEqual([]);
  });

  it('rejects a malformed product id', async () => {
    expect((await call('../x')).status).toBe(400);
  });
});
