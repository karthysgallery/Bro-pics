import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const mockFindVariantById = vi.fn();
vi.mock('./variant-lookup', () => ({ findVariantById: (...a: unknown[]) => mockFindVariantById(...a) }));
const mockFindCouponByCode = vi.fn();
const mockAutoCoupons = vi.fn(async () => [] as unknown[]);
vi.mock('./coupon-lookup', () => ({ findCouponByCode: (...a: unknown[]) => mockFindCouponByCode(...a), listAutoApplyCoupons: () => mockAutoCoupons() }));
const mockFacts = vi.fn(async () => ({ hasVerifiedPhone: true, paidOrderCount: 0, totalSpentPaise: 0, lastPaidAt: null as Date | null, hasAbandonedCart: false, usesOf: (_code: string) => 0 }) as unknown);
vi.mock('./customer-offer-facts', () => ({ loadCustomerOfferFacts: () => mockFacts() }));
const mockShipping = vi.fn();
const mockGst = vi.fn();
vi.mock('./firestore-settings', () => ({ getShippingSettings: () => mockShipping(), getGstSettings: () => mockGst() }));

const mockPaidUses = vi.fn();
const ordersQuery: { where: ReturnType<typeof vi.fn>; get: () => unknown } = { where: vi.fn(), get: () => mockPaidUses() };
ordersQuery.where.mockReturnValue(ordersQuery);
const mockProduct = vi.fn();
const mockRules = vi.fn(() => ({ docs: [] as Array<{ id: string; data: () => unknown }> }));
const windows = new Map<string, Record<string, unknown>>();
const db = {
  collection: (name: string) =>
    name === 'orders'
      ? ordersQuery
      : name === 'shippingRules'
        ? { get: () => mockRules(), limit: () => ({ get: () => mockRules() }) }
        : name === 'offerWindows'
          ? { doc: (id: string) => ({ id, get: async () => ({ exists: windows.has(id), data: () => windows.get(id) }) }) }
          : { doc: (id: string) => ({ get: () => mockProduct(name, id) ?? { exists: false } }) },
  runTransaction: async <T,>(fn: (tx: unknown) => Promise<T>) =>
    fn({ get: (ref: { get: () => Promise<unknown> }) => ref.get(), set: (ref: { id: string }, v: Record<string, unknown>) => void windows.set(ref.id, v) }),
} as never;

import { computeOrderPricing } from './order-pricing';
import { DEFAULT_STATE_SHIPPING } from '@bro-pics/shared';

const TN = { state: 'Tamil Nadu', pincode: '626125' };
const KL = { state: 'Kerala', pincode: '682001' };

const variant = (over: Record<string, unknown> = {}) => ({
  id: 'v1', productId: 'p1', sku: 'S', sizeLabel: '8x12', frameColour: 'Black', material: 'Wood',
  widthIn: 8, heightIn: 12, price: 100000, stockStatus: 'in_stock', isActive: true, ...over,
});
const cart = [{ variantId: 'v1', personalizationId: 'pz1', title: 'Frame', qty: 2 }];
const run = (over: Record<string, unknown> = {}) =>
  computeOrderPricing(db, { userId: 'u1', cartItems: cart, couponCode: null, deliveryMethod: 'standard', address: TN, ...over } as never);

describe('computeOrderPricing', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    ordersQuery.where.mockReturnValue(ordersQuery);
    mockFindVariantById.mockResolvedValue(variant());
    mockShipping.mockResolvedValue({ ...DEFAULT_STATE_SHIPPING, stateCharges: { Kerala: 8000 } });
    mockGst.mockResolvedValue({ gstEnabled: false, taxRate: 0 });
    mockPaidUses.mockReturnValue({ size: 0 });
  });

  it('derives price from the catalogue, never from the cart, and always satisfies total = subtotal - discount + shipping', async () => {
    const result = await run();
    expect(result.subtotal).toBe(200000);
    expect(result.total).toBe(result.subtotal - result.discount + result.shipping);
    expect(result.shipping).toBe(0); // Tamil Nadu is free
  });

  it('prices shipping from the address the server holds: Tamil Nadu free, other states by their own charge, any order size', async () => {
    mockFindVariantById.mockResolvedValue(variant({ price: 50000 }));
    const one = [{ ...cart[0], qty: 1 }];
    const tn = await run({ cartItems: one });
    expect(tn.shipping).toBe(0);
    expect(tn.shippingBasis).toBe('home_state_free');
    expect((await run({ cartItems: one, address: KL })).shipping).toBe(8000);
    mockFindVariantById.mockResolvedValue(variant({ price: 5000000 }));
    expect((await run({ cartItems: one, address: KL })).shipping).toBe(8000); // a big order is not free outside Tamil Nadu
  });

  it('never prices shipping as free when it cannot be determined', async () => {
    for (const address of [null, { state: 'Tamil Nadu', pincode: '682001' }, { state: 'Maharashtra', pincode: '400001' }, { state: 'Kerala', pincode: 'abc' }]) {
      const r = await run({ address });
      expect(r.shippingFailure).toBeTruthy();
      expect(r.total).toBeGreaterThanOrEqual(r.subtotal - r.discount);
    }
  });

  it('uses the shop PIN directory when it has the PIN: a PIN recorded as Puducherry cannot be claimed as Tamil Nadu', async () => {
    mockProduct.mockImplementation((name: string) =>
      name === 'shippingServiceability' ? { exists: true, data: () => ({ state: 'Puducherry' }) } : { exists: false }
    );
    const r = await run({ address: { state: 'Tamil Nadu', pincode: '605001' } });
    expect(r.shippingFailure).toBe('state_pincode_mismatch');
    mockProduct.mockReset();
  });

  it('flags a shared-prefix Tamil Nadu PIN that the directory has not confirmed', async () => {
    const r = await run({ address: { state: 'Tamil Nadu', pincode: '605001' } });
    expect(r.shipping).toBe(0);
    expect(r.shippingPin).toEqual({ verified: false, ambiguous: true });
  });

  it('express is refused unless the owner enabled it', async () => {
    expect((await run({ deliveryMethod: 'express' })).shippingFailure).toBeTruthy();
    mockShipping.mockResolvedValue({ ...DEFAULT_STATE_SHIPPING, expressEnabled: true, expressCharge: 15000 });
    expect((await run({ deliveryMethod: 'express' })).shipping).toBe(15000);
  });

  it('applies a percent coupon and reports it applied', async () => {
    mockFindCouponByCode.mockResolvedValue({ code: 'TEN', type: 'percent', value: 10, appliesTo: 'all', usedCount: 0, startsAt: new Date('2020-01-01'), endsAt: new Date('2030-01-01') });
    const result = await run({ couponCode: 'TEN' });
    expect(result.discount).toBe(20000);
    expect(result.coupon).toEqual({ requested: true, applied: true, code: 'TEN', freeShipping: false });
    expect(result.total).toBe(180000);
  });

  it('zeroes shipping (not the discount) for a free_ship coupon', async () => {
    mockFindVariantById.mockResolvedValue(variant({ price: 50000 }));
    mockFindCouponByCode.mockResolvedValue({ code: 'SHIP', type: 'free_ship', value: 0, appliesTo: 'all', usedCount: 0, startsAt: new Date('2020-01-01'), endsAt: new Date('2030-01-01') });
    const result = await run({ cartItems: [{ ...cart[0], qty: 1 }], couponCode: 'SHIP' });
    expect(result.shipping).toBe(0);
    expect(result.discount).toBe(0);
    expect(result.coupon).toMatchObject({ applied: true, freeShipping: true });
  });

  it('counts only PAID prior uses toward the per-user limit', async () => {
    mockFindCouponByCode.mockResolvedValue({ code: 'ONCE', type: 'percent', value: 10, appliesTo: 'all', usedCount: 0, perUserLimit: 1, startsAt: new Date('2020-01-01'), endsAt: new Date('2030-01-01') });
    expect((await run({ couponCode: 'ONCE' })).coupon).toMatchObject({ applied: true });
    // One paid use on ANY account with the same WhatsApp number uses it up.
    mockFacts.mockResolvedValueOnce({ hasVerifiedPhone: true, paidOrderCount: 1, totalSpentPaise: 0, lastPaidAt: null, hasAbandonedCart: false, usesOf: (code: string) => (code === 'ONCE' ? 1 : 0) });
    expect((await run({ couponCode: 'ONCE' })).coupon).toEqual({ requested: true, applied: false, reason: 'per_user_limit_reached' });
  });

  describe('offer engine', () => {
    const live = { startsAt: new Date('2020-01-01'), endsAt: new Date('2030-01-01'), usedCount: 0, appliesTo: 'all' };
    const facts = (over: Record<string, unknown> = {}) => ({ hasVerifiedPhone: true, paidOrderCount: 0, totalSpentPaise: 0, lastPaidAt: null, hasAbandonedCart: false, usesOf: () => 0, ...over });

    it('first-order offer: a new number gets it; a number with a paid order (any account) does not; no number cannot', async () => {
      mockFindCouponByCode.mockResolvedValue({ code: 'FIRST10', type: 'percent', value: 10, firstOrderOnly: true, ...live });
      expect((await run({ couponCode: 'FIRST10' })).discount).toBe(20000);
      mockFacts.mockResolvedValueOnce(facts({ paidOrderCount: 1 }));
      expect((await run({ couponCode: 'FIRST10' })).coupon).toMatchObject({ applied: false, reason: 'first_order_only' });
      mockFacts.mockResolvedValueOnce(null);
      expect((await run({ couponCode: 'FIRST10' })).coupon).toMatchObject({ applied: false, reason: 'phone_required' });
    });

    it('customer groups: a returning-customer offer is refused to a new customer', async () => {
      mockFindCouponByCode.mockResolvedValue({ code: 'LOYAL', type: 'flat', value: 5000, segments: ['returning'], ...live });
      expect((await run({ couponCode: 'LOYAL' })).coupon).toMatchObject({ applied: false, reason: 'not_for_you' });
      mockFacts.mockResolvedValueOnce(facts({ paidOrderCount: 2, totalSpentPaise: 100000 }));
      expect((await run({ couponCode: 'LOYAL' })).discount).toBe(5000);
    });

    it('automatic offers: the best eligible one is applied without a code, with its real end time; ineligible ones are skipped', async () => {
      mockAutoCoupons.mockResolvedValue([
        { code: 'AUTO5', name: 'Festive 5%', type: 'percent', value: 5, autoApply: true, ...live },
        { code: 'AUTO15', name: 'First order 15%', type: 'percent', value: 15, autoApply: true, firstOrderOnly: true, ...live },
      ]);
      const r = await run();
      expect(r.discount).toBe(30000);
      expect(r.coupon).toEqual({ requested: true, applied: true, code: 'AUTO15', freeShipping: false, auto: true, name: 'First order 15%', endsAt: '2030-01-01T00:00:00.000Z' });
      mockFacts.mockResolvedValueOnce(facts({ paidOrderCount: 3 }));
      expect((await run()).coupon).toMatchObject({ code: 'AUTO5', auto: true });
      mockAutoCoupons.mockResolvedValue([]);
    });

    it('a coupon that saves nothing on this cart is refused, not recorded', async () => {
      mockFindCouponByCode.mockResolvedValue({ code: 'OTHER', type: 'percent', value: 10, ...live, appliesTo: 'product', productIds: ['nope'] });
      expect((await run({ couponCode: 'OTHER' })).coupon).toMatchObject({ applied: false, reason: 'nothing_eligible' });
    });

    it('frame-count pricing: tiered frames get their own rule, collage frames the normal percent, other codes stay blocked', async () => {
      const tiers = { productIds: ['ypf'], singleMinPercent: 5, singleMaxPercent: 8, multiPercent: 10, bundles: [{ variantIds: ['ypf_a4'], qty: 3, totalPaise: 100000 }] };
      const just4u = { code: 'JUST4U', type: 'percent', value: 20, firstOrderOnly: true, ...live, appliesTo: 'category', categoryIds: ['cat_collage'], excludedProductIds: ['ypf'], qtyTiers: tiers };
      mockFacts.mockResolvedValue(facts({ customerKey: 'p919000012345' }));
      mockFindVariantById.mockImplementation(async (...args: unknown[]) => {
        const id = args.find((a) => typeof a === 'string' && /^(ypf_|col)/.test(a)) as string;
        return id.startsWith('ypf_a4') ? variant({ id, productId: 'ypf', price: 44400 }) : id.startsWith('ypf_a3') ? variant({ id, productId: 'ypf', price: 55500 }) : variant({ id, productId: 'col', price: 59900 });
      });
      mockProduct.mockImplementation((name: string, id: string) => (name === 'products' ? { exists: true, id, data: () => (id === 'ypf' ? { categoryId: 'cat_frames', couponsExcluded: true } : { categoryId: 'cat_collage' }) } : { exists: false }));
      const item = (variantId: string, qty: number) => ({ variantId, personalizationId: `pz-${variantId}`, title: 'F', qty });
      mockFindCouponByCode.mockResolvedValue(just4u);
      expect((await run({ couponCode: 'JUST4U', cartItems: [item('ypf_a3', 2)] })).subtotal - 0).toBe(111000);
      expect((await run({ couponCode: 'JUST4U', cartItems: [item('ypf_a3', 2)] })).discount).toBe(11100);
      expect((await run({ couponCode: 'JUST4U', cartItems: [item('ypf_a4', 3)] })).discount).toBe(33200);
      const one = (await run({ couponCode: 'JUST4U', cartItems: [item('ypf_a4', 1)] })).discount;
      expect([2220, 2664, 3108, 3552]).toContain(one);
      expect((await run({ couponCode: 'JUST4U', cartItems: [item('ypf_a4', 1)] })).discount).toBe(one);
      // Mixed: 20% on the collage frame plus the one-frame percent on the photo frame, as one coupon.
      expect((await run({ couponCode: 'JUST4U', cartItems: [item('col1', 1), item('ypf_a4', 1)] })).discount).toBe(11980 + one);
      // The checkout breakdown: the frame-count part and the collage coupon part are split, the reference price
      // (Admin's compareAtPrice on the A3 size) is counted once, and original − savings is exactly what is charged.
      const mixed = await run({ couponCode: 'JUST4U', cartItems: [item('col1', 1), item('ypf_a3', 2)] });
      expect(mixed.discount).toBe(11980 + 11100);
      expect(mixed.savings).toMatchObject({ frameOfferDiscount: 11100, frameOfferFrames: 2, couponDiscount: 11980, priceSavings: 0 });
      mockFindVariantById.mockImplementation(async (...args: unknown[]) => {
        const id = args.find((a) => typeof a === 'string' && /^(ypf_|col)/.test(a)) as string;
        return id.startsWith('ypf_a4') ? variant({ id, productId: 'ypf', price: 44400 }) : id.startsWith('ypf_a3') ? variant({ id, productId: 'ypf', price: 55500, compareAtPrice: 100000 }) : variant({ id, productId: 'col', price: 59900 });
      });
      const withRef = await run({ couponCode: 'JUST4U', cartItems: [item('col1', 1), item('ypf_a3', 2)] });
      expect(withRef.savings).toMatchObject({ priceSavings: 89000, frameOfferDiscount: 11100, couponDiscount: 11980, totalSavings: 89000 + 23080 });
      expect(withRef.savings.originalTotal - withRef.savings.totalSavings).toBe(withRef.subtotal - withRef.discount);
      expect(withRef.total).toBe(withRef.subtotal - withRef.discount + withRef.shipping);
      mockFacts.mockResolvedValueOnce(facts({ customerKey: 'p919000012345', paidOrderCount: 1 }));
      expect((await run({ couponCode: 'JUST4U', cartItems: [item('ypf_a4', 1)] })).coupon).toMatchObject({ applied: false, reason: 'first_order_only' });
      mockFindCouponByCode.mockResolvedValue({ code: 'NEW10', type: 'percent', value: 10, ...live });
      expect((await run({ couponCode: 'NEW10', cartItems: [item('ypf_a4', 2)] })).coupon).toMatchObject({ applied: false, reason: 'nothing_eligible' });
      mockProduct.mockReset();
      mockFacts.mockReset();
      mockFacts.mockImplementation(async () => facts());
      mockFindVariantById.mockReset();
      mockFindVariantById.mockResolvedValue(variant());
    });

    it('excluded products are never discounted', async () => {
      mockFindCouponByCode.mockResolvedValue({ code: 'ALLBUT', type: 'percent', value: 10, excludedProductIds: ['p1'], ...live });
      expect((await run({ couponCode: 'ALLBUT' })).coupon).toMatchObject({ applied: false, reason: 'nothing_eligible' });
    });
  });

  it('reports an unknown coupon without touching the totals', async () => {
    mockFindCouponByCode.mockResolvedValue(null);
    const result = await run({ couponCode: 'NOPE' });
    expect(result.coupon).toEqual({ requested: true, applied: false, reason: 'unknown_coupon' });
    expect(result.discount).toBe(0);
  });

  it('returns the unavailable lines and zero totals when an item cannot be bought', async () => {
    mockFindVariantById.mockResolvedValue(variant({ stockStatus: 'out_of_stock' }));
    const result = await run();
    expect(result.unavailable).toEqual([{ variantId: 'v1', reason: 'out_of_stock' }]);
    expect(result.total).toBe(0);
  });

  it('adds a GST line as a SPLIT of the inclusive total, never on top of it', async () => {
    mockGst.mockResolvedValue({ gstEnabled: true, taxRate: 18, gstin: '33ABCDE1234F1Z5' });
    const result = await run();
    expect(result.total).toBe(200000); // unchanged by GST
    expect(result.taxLines).toEqual([{ gstin: '33ABCDE1234F1Z5', rate: 18, amount: 30508 }]);
  });

  describe('free-shipping products', () => {
    it('ships free to any state when every frame in the order is a free-shipping product', async () => {
      mockProduct.mockImplementation((name: string) => (name === 'products' ? { exists: true, data: () => ({ freeShipping: true }) } : { exists: false }));
      const r = await run({ address: KL });
      expect(r.shipping).toBe(0);
      expect(r.shippingBasis).toBe('product_free');
      expect(r.total).toBe(r.subtotal - r.discount);
      mockProduct.mockReset();
    });
    it('charges normally when a frame without free shipping is in the order, or the product is not marked', async () => {
      mockFindVariantById.mockImplementation(async (...args: unknown[]) => { const id = args.find((a) => a === 'v1' || a === 'v2') as string; return variant({ id, productId: id === 'v2' ? 'p2' : 'p1' }); });
      mockProduct.mockImplementation((name: string, id: string) => (name === 'products' ? { exists: true, data: () => ({ freeShipping: id === 'p1' }) } : { exists: false }));
      const mixed = await run({ address: KL, cartItems: [cart[0], { variantId: 'v2', personalizationId: 'pz2', title: 'Other', qty: 1 }] });
      expect(mixed.shipping).toBe(8000);
      mockProduct.mockImplementation(() => ({ exists: true, data: () => ({}) }));
      expect((await run({ address: KL })).shipping).toBe(8000);
      mockProduct.mockReset();
    });
    it('never hides a shipping charge that could not be worked out', async () => {
      mockProduct.mockImplementation((name: string) => (name === 'products' ? { exists: true, data: () => ({ freeShipping: true }) } : { exists: false }));
      const r = await run({ address: { state: 'Maharashtra', pincode: '400001' } });
      expect(r.shippingFailure).toBeTruthy();
      mockProduct.mockReset();
    });
  });

  describe('glitter finish', () => {
    const glitterCart = [{ variantId: 'v1', personalizationId: 'pz1', title: 'Frame', qty: 1, finish: 'glitter' }];
    it('charges the product\'s own glitter extra on top of the size price, read from the product — not from the cart', async () => {
      mockProduct.mockReturnValue({ exists: true, data: () => ({ isActive: true, glitter: { enabled: true, extraPrice: 10000 } }) });
      const result = await run({ cartItems: [{ ...glitterCart[0], finishExtra: 5 }] });
      expect(result.unavailable).toEqual([]);
      expect(result.priced[0]).toMatchObject({ unitPrice: 110000, finish: 'glitter', finishExtra: 10000 });
      expect(result.subtotal).toBe(110000);
      expect(result.total).toBe(result.subtotal - result.discount + result.shipping);
    });
    it('makes the line unavailable when the product has glitter off, was unpublished, or is gone', async () => {
      for (const doc of [
        { exists: true, data: () => ({ isActive: true, glitter: { enabled: false, extraPrice: 10000 } }) },
        { exists: true, data: () => ({ isActive: true }) },
        { exists: true, data: () => ({ isActive: false, glitter: { enabled: true, extraPrice: 10000 } }) },
        { exists: false },
      ]) {
        mockProduct.mockReturnValue(doc);
        const result = await run({ cartItems: glitterCart });
        expect(result.unavailable).toEqual([{ variantId: 'v1', reason: 'finish_unavailable' }]);
        expect(result.total).toBe(0);
      }
    });
  });

  describe('admin delivery rules', () => {
    const ruleDoc = (id: string, data: Record<string, unknown>) => ({ id, data: () => ({ name: id, enabled: true, priority: 10, charge: 0, ...data }) });
    const rulesOn = (docs: ReturnType<typeof ruleDoc>[], mode = 'highest') => {
      mockProduct.mockImplementation((name: string, id: string) => {
        if (name === 'shippingRuleConfig') return { exists: true, data: () => ({ enabled: true, mode }) };
        if (name === 'products') return { exists: true, data: () => ({ categoryId: id === 'p1' ? 'collage' : 'other' }) };
        return { exists: false };
      });
      mockRules.mockReturnValue({ docs });
    };
    beforeEach(() => {
      mockProduct.mockReset();
      mockRules.mockReturnValue({ docs: [] });
    });

    it('rules switched off: the state-wise charge, exactly as before', async () => {
      const r = await run({ address: KL });
      expect(r.shipping).toBe(8000);
      expect(r.shippingRules).toEqual([]);
    });

    it('a product rule for a PIN sets the charge (even inside Tamil Nadu) and is kept for the order snapshot', async () => {
      rulesOn([ruleDoc('collage-trichy', { productIds: ['p1'], pincodes: ['626125'], charge: 6000 })]);
      const r = await run();
      expect(r.shipping).toBe(6000);
      expect(r.shippingBasis).toBe('shipping_rule');
      expect(r.shippingRules).toEqual([{ id: 'collage-trichy', name: 'collage-trichy', amount: 6000, unit: 'line:0' }]);
      expect(r.total).toBe(r.subtotal - r.discount + r.shipping);
    });

    it('a category rule covers a state that has no charge set', async () => {
      rulesOn([ruleDoc('collage-all-india', { categoryIds: ['collage'], charge: 9900 })]);
      const r = await run({ address: { state: 'Maharashtra', pincode: '400001' } });
      expect(r.shippingFailure).toBeNull();
      expect(r.shipping).toBe(9900);
    });

    it('a not-deliverable rule blocks the order before payment', async () => {
      rulesOn([ruleDoc('no-kerala', { states: ['Kerala'], blocked: true })]);
      const r = await run({ address: KL });
      expect(r.shippingFailure).toBe('not_serviceable');
    });

    it('a free-shipping coupon waives a charge worked out by a rule', async () => {
      rulesOn([ruleDoc('c', { productIds: ['p1'], charge: 6000 })]);
      mockFindCouponByCode.mockResolvedValue({ code: 'SHIPFREE', type: 'free_ship', value: 0, startsAt: new Date(0), endsAt: new Date(Date.now() + 864e5), appliesTo: 'all', usedCount: 0 });
      const r = await run({ couponCode: 'SHIPFREE' });
      expect(r.shipping).toBe(0);
      expect(r.shippingBasis).toBe('coupon_waived');
    });

    it('express delivery ignores rules', async () => {
      mockShipping.mockResolvedValue({ ...DEFAULT_STATE_SHIPPING, stateCharges: { Kerala: 8000 }, expressEnabled: true, expressCharge: 15000 });
      rulesOn([ruleDoc('c', { productIds: ['p1'], charge: 6000 })]);
      const r = await run({ deliveryMethod: 'express' });
      expect(r.shipping).toBe(15000);
    });
  });

  describe('daily calendar add-on', () => {
    const calProduct = (addon: Record<string, unknown>) =>
      mockProduct.mockImplementation((name: string) => (name === 'products' ? { exists: true, data: () => ({ calendarAddon: addon }) } : { exists: false }));
    const one = [{ ...cart[0], qty: 1 }];
    beforeEach(() => mockProduct.mockReset());

    it('adds the product\'s own calendar price when chosen (never the cart\'s), and keeps it on the line', async () => {
      calProduct({ enabled: true, price: 9900, label: '2027 Daily Calendar' });
      const r = await run({ cartItems: [{ ...one[0], calendar: true, calendarExtra: 1, unitPriceSnapshot: 1 }] });
      expect(r.subtotal).toBe(100000 + 9900);
      expect(r.priced[0]).toMatchObject({ calendar: true, calendarExtra: 9900, calendarLabel: '2027 Daily Calendar', unitPrice: 109900 });
    });

    it('not chosen: no calendar, normal price', async () => {
      calProduct({ enabled: true, price: 9900, label: '2027 Daily Calendar' });
      const r = await run({ cartItems: one });
      expect(r.subtotal).toBe(100000);
      expect(r.priced[0].calendar).toBeUndefined();
    });

    it('a product that includes the calendar always has it, at no extra charge', async () => {
      calProduct({ enabled: true, included: true, price: 9900, label: '2027 Daily Calendar' });
      const r = await run({ cartItems: one });
      expect(r.subtotal).toBe(100000);
      expect(r.priced[0]).toMatchObject({ calendar: true, calendarExtra: 0 });
    });

    it('offered only on the listed frame sizes', async () => {
      calProduct({ enabled: true, price: 0, label: '2027 Daily Calendar', sizes: ['12x18 in'] });
      const r = await run({ cartItems: [{ ...one[0], calendar: true }] });
      expect(r.unavailable).toEqual([{ variantId: 'v1', reason: 'calendar_unavailable' }]); // the test variant is 8x12
      calProduct({ enabled: true, price: 0, label: '2027 Daily Calendar', sizes: ['8x12'] });
      const ok = await run({ cartItems: [{ ...one[0], calendar: true }] });
      expect(ok.priced[0]).toMatchObject({ calendar: true, calendarExtra: 0, unitPrice: 100000 });
    });

    it('a calendar the product does not offer (switched off) is refused, never charged silently', async () => {
      calProduct({ enabled: false, price: 9900, label: '2027 Daily Calendar' });
      const r = await run({ cartItems: [{ ...one[0], calendar: true }] });
      expect(r.unavailable).toEqual([{ variantId: 'v1', reason: 'calendar_unavailable' }]);
    });
  });

  describe('personal time-limited offers', () => {
    const live = { startsAt: new Date('2020-01-01'), endsAt: new Date('2030-01-01'), usedCount: 0, appliesTo: 'all' };
    beforeEach(() => {
      windows.clear();
      vi.useRealTimers();
    });

    it('starts once per customer, keeps the same end on every later check, and stops after the minutes', async () => {
      mockFacts.mockResolvedValue({ hasVerifiedPhone: true, customerKey: 'p919000000001', paidOrderCount: 0, totalSpentPaise: 0, lastPaidAt: null, hasAbandonedCart: false, usesOf: () => 0 });
      mockFindCouponByCode.mockResolvedValue({ code: 'TENMIN', type: 'percent', value: 10, personalWindowMinutes: 10, ...live });
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-12-02T10:00:00Z'));
      const first = await run({ couponCode: 'TENMIN' });
      expect(first.coupon).toMatchObject({ applied: true, endsAt: '2026-12-02T10:10:00.000Z' });
      vi.setSystemTime(new Date('2026-12-02T10:06:00Z')); // a refresh, another device: same end
      expect((await run({ couponCode: 'TENMIN' })).coupon).toMatchObject({ applied: true, endsAt: '2026-12-02T10:10:00.000Z' });
      vi.setSystemTime(new Date('2026-12-02T10:10:01Z'));
      const late = await run({ couponCode: 'TENMIN' });
      expect(late.coupon).toMatchObject({ applied: false, reason: 'offer_time_over' });
      expect(late.discount).toBe(0);
      vi.useRealTimers();
      mockFacts.mockReset();
      mockFacts.mockResolvedValue({ hasVerifiedPhone: true, paidOrderCount: 0, totalSpentPaise: 0, lastPaidAt: null, hasAbandonedCart: false, usesOf: () => 0 });
    });

    it('never runs past the offer\'s own end, and needs a signed-in number', async () => {
      mockFacts.mockResolvedValueOnce({ hasVerifiedPhone: true, customerKey: 'p919000000002', paidOrderCount: 0, totalSpentPaise: 0, lastPaidAt: null, hasAbandonedCart: false, usesOf: () => 0 });
      mockFindCouponByCode.mockResolvedValue({ code: 'SOON', type: 'percent', value: 10, personalWindowMinutes: 600, ...live, endsAt: new Date(Date.now() + 5 * 60_000) });
      const r = await run({ couponCode: 'SOON' });
      expect(Date.parse((r.coupon as { endsAt: string }).endsAt)).toBeLessThanOrEqual(Date.now() + 5 * 60_000 + 1000);
      mockFacts.mockResolvedValueOnce(null);
      expect((await run({ couponCode: 'SOON' })).coupon).toMatchObject({ applied: false, reason: 'phone_required' });
    });
  });
});

describe('computeSavings (the checkout savings breakdown)', () => {
  it('adds reference-price savings and the discount once, and splits the frame offer from the coupon', async () => {
    const { computeSavings } = await import('./order-pricing');
    const s = computeSavings(
      [
        { unitPrice: 50000, qty: 2, compareAtUnit: 60000 },
        { unitPrice: 30000, qty: 1 },
      ],
      [],
      13000,
      { discount: 13000, frames: 3 }
    );
    expect(s).toEqual({ originalTotal: 150000, priceSavings: 20000, frameOfferDiscount: 13000, frameOfferFrames: 3, couponDiscount: 0, totalSavings: 33000 });
    // Charged = original − savings: nothing counted twice.
    expect(s.originalTotal - s.totalSavings).toBe(130000 - 13000);
  });

  it('never counts a reference price at or below the selling price, and shows a plain coupon as the coupon', async () => {
    const { computeSavings } = await import('./order-pricing');
    const s = computeSavings([{ unitPrice: 50000, qty: 1, compareAtUnit: 40000 }], [], 5000, { discount: 0, frames: 0 });
    expect(s).toMatchObject({ priceSavings: 0, originalTotal: 50000, frameOfferDiscount: 0, frameOfferFrames: 0, couponDiscount: 5000, totalSavings: 5000 });
  });

  it('counts a combo’s saving once (its lines are skipped) and no saving at all means zero', async () => {
    const { computeSavings } = await import('./order-pricing');
    const s = computeSavings(
      [{ unitPrice: 0, qty: 3, compareAtUnit: 99999, combo: { id: 'c1' } as never }],
      [{ price: 100000, mrp: 120000 }],
      0,
      { discount: 0, frames: 0 }
    );
    expect(s.priceSavings).toBe(20000);
    expect(s.totalSavings).toBe(20000);
    expect(computeSavings([{ unitPrice: 50000, qty: 1 }], [], 0, { discount: 0, frames: 0 }).totalSavings).toBe(0);
  });
});
