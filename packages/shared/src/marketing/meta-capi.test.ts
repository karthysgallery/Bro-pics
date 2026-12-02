import { describe, expect, it, vi } from 'vitest';
import { buildMirrorEvent, buildPurchaseEvent, capiSkipReason, classifyMetaError, isMirrorEventId, redactMetaError, normalisePhone, sendCapiEvents, sha256, type CapiPurchaseInput } from './meta-capi';

const base: CapiPurchaseInput = {
  order: {
    id: 'ord1',
    paymentStatus: 'paid',
    total: 149800,
    userId: 'u1',
    customerName: 'Priya Kumar',
    addressJson: { phone: '+91 98765 43210', city: 'Chennai', state: 'Tamil Nadu', pincode: '600001' },
    attribution: { adConsent: true, fbc: 'fb.1.1.abc', fbp: 'fb.1.2.def', userAgent: 'UA' },
  },
  items: [
    { productId: 'p1', qty: 1, unitPrice: 49900 },
    { productId: 'p1', qty: 1, unitPrice: 99900 },
  ],
  email: ' Priya@Example.com ',
  eventTimeS: 1_800_000_000,
  siteUrl: 'https://karthysgallery.in/',
};

describe('Meta Conversions API purchase', () => {
  it('normalises Indian phone numbers with the country code', () => {
    expect(normalisePhone('98765 43210')).toBe('919876543210');
    expect(normalisePhone('+91-98765-43210')).toBe('919876543210');
    expect(normalisePhone('09876543210')).toBe('919876543210');
    expect(normalisePhone('')).toBe('');
  });

  it('uses the same event id as the browser and hashes personal data', () => {
    const e = buildPurchaseEvent(base);
    expect(e.event_id).toBe('purchase_ord1');
    expect(e.event_name).toBe('Purchase');
    expect(e.user_data.em).toEqual([sha256('priya@example.com')]);
    expect(e.user_data.ph).toEqual([sha256('919876543210')]);
    expect(e.user_data.fn).toEqual([sha256('priya')]);
    expect(e.user_data.ct).toEqual([sha256('chennai')]);
    expect(e.user_data.st).toEqual([sha256('tamilnadu')]);
    expect(JSON.stringify(e)).not.toContain('Priya');
    expect(JSON.stringify(e)).not.toContain('98765');
    expect(e.user_data.fbc).toBe('fb.1.1.abc');
  });

  it('sends the paid total in rupees and one content per product', () => {
    const e = buildPurchaseEvent(base);
    expect(e.custom_data.value).toBe(1498);
    expect(e.custom_data.currency).toBe('INR');
    expect(e.custom_data.content_ids).toEqual(['p1']);
    expect(e.custom_data.contents).toEqual([{ id: 'p1', quantity: 2, item_price: 749 }]);
    expect(e.custom_data.num_items).toBe(2);
    expect(e.event_source_url).toBe('https://karthysgallery.in/checkout');
  });

  it('never sends an unpaid order, one without consent, or one older than 7 days', () => {
    const now = base.eventTimeS + 60;
    expect(capiSkipReason(base, now)).toBeNull();
    expect(capiSkipReason({ ...base, order: { ...base.order, paymentStatus: 'pending' } }, now)).toBe('not_paid');
    expect(capiSkipReason({ ...base, order: { ...base.order, paymentStatus: 'failed' } }, now)).toBe('not_paid');
    expect(capiSkipReason({ ...base, order: { ...base.order, attribution: { adConsent: false } } }, now)).toBe('no_consent');
    expect(capiSkipReason({ ...base, order: { ...base.order, attribution: undefined } }, now)).toBe('no_consent');
    expect(capiSkipReason(base, base.eventTimeS + 8 * 24 * 3600)).toBe('too_old');
  });

  it('posts to the Pixel with the token in the body, never the URL', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ events_received: 1 }), { status: 200 }));
    await sendCapiEvents({ pixelId: '123456789012345', accessToken: 'SECRET', events: [{}], testEventCode: 'TEST1', fetchImpl: fetchImpl as unknown as typeof fetch });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://graph.facebook.com/v21.0/123456789012345/events');
    expect(url).not.toContain('SECRET');
    expect(JSON.parse(String(init.body))).toMatchObject({ access_token: 'SECRET', test_event_code: 'TEST1' });
  });

  it('throws on a Meta error so the caller can retry', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ error: { message: 'Invalid token' } }), { status: 400 }));
    await expect(sendCapiEvents({ pixelId: '1', accessToken: 'x', events: [], fetchImpl: fetchImpl as unknown as typeof fetch })).rejects.toThrow('Invalid token');
  });
});

describe('browser events mirrored through the server', () => {
  it('only the browser-made ids are accepted', () => {
    expect(isMirrorEventId('AddToCart', 'atc_123e4567-e89b-42d3-a456-426614174000')).toBe(true);
    expect(isMirrorEventId('AddToCart', 'checkout_123e4567-e89b-42d3-a456-426614174000')).toBe(false);
    expect(isMirrorEventId('InitiateCheckout', 'checkout_123e4567-e89b-42d3-a456-426614174000')).toBe(true);
    expect(isMirrorEventId('InitiateCheckout', 'purchase_order1')).toBe(false);
    expect(isMirrorEventId('AddToCart', 'atc_../../x')).toBe(false);
  });
  it('keeps the Pixel event id, INR value in rupees, and only hashed personal data', () => {
    const e = buildMirrorEvent({
      event: 'AddToCart',
      eventId: 'atc_123e4567-e89b-42d3-a456-426614174000',
      eventTimeS: 1_800_000_000,
      sourceUrl: 'https://karthysgallery.in/product/x',
      contentIds: ['p1'],
      contents: [{ id: 'p1', quantity: 2, itemPricePaise: 59900 }],
      valuePaise: 119800,
      numItems: 2,
      hashedPhone: sha256('919000000001'),
      fbp: 'fb.1.1700000000.123',
    });
    expect(e).toMatchObject({ event_name: 'AddToCart', event_id: 'atc_123e4567-e89b-42d3-a456-426614174000', action_source: 'website', custom_data: { currency: 'INR', value: 1198, contents: [{ id: 'p1', quantity: 2, item_price: 599 }] } });
    expect(JSON.stringify(e)).not.toContain('9000000001');
  });
});

describe('Meta errors', () => {
  it('secrets never survive redaction', () => {
    for (const raw of ['x?access_token=EAAGabc123def456ghi&y', '{"access_token":"EAAGabc123def456ghi"}', 'Authorization: Bearer EAAGabc123def456ghi', 'token EAAGabc123def456ghi789']) {
      expect(redactMetaError(raw)).not.toContain('abc123def456ghi');
    }
  });
  it('staff see only a category', () => {
    expect(classifyMetaError('Meta CAPI 400: Error validating access token: Session has expired')).toBe('token');
    expect(classifyMetaError('Meta CAPI 400: Invalid parameter')).toBe('invalid_data');
    expect(classifyMetaError('Meta CAPI 503: Service Unavailable')).toBe('meta_down');
    expect(classifyMetaError('TypeError: fetch failed')).toBe('network');
    expect(classifyMetaError(null)).toBeNull();
  });
});
