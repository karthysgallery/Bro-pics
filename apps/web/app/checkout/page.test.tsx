import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import CheckoutPage from './page';

vi.mock('../../lib/auth-context', () => ({
  useAuth: vi.fn(() => ({ user: { uid: 'user_1', getIdToken: () => Promise.resolve('id-token') }, loading: false })),
}));
vi.mock('../../lib/cart-context', () => ({
  useCart: vi.fn(() => ({
    items: [{ variantId: 'v1', personalizationId: 'p1', title: 'Frame', unitPriceSnapshot: 1000, qty: 1 }],
    totalPaise: 1000,
    ready: true,
    syncError: null,
  })),
}));
const TN_ADDRESS = { id: 'addr_1', line1: '12 MG Road', city: 'Srivilliputhur', state: 'Tamil Nadu', pincode: '626125', phone: '+919999900000' };
vi.mock('../../components/checkout/AddressPicker', async () => {
  const { useEffect } = await import('react');
  return {
    AddressPicker: ({ onSelect, onSelectAddress }: { onSelect: (id: string) => void; onSelectAddress?: (a: unknown) => void }) => {
      useEffect(() => {
        onSelect('addr_1');
        onSelectAddress?.(TN_ADDRESS);
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);
      return <div data-testid="address-picker" />;
    },
  };
});
vi.mock('../../lib/shipping-settings-client', async () => {
  const { DEFAULT_STATE_SHIPPING } = await import('@bro-pics/shared');
  return { getShippingSettingsClient: () => Promise.resolve({ ...DEFAULT_STATE_SHIPPING, stateCharges: { Kerala: 8000 }, expressEnabled: true, expressCharge: 15000 }) };
});
const mockFetchQuote = vi.fn().mockResolvedValue(null);
vi.mock('../../lib/checkout-quote-client', () => ({ fetchCheckoutQuote: (...a: unknown[]) => mockFetchQuote(...a) }));
const mockGetPaymentMode = vi.fn().mockResolvedValue('razorpay');
vi.mock('../../lib/payment-mode-client', () => ({ getPaymentModeClient: () => mockGetPaymentMode() }));
vi.mock('../../lib/gst-settings-client', () => ({ getGstSettingsClient: () => Promise.resolve({ gstEnabled: false, taxRate: 0 }) }));
vi.mock('../../lib/razorpay-checkout-script', () => ({ loadRazorpayCheckoutScript: vi.fn().mockResolvedValue(undefined) }));

const mockOnSnapshot = vi.fn();
const mockUnsubscribe = vi.fn();
const mockGetDoc = vi.fn().mockResolvedValue({ exists: () => false });
vi.mock('firebase/firestore', () => ({
  getFirestore: vi.fn(() => ({})),
  doc: vi.fn((_db, ...segments: string[]) => ({ path: segments.join('/') })),
  onSnapshot: (...args: unknown[]) => mockOnSnapshot(...args),
  getDoc: (...args: unknown[]) => mockGetDoc(...args),
}));
vi.mock('../../lib/firebase-client', () => ({ getFirebaseApp: vi.fn(() => ({})) }));

const mockFetch = vi.fn();
// The page looks up a delivery estimate for the selected address's PIN, and the customer's WhatsApp-updates choice;
// neither is what these tests are about.
global.fetch = ((url: unknown, ...rest: unknown[]) =>
  typeof url === 'string' && (url.startsWith('/api/delivery-estimate') || url.startsWith('/api/account/whatsapp-updates'))
    ? Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) })
    : mockFetch(url, ...rest)) as unknown as typeof fetch;

describe('CheckoutPage', () => {
  beforeEach(() => {
    mockFetch.mockReset();
    mockOnSnapshot.mockReset();
    mockUnsubscribe.mockReset();
    mockOnSnapshot.mockImplementation(() => mockUnsubscribe);
    mockGetDoc.mockReset();
    mockGetDoc.mockResolvedValue({ exists: () => false });
    (global as unknown as { Razorpay?: unknown }).Razorpay = vi.fn().mockImplementation(() => ({ open: vi.fn() }));
    sessionStorage.clear();
  });

  it('offers standard and express delivery, and switching to express updates the shipping/total lines', async () => {
    render(<CheckoutPage />);

    expect(await screen.findByText('Standard')).toBeInTheDocument();
    expect(screen.getByText('Express')).toBeInTheDocument();
    // Tamil Nadu: standard delivery is free whatever the order size.
    expect(screen.getAllByText('Free').length).toBeGreaterThanOrEqual(1);

    fireEvent.click(screen.getByRole('radio', { name: /express/i }));

    await waitFor(() => {
      // Express is a flat ₹150 regardless of subtotal.
      expect(screen.getAllByText('₹150')).toHaveLength(2);
    });
  });

  it('includes the selected deliveryMethod in the place-order request', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ orderId: 'order_1', razorpayOrderId: 'rzp_1', amount: 1000, keyId: 'key_1' }),
    });
    render(<CheckoutPage />);

    await screen.findByText('Express');
    fireEvent.click(screen.getByRole('radio', { name: /express/i }));
    fireEvent.click(await screen.findByText('Place order'));

    await waitFor(() => expect(mockFetch).toHaveBeenCalledWith('/api/checkout/create-order', expect.anything()));
    const call = mockFetch.mock.calls.find((c) => c[0] === '/api/checkout/create-order');
    const body = JSON.parse((call?.[1] as RequestInit).body as string);
    // idempotencyKey is a random UUID minted client-side [BE-13] — every
    // other field must match exactly.
    expect(body).toMatchObject({ addressId: 'addr_1', deliveryMethod: 'express' });
    expect(body.couponCode).toBeUndefined();
    expect(typeof body.idempotencyKey).toBe('string');
    expect(body.idempotencyKey.length).toBeGreaterThan(0);
  });

  it('shows a sign-in prompt when signed out', async () => {
    const { useAuth } = await import('../../lib/auth-context');
    vi.mocked(useAuth).mockReturnValueOnce({ user: null, loading: false, signOut: vi.fn() });
    render(<CheckoutPage />);
    expect(screen.getByRole('heading', { name: /sign in to check out/i })).toBeInTheDocument();
  });

  it('[FE-01] shows an empty-cart state instead of the payment form when the cart is empty', async () => {
    const { useCart } = await import('../../lib/cart-context');
    const originalUseCart = vi.mocked(useCart).getMockImplementation()!;
    // mockReturnValue (not Once): the page re-renders when its async settings
    // reads resolve, and every one of those renders must see the empty cart.
    vi.mocked(useCart).mockReturnValue({
      items: [],
      totalPaise: 0,
      totalCount: 0,
      addItem: vi.fn(),
      removeItem: vi.fn(),
      updateQuantity: vi.fn(),
      updateItem: vi.fn(),
      clearCart: vi.fn(),
      ready: true,
      syncError: null,
      retrySync: vi.fn(),
    });
    try {
      render(<CheckoutPage />);
      expect(await screen.findByText('Your cart is empty')).toBeInTheDocument();
      expect(screen.queryByText('Place order')).not.toBeInTheDocument();
    } finally {
      vi.mocked(useCart).mockImplementation(originalUseCart);
    }
  });

  it('[FE-01] shows an error instead of silently re-enabling the button when create-order throws', async () => {
    mockFetch.mockRejectedValueOnce(new Error('network down'));
    render(<CheckoutPage />);

    fireEvent.click(await screen.findByText('Place order'));

    expect(await screen.findByText('Could not place your order. Please check your connection and try again.')).toBeInTheDocument();
    expect(await screen.findByText('Place order')).toBeInTheDocument();
  });

  it('calls create-order and opens Razorpay Checkout on "Place order"', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ orderId: 'order_1', razorpayOrderId: 'order_rzp_1', amount: 1000, keyId: 'rzp_test_key', paymentProvider: 'razorpay', paymentStatus: 'pending' }),
    });
    render(<CheckoutPage />);

    fireEvent.click(await screen.findByText('Place order'));

    await waitFor(() =>
      expect(mockFetch).toHaveBeenCalledWith(
        '/api/checkout/create-order',
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({ Authorization: 'Bearer id-token' }),
        })
      )
    );
    await waitFor(() => expect((global as unknown as { Razorpay: ReturnType<typeof vi.fn> }).Razorpay).toHaveBeenCalled());
  });

  it('shows the unavailable-line error when create-order returns 409', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 409,
      json: () => Promise.resolve({ unavailable: [{ variantId: 'v1', reason: 'out_of_stock' }] }),
    });
    render(<CheckoutPage />);
    fireEvent.click(await screen.findByText('Place order'));
    expect(await screen.findByText(/no longer available/i)).toBeInTheDocument();
  });

  it('hides the Place order button once an order has been created, closing the double-submit window', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ orderId: 'order_1', razorpayOrderId: 'order_rzp_1', amount: 1000, keyId: 'rzp_test_key', paymentProvider: 'razorpay', paymentStatus: 'pending' }),
    });
    render(<CheckoutPage />);
    fireEvent.click(await screen.findByText('Place order'));

    await waitFor(() => expect(mockOnSnapshot).toHaveBeenCalled());
    expect(screen.queryByText('Place order')).not.toBeInTheDocument();
  });

  it('subscribes to orders/{orderId} and replaces the cart summary with a confirmation once status flips to paid', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ orderId: 'order_1', razorpayOrderId: 'order_rzp_1', amount: 1000, keyId: 'rzp_test_key', paymentProvider: 'razorpay', paymentStatus: 'pending' }),
    });
    render(<CheckoutPage />);
    fireEvent.click(await screen.findByText('Place order'));

    await waitFor(() => expect(mockOnSnapshot).toHaveBeenCalled());
    const [, onNext] = mockOnSnapshot.mock.calls[0];
    onNext({
      exists: () => true,
      data: () => ({ status: 'paid', paymentStatus: 'paid', orderNo: 'BP-2026-00001' }),
    });

    expect(await screen.findByText(/payment confirmed/i)).toBeInTheDocument();
    expect(screen.getByText(/BP-2026-00001/)).toBeInTheDocument();
    // The cart summary (with its now-empty item list from the webhook
    // clearing the cart) must not render alongside the confirmation.
    expect(screen.queryByText('Subtotal')).not.toBeInTheDocument();
  });

  it('shows a payment-failed message (not the empty-cart summary as confirmation) when paymentStatus is failed', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ orderId: 'order_1', razorpayOrderId: 'order_rzp_1', amount: 1000, keyId: 'rzp_test_key', paymentProvider: 'razorpay', paymentStatus: 'pending' }),
    });
    render(<CheckoutPage />);
    fireEvent.click(await screen.findByText('Place order'));

    await waitFor(() => expect(mockOnSnapshot).toHaveBeenCalled());
    const [, onNext] = mockOnSnapshot.mock.calls[0];
    onNext({
      exists: () => true,
      data: () => ({ status: 'pending_payment', paymentStatus: 'failed', orderNo: 'BP-2026-00001' }),
    });

    expect(await screen.findByText(/payment failed/i)).toBeInTheDocument();
  });

  it('lets the customer retry in place after a failed payment, without a page refresh', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ orderId: 'order_1', razorpayOrderId: 'order_rzp_1', amount: 1000, keyId: 'rzp_test_key', paymentProvider: 'razorpay', paymentStatus: 'pending' }),
    });
    render(<CheckoutPage />);
    fireEvent.click(await screen.findByText('Place order'));

    await waitFor(() => expect(mockOnSnapshot).toHaveBeenCalled());
    const [, onNext] = mockOnSnapshot.mock.calls[0];
    onNext({
      exists: () => true,
      data: () => ({ status: 'pending_payment', paymentStatus: 'failed', orderNo: 'BP-2026-00001' }),
    });

    fireEvent.click(await screen.findByText('Try again'));

    expect(await screen.findByText('Place order')).toBeInTheDocument();
    expect(screen.queryByText(/payment failed/i)).not.toBeInTheDocument();
  });

  it('[FE-18] retrying after a failed payment reuses the SAME idempotency key, not a fresh one — create-order resolves it to the same order', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ orderId: 'order_1', razorpayOrderId: 'order_rzp_1', amount: 1000, keyId: 'rzp_test_key', paymentProvider: 'razorpay', paymentStatus: 'pending' }),
    });
    render(<CheckoutPage />);
    fireEvent.click(await screen.findByText('Place order'));
    await waitFor(() => expect(mockOnSnapshot).toHaveBeenCalled());
    const firstCall = mockFetch.mock.calls.find((c) => c[0] === '/api/checkout/create-order')!;
    const firstKey = JSON.parse(firstCall[1].body as string).idempotencyKey;
    expect(firstKey).toBeTruthy();

    const [, onNext] = mockOnSnapshot.mock.calls[0];
    onNext({ exists: () => true, data: () => ({ status: 'pending_payment', paymentStatus: 'failed', orderNo: 'BP-2026-00001' }) });
    fireEvent.click(await screen.findByText('Try again'));

    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ orderId: 'order_1', razorpayOrderId: 'order_rzp_1', amount: 1000, keyId: 'rzp_test_key', paymentProvider: 'razorpay', paymentStatus: 'pending' }),
    });
    fireEvent.click(await screen.findByText('Place order'));

    await waitFor(() => expect(mockFetch.mock.calls.filter((c) => c[0] === '/api/checkout/create-order')).toHaveLength(2));
    const secondCall = mockFetch.mock.calls.filter((c) => c[0] === '/api/checkout/create-order')[1];
    expect(JSON.parse(secondCall[1].body as string).idempotencyKey).toBe(firstKey);
  });

  it('unsubscribes the order listener on unmount', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ orderId: 'order_1', razorpayOrderId: 'order_rzp_1', amount: 1000, keyId: 'rzp_test_key', paymentProvider: 'razorpay', paymentStatus: 'pending' }),
    });
    const { unmount } = render(<CheckoutPage />);
    fireEvent.click(await screen.findByText('Place order'));

    await waitFor(() => expect(mockOnSnapshot).toHaveBeenCalled());
    unmount();
    expect(mockUnsubscribe).toHaveBeenCalled();
  });

  it('unsubscribes the order listener when the signed-in user becomes null (e.g. sign-out mid-checkout)', async () => {
    const { useAuth } = await import('../../lib/auth-context');
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ orderId: 'order_1', razorpayOrderId: 'order_rzp_1', amount: 1000, keyId: 'rzp_test_key', paymentProvider: 'razorpay', paymentStatus: 'pending' }),
    });
    const { rerender } = render(<CheckoutPage />);
    fireEvent.click(await screen.findByText('Place order'));

    await waitFor(() => expect(mockOnSnapshot).toHaveBeenCalled());
    expect(mockUnsubscribe).not.toHaveBeenCalled();

    // Simulate the account-icon Sign Out button flipping auth state to
    // signed-out while this page still has a live orders/{orderId} listener.
    vi.mocked(useAuth).mockReturnValue({ user: null, loading: false, signOut: vi.fn() });
    rerender(<CheckoutPage />);

    expect(mockUnsubscribe).toHaveBeenCalled();
  });
});

describe('CheckoutPage coupon UI', () => {
  beforeEach(async () => {
    mockFetch.mockReset();
    mockOnSnapshot.mockReset();
    mockUnsubscribe.mockReset();
    mockOnSnapshot.mockImplementation(() => mockUnsubscribe);
    (global as unknown as { Razorpay?: unknown }).Razorpay = vi.fn().mockImplementation(() => ({ open: vi.fn() }));
    const { useAuth } = await import('../../lib/auth-context');
    vi.mocked(useAuth).mockReturnValue({ user: { uid: 'user_1', getIdToken: () => Promise.resolve('id-token') }, loading: false } as unknown as ReturnType<typeof useAuth>);
  });

  // The applied-coupon message is split across a text node, a <strong>, and
  // more text nodes (e.g. "Coupon " <strong>NEW10</strong> " applied — ...")
  // so a plain regex TextMatch (which only checks a single node's own text)
  // won't find it — match on the containing element's full textContent instead.
  const findCouponAppliedMessage = (code: string) =>
    screen.findByText((_content, element) => element?.tagName === 'SPAN' && new RegExp(`coupon.*${code}.*applied`, 'i').test(element.textContent ?? ''));

  it('shows the discount on a valid coupon', async () => {
    mockFetch.mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ valid: true, discountPaise: 10000, freeShipping: false }) });
    render(<CheckoutPage />);
    fireEvent.change(screen.getByLabelText(/coupon code/i), { target: { value: 'NEW10' } });
    fireEvent.click(screen.getByRole('button', { name: /apply/i }));
    expect(await findCouponAppliedMessage('NEW10')).toBeInTheDocument();
  });

  it('[FE-19] shows the discount as its own line in the price breakdown, not just the coupon-success message', async () => {
    mockFetch.mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ valid: true, discountPaise: 10000, freeShipping: false }) });
    render(<CheckoutPage />);
    fireEvent.change(screen.getByLabelText(/coupon code/i), { target: { value: 'NEW10' } });
    fireEvent.click(screen.getByRole('button', { name: /apply/i }));
    await findCouponAppliedMessage('NEW10');
    expect(screen.getByText((_, el) => el?.textContent === 'Discount (NEW10)')).toBeInTheDocument();
    expect(screen.getByText('-₹100')).toBeInTheDocument();
  });

  it('[FE-19] shows "free shipping" in the discount line for a free-shipping coupon', async () => {
    mockFetch.mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ valid: true, discountPaise: 0, freeShipping: true }) });
    render(<CheckoutPage />);
    fireEvent.change(screen.getByLabelText(/coupon code/i), { target: { value: 'FREESHIP' } });
    fireEvent.click(screen.getByRole('button', { name: /apply/i }));
    await findCouponAppliedMessage('FREESHIP');
    expect(screen.getByText((_, el) => el?.textContent === 'Discount (FREESHIP)')).toBeInTheDocument();
    expect(screen.getByText('free shipping')).toBeInTheDocument();
  });

  it('shows a human-readable message for an invalid coupon', async () => {
    mockFetch.mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ valid: false, reason: 'below_min_order' }) });
    render(<CheckoutPage />);
    fireEvent.change(screen.getByLabelText(/coupon code/i), { target: { value: 'BIGSPEND' } });
    fireEvent.click(screen.getByRole('button', { name: /apply/i }));
    expect(await screen.findByText(/below this offer.s minimum order/i)).toBeInTheDocument();
  });

  it('includes couponCode in the place-order request once applied', async () => {
    mockFetch
      .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ valid: true, discountPaise: 10000, freeShipping: false }) })
      .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ orderId: 'order_1', razorpayOrderId: 'rzp_1', amount: 90000, keyId: 'key_1' }) });
    render(<CheckoutPage />);
    fireEvent.change(screen.getByLabelText(/coupon code/i), { target: { value: 'NEW10' } });
    fireEvent.click(screen.getByRole('button', { name: /apply/i }));
    await findCouponAppliedMessage('NEW10');

    fireEvent.click(screen.getByRole('button', { name: /place order/i }));

    await waitFor(() => expect(mockFetch).toHaveBeenLastCalledWith('/api/checkout/create-order', expect.anything()));
    const lastCall = mockFetch.mock.calls[mockFetch.mock.calls.length - 1];
    const body = JSON.parse((lastCall[1] as RequestInit).body as string);
    expect(body).toMatchObject({ addressId: 'addr_1', couponCode: 'NEW10', deliveryMethod: 'standard' });
    expect(typeof body.idempotencyKey).toBe('string');
  });

  it('reuses the SAME idempotencyKey when the customer retries after a failed payment [BE-13]', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ orderId: 'order_1', razorpayOrderId: 'rzp_1', amount: 1000, keyId: 'key_1' }),
    });
    render(<CheckoutPage />);
    fireEvent.click(await screen.findByText('Place order'));
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));

    await waitFor(() => expect(mockOnSnapshot).toHaveBeenCalled());
    const [, onNext] = mockOnSnapshot.mock.calls[0];
    onNext({ exists: () => true, data: () => ({ status: 'pending_payment', paymentStatus: 'failed', orderNo: 'BP-2026-00001' }) });
    fireEvent.click(await screen.findByText('Try again'));

    fireEvent.click(await screen.findByText('Place order'));
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));

    const bodies = mockFetch.mock.calls.map((call) => JSON.parse((call[1] as RequestInit).body as string));
    expect(bodies[0].idempotencyKey).toBe(bodies[1].idempotencyKey);
  });

  describe('server quote', () => {
    const baseQuote = {
      empty: false,
      unavailable: [],
      lines: [{ variantId: 'v1', personalizationId: 'p1', unitPrice: 2500, qty: 1 }],
      subtotal: 2500,
      discount: 0,
      shipping: 0,
      total: 2500,
      taxLines: [],
      coupon: { requested: false },
    };

    it('shows the SERVER\'s prices and totals, not the stale price saved in the cart', async () => {
      // The cart line says ₹10 (unitPriceSnapshot 1000); the catalogue price is now ₹25.
      mockFetchQuote.mockResolvedValue({ ...baseQuote, taxLines: [{ rate: 18, amount: 381 }] });
      render(<CheckoutPage />);
      const summary = (await screen.findByText('Order summary')).parentElement as HTMLElement;
      await waitFor(() => expect(summary).toHaveTextContent('₹25'));
      expect(summary).not.toHaveTextContent('₹10');
      expect(summary).toHaveTextContent('Free'); // shipping from the quote
      expect(summary).toHaveTextContent('Includes GST (18%)');
      expect(summary).toHaveTextContent('₹3.81');
    });

    it('passes the chosen delivery method and coupon to the quote request', async () => {
      mockFetchQuote.mockResolvedValue(baseQuote);
      render(<CheckoutPage />);
      await screen.findByText('Express');
      fireEvent.click(screen.getByRole('radio', { name: /express/i }));
      await waitFor(() =>
        expect(mockFetchQuote).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ deliveryMethod: 'express' }), expect.anything())
      );
    });

    it('blocks ordering and says why when the quote reports an unavailable item', async () => {
      mockFetchQuote.mockResolvedValue({ ...baseQuote, unavailable: [{ variantId: 'v1', reason: 'out_of_stock' }], subtotal: 0, total: 0 });
      render(<CheckoutPage />);
      expect(await screen.findByText(/no longer available/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /place order/i })).toBeDisabled();
    });

    it('falls back to the local estimate when the quote cannot be fetched (checkout still works)', async () => {
      mockFetchQuote.mockResolvedValue(null);
      render(<CheckoutPage />);
      expect(await screen.findByText('Standard')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /place order/i })).not.toBeDisabled();
    });

    it('explains and drops a coupon when create-order says it no longer applies (409 coupon_invalid)', async () => {
      mockFetchQuote.mockResolvedValue(null);
      mockFetch
        .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ valid: true, discountPaise: 100, freeShipping: false }) }) // Apply
        .mockResolvedValueOnce({
          ok: false,
          status: 409,
          json: () => Promise.resolve({ code: 'coupon_invalid', reason: 'expired' }),
        }); // Place order
      render(<CheckoutPage />);
      fireEvent.change(await screen.findByPlaceholderText('Enter code'), { target: { value: 'NEW10' } });
      fireEvent.click(screen.getByText('Apply'));
      expect(await screen.findByText(/applied/)).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /place order/i }));
      expect(await screen.findByText(/coupon no longer applies/i)).toBeInTheDocument();
      expect(screen.queryByText(/NEW10.*applied/)).not.toBeInTheDocument();
      expect(screen.getByPlaceholderText('Enter code')).toBeInTheDocument(); // coupon removed, can re-enter
    });
  });

  it('waits (loader, no "Sign in" and no "Your cart is empty") while the sign-in is restored or the cart is still being read', async () => {
    const { useAuth } = await import('../../lib/auth-context');
    const { useCart } = await import('../../lib/cart-context');
    const originalUseCart = vi.mocked(useCart).getMockImplementation()!;
    mockFetchQuote.mockClear();
    const empty = { items: [], totalPaise: 0, totalCount: 0, addItem: vi.fn(), removeItem: vi.fn(), updateQuantity: vi.fn(), updateItem: vi.fn(), clearCart: vi.fn(), syncError: null, retrySync: vi.fn() };
    try {
      vi.mocked(useAuth).mockReturnValueOnce({ user: null, loading: true, signOut: vi.fn() });
      vi.mocked(useCart).mockReturnValue({ ...empty, ready: false });
      const first = render(<CheckoutPage />);
      expect(screen.getByTestId('loader-panel')).toBeInTheDocument();
      expect(screen.queryByText(/Sign in to check out/)).not.toBeInTheDocument();
      first.unmount();

      render(<CheckoutPage />);
      expect(screen.getByTestId('loader-panel')).toBeInTheDocument();
      expect(screen.queryByText('Your cart is empty')).not.toBeInTheDocument();
      expect(mockFetchQuote).not.toHaveBeenCalled();
    } finally {
      vi.mocked(useCart).mockImplementation(originalUseCart);
    }
  });

  it('says so when a guest cart could not be moved into the account, blocks the order and offers to try again', async () => {
    const { useCart } = await import('../../lib/cart-context');
    const originalUseCart = vi.mocked(useCart).getMockImplementation()!;
    const retrySync = vi.fn();
    vi.mocked(useCart).mockReturnValue({ ...originalUseCart(), syncError: "We couldn't move your cart into your account.", retrySync } as never);
    try {
      render(<CheckoutPage />);
      expect(await screen.findByRole('alert')).toHaveTextContent("We couldn't move your cart into your account.");
      // The order is made from the account cart: it cannot be placed until the lines are in it.
      const place = await screen.findByRole('button', { name: /Place order|Pay/ });
      expect(place).toBeDisabled();
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(retrySync).toHaveBeenCalled();
    } finally {
      vi.mocked(useCart).mockImplementation(originalUseCart);
    }
  });
});
