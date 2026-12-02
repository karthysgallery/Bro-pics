'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { SignedOutNotice } from '../../../../components/account/SignedOutNotice';
import { OrderStatusTimeline, STATUS_CHIP_STYLES, statusLabel } from '../../../../components/orders/OrderStatusTimeline';
import { formatPaise } from '../../../../lib/format-price';
import { groupOrderItems } from '../../../../lib/order-combo-groups';
import { useBusinessContact, whatsappLink } from '../../../../lib/business-contact';
import { ConfirmDialog } from '../../../../components/ui/ConfirmDialog';
import { useToast } from '../../../../components/ui/Toast';
import { PageSkeleton } from '../../../../components/ui/Skeleton';
import { EmptyState } from '../../../../components/ui/EmptyState';
import { getFirestore, doc, getDoc, collection, query, orderBy, getDocs } from 'firebase/firestore';
import { useAuth } from '../../../../lib/auth-context';
import { useCart } from '../../../../lib/cart-context';
import { getFirebaseApp } from '../../../../lib/firebase-client';
import { getOrCreateSessionId } from '../../../../lib/session-id';
import { CUSTOMER_CANCELLABLE_STATUSES, formatCalendarDate, type Order, type OrderItem, type OrderEvent, type Return, type ReturnStatus, type ReturnReasonCategory } from '@bro-pics/shared';

const RETURN_REASON_CATEGORY_LABEL: Record<ReturnReasonCategory, string> = {
  damaged: 'Arrived damaged',
  wrong_item: 'Wrong item received',
  quality: 'Quality not as expected',
  changed_mind: 'Changed my mind',
  other: 'Other',
};

const RETURN_STATUS_LABEL: Record<ReturnStatus, string> = {
  requested: 'Return requested',
  approved: 'Return approved',
  rejected: 'Return rejected',
  pickup_scheduled: 'Pickup scheduled',
  picked_up: 'Picked up',
  refund_processing: 'Refund processing',
  refunded: 'Refunded',
};

interface OrderDetailPageProps {
  params: Promise<{ orderId: string }>;
}

// order.placedAt comes back from the client Firestore SDK as a Timestamp
// object (with a toDate() method), not a plain Date or ISO string, so this
// duck-types rather than assuming a specific shape.
function formatPlacedAt(value: unknown): string {
  if (value && typeof value === 'object' && 'toDate' in value && typeof (value as { toDate: unknown }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate().toLocaleString('en-IN');
  }
  if (value instanceof Date) return value.toLocaleString('en-IN');
  if (typeof value === 'string' || typeof value === 'number') {
    const d = new Date(value);
    if (!Number.isNaN(d.getTime())) return d.toLocaleString('en-IN');
  }
  return '';
}

type OrderStatusValue = Order['status'];

// The one-line headline for the status card, by where the order is in its life.
// Written against the real status set (including the automatic production
// sub-stages) so nothing falls through to a wrong default.
function statusHeadline(status: OrderStatusValue): string {
  switch (status) {
    case 'pending_payment':
      return 'Waiting for your payment';
    case 'paid':
    case 'payment_confirmed':
      return 'Payment received — thank you';
    case 'photo_validation':
      return "We're checking your photos";
    case 'print_rendering':
    case 'print_ready':
      return 'Your print is being prepared';
    case 'in_production':
    case 'quality_check':
    case 'rework':
      return 'Your frame is being handcrafted';
    case 'printed_packed':
    case 'packed':
      return 'Packed and ready to ship';
    case 'shipped':
      return 'Your frame is on its way.';
    case 'delivered':
      return 'Your frame has arrived.';
    case 'cancelled':
      return 'This order was cancelled';
    case 'refunded':
      return 'This order was refunded';
    case 'replacement_issued':
      return 'A replacement is on the way';
  }
}

// Statuses before the parcel leaves us — the only time a dispatch estimate means anything.
const PRE_DISPATCH: ReadonlySet<OrderStatusValue> = new Set([
  'paid',
  'payment_confirmed',
  'photo_validation',
  'print_rendering',
  'print_ready',
  'in_production',
  'quality_check',
  'rework',
  'printed_packed',
  'packed',
]);

const PAYMENT_STATUS_LABEL: Record<Order['paymentStatus'], string> = {
  pending: 'Awaiting payment',
  paid: 'Paid',
  failed: 'Payment failed',
  refunded: 'Refunded',
};

interface StoredAddress {
  recipientName?: string | null;
  label?: string | null;
  line1?: string;
  line2?: string | null;
  city?: string;
  state?: string;
  pincode?: string;
  phone?: string;
  deliveryInstructions?: string | null;
}

export default function OrderDetailPage({ params }: OrderDetailPageProps) {
  const { user } = useAuth();
  const contact = useBusinessContact();
  const { showToast } = useToast();
  const { addItem } = useCart();
  const uid = user?.uid;
  const [reorderingKey, setReorderingKey] = useState<string | null>(null);
  const [orderId, setOrderId] = useState<string | null>(null);
  const [order, setOrder] = useState<Order | null>(null);
  const [items, setItems] = useState<OrderItem[]>([]);
  const [events, setEvents] = useState<OrderEvent[]>([]);
  const [productSlugs, setProductSlugs] = useState<Map<string, string>>(new Map());
  const [isCancelling, setIsCancelling] = useState(false);
  const [showCancelConfirm, setShowCancelConfirm] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [existingReturn, setExistingReturn] = useState<Return | null>(null);
  const [showReturnForm, setShowReturnForm] = useState(false);
  const [returnReasonCategory, setReturnReasonCategory] = useState<ReturnReasonCategory>('damaged');
  const [returnReason, setReturnReason] = useState('');
  const [isSubmittingReturn, setIsSubmittingReturn] = useState(false);
  const [returnError, setReturnError] = useState<string | null>(null);
  // [FE-23]
  const [returnPreferredResolution, setReturnPreferredResolution] = useState<'refund' | 'replacement'>('refund');
  const [returnEvidenceFile, setReturnEvidenceFile] = useState<File | null>(null);
  const [isUploadingEvidence, setIsUploadingEvidence] = useState(false);
  // [FE-01] Distinct from "still loading" — a genuinely missing order (a
  // stale/mistyped link) or a failed read (offline, permission-denied)
  // both used to leave `order` at null forever, showing an infinite
  // skeleton with no way out.
  const [orderNotFound, setOrderNotFound] = useState(false);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    params.then((p) => setOrderId(p.orderId));
  }, [params]);

  useEffect(() => {
    if (!uid || !orderId) return;
    const db = getFirestore(getFirebaseApp());

    getDoc(doc(db, 'orders', orderId))
      .then((snapshot) => {
        if (snapshot.exists()) {
          setOrder(snapshot.data() as Order);
        } else {
          setOrderNotFound(true);
        }
      })
      .catch(() => setLoadError(true));
    getDocs(collection(db, 'orders', orderId, 'items')).then(async (snapshot) => {
      const loadedItems = snapshot.docs.map((d) => d.data() as OrderItem);
      setItems(loadedItems);

      // "Personalize again" needs each item's product SLUG, but OrderItem
      // only stores productId (the product route is slug-based) — fetched
      // once per distinct product here rather than denormalizing the slug
      // onto every order item.
      const uniqueProductIds = [...new Set(loadedItems.map((item) => item.productId).filter(Boolean))];
      const entries = await Promise.all(
        uniqueProductIds.map(async (productId) => {
          const productSnap = await getDoc(doc(db, 'products', productId));
          return [productId, productSnap.exists() ? (productSnap.data() as { slug?: string }).slug ?? null : null] as const;
        })
      );
      setProductSlugs(new Map(entries.filter((e): e is [string, string] => e[1] !== null)));
    });
    getDocs(query(collection(db, 'orders', orderId, 'events'), orderBy('createdAt', 'asc'))).then((snapshot) => {
      setEvents(snapshot.docs.map((d) => d.data() as OrderEvent));
    });
  }, [uid, orderId]);

  // Returns live in a top-level `returns` collection unreachable by direct
  // client reads (deny-by-default, same as every other new collection this
  // round) — fetched through the admin-backed route instead. Only ever
  // relevant once delivered, so gated on that rather than firing for
  // every order regardless of status. Depends on `uid` (a stable
  // primitive), not the whole `user` object — same fix as AddressesPage's
  // own effect: the Firebase User object is a fresh reference on every
  // AuthProvider re-render, so depending on it directly would refire this
  // on every render (and, worse here, stomp a just-submitted return back
  // to null on the very next render after POSTing it).
  useEffect(() => {
    if (!user || !uid || !orderId || order?.status !== 'delivered') return;
    (async () => {
      const idToken = await user.getIdToken();
      const response = await fetch(`/api/orders/${orderId}/returns`, { headers: { Authorization: `Bearer ${idToken}` } });
      if (!response.ok) return;
      const body = await response.json();
      setExistingReturn(body.returns?.[0] ?? null);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid, orderId, order?.status]);

  if (!user) return <SignedOutNotice action="see this order" />;
  if (orderNotFound) {
    return (
      <EmptyState
        title="Order not found"
        message="This order doesn't exist, or isn't linked to your account."
        action={
          <Link href="/orders" className="rounded-full bg-gold text-ink px-5 py-2.5 text-sm font-semibold hover:bg-gold-deep transition-colors">
            Back to orders
          </Link>
        }
      />
    );
  }
  if (loadError) {
    return (
      <EmptyState
        title="Could not load this order"
        message="Check your connection and try again."
        action={
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="rounded-full bg-gold text-ink px-5 py-2.5 text-sm font-semibold hover:bg-gold-deep transition-colors"
          >
            Try again
          </button>
        }
      />
    );
  }
  if (!order) return <PageSkeleton rows={2} />;

  const hasPendingPaymentEvent = events.some((event) => event.status === 'pending_payment');
  const isCancellable = CUSTOMER_CANCELLABLE_STATUSES.includes(order.status);

  const handleCancel = async () => {
    if (!orderId || !user) return;
    setIsCancelling(true);
    setCancelError(null);
    try {
      const idToken = await user.getIdToken();
      const response = await fetch(`/api/orders/${orderId}/cancel`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (!response.ok) {
        setCancelError('Could not cancel this order. Try again.');
        showToast('Could not cancel this order. Try again.', 'error');
        return;
      }
      setOrder((prev) => (prev ? { ...prev, status: 'cancelled' } : prev));
      setShowCancelConfirm(false);
      showToast('Order cancelled', 'success');
    } finally {
      setIsCancelling(false);
    }
  };

  // [FE-24] Copies the item's stored personalization into a fresh draft
  // (see POST /api/customizations/reorder for why it can't just reuse the
  // original personalizationId — that one is locked to the order it was
  // actually placed under) and adds it as a new cart line, so "reorder"
  // never means re-uploading or re-personalizing anything.
  const handleReorder = async (item: OrderItem, index: number) => {
    if (!orderId || !user) return;
    const key = `${item.personalizationId}-${index}`;
    setReorderingKey(key);
    try {
      const idToken = await user.getIdToken();
      const sessionId = getOrCreateSessionId();
      const response = await fetch('/api/customizations/reorder', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
          'X-Session-Id': sessionId,
        },
        body: JSON.stringify({ personalizationId: item.personalizationId }),
      });
      if (!response.ok) {
        showToast('Could not reorder this item. Try again.', 'error');
        return;
      }
      const body = await response.json();
      addItem({
        variantId: item.variantId,
        personalizationId: body.personalizationId,
        title: item.title,
        unitPriceSnapshot: item.unitPrice,
        qty: item.qty,
        ...(item.previewPath && { previewPath: item.previewPath }),
        ...(item.previewHidden && { previewHidden: true as const }),
        ...(productSlugs.get(item.productId) && { productSlug: productSlugs.get(item.productId) }),
      });
      showToast('Added to cart', 'success');
    } finally {
      setReorderingKey(null);
    }
  };

  const handleRequestReturn = async () => {
    if (!orderId || !user || !returnReason.trim()) return;
    // [FE-23] A damage claim needs at least one evidence photo — matches
    // the server's own requirement (POST /api/orders/[orderId]/returns),
    // checked here too so the customer sees why before submitting, not
    // just a generic 400 back.
    if (returnReasonCategory === 'damaged' && !returnEvidenceFile) {
      setReturnError('Please attach at least one photo of the damage.');
      return;
    }
    setIsSubmittingReturn(true);
    setReturnError(null);
    try {
      const idToken = await user.getIdToken();
      let evidencePaths: string[] = [];
      if (returnEvidenceFile) {
        setIsUploadingEvidence(true);
        try {
          const formData = new FormData();
          formData.set('file', returnEvidenceFile);
          const evidenceRes = await fetch(`/api/orders/${orderId}/returns/evidence`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${idToken}` },
            body: formData,
          });
          if (!evidenceRes.ok) {
            setReturnError('Could not upload the evidence photo — please try again.');
            return;
          }
          const evidenceBody = await evidenceRes.json();
          evidencePaths = [evidenceBody.path];
        } finally {
          setIsUploadingEvidence(false);
        }
      }
      const response = await fetch(`/api/orders/${orderId}/returns`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({
          reasonCategory: returnReasonCategory,
          reason: returnReason.trim(),
          preferredResolution: returnPreferredResolution,
          ...(evidencePaths.length > 0 && { evidencePaths }),
        }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        const message = body?.error ?? 'Could not submit your return request. Try again.';
        setReturnError(message);
        showToast(message, 'error');
        return;
      }
      const body = await response.json();
      setExistingReturn(body.return);
      setShowReturnForm(false);
      showToast('Return requested', 'success');
    } finally {
      setIsSubmittingReturn(false);
    }
  };

  return (
    <main className="mx-auto w-full max-w-shell px-4 md:px-6 py-6 md:py-8">
      {/* Breadcrumb */}
      <nav aria-label="Breadcrumb" className="text-xs text-ink/50 mb-4">
        <Link href="/" className="hover:text-ink">Home</Link>
        {' / '}
        <Link href="/orders" className="hover:text-ink">My orders</Link>
        {' / '}
        <span className="text-ink font-medium">Order tracking</span>
      </nav>

      <div className="mb-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl md:text-4xl font-bold text-ink mb-2">Your memories are in good hands.</h1>
          <p className="text-xs text-ink/60">
            Order {order.orderNo} · Placed {formatPlacedAt(order.placedAt)} · {PAYMENT_STATUS_LABEL[order.paymentStatus]} {formatPaise(order.total)}
          </p>
        </div>
        {order.paymentStatus === 'paid' && (
          <Link
            href={`/orders/${orderId}/invoice`}
            className="px-5 py-2.5 rounded-full border border-line bg-paper hover:bg-tint text-ink text-xs font-semibold transition-colors w-fit"
          >
            View invoice
          </Link>
        )}
      </div>

      {/* Photos the customer chose to send on WhatsApp after ordering. */}
      {(() => {
        const waiting = items.filter((i) => i.personalization?.state?.photosVia === 'whatsapp');
        if (waiting.length === 0 || order.paymentStatus !== 'paid' || !contact.whatsappDigits) return null;
        const lines = waiting.map((i) => `• ${i.title}`).join('\n');
        const message = `Hi KarthysGallery, here are the photos for my order ${order.orderNo}:\n${lines}`;
        return (
          <div className="mb-6 rounded-2xl border border-[#25D366]/40 bg-[#25D366]/10 p-4 md:p-5">
            <p className="font-display text-lg font-semibold text-ink">Send your photos on WhatsApp</p>
            <p className="mt-1 text-sm text-ink/75">
              You chose to send your photos after ordering. Tap below, then attach your photos in WhatsApp. Your order number {order.orderNo} is
              already in the message, and we start making your frame as soon as we receive them.
            </p>
            <a
              href={whatsappLink(contact, message)!}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 inline-flex h-12 items-center gap-2 rounded-full bg-[#25D366] px-6 text-sm font-semibold text-white shadow-sm transition-transform hover:scale-[1.02]"
            >
              Send photos on WhatsApp
            </a>
          </div>
        );
      })()}

      {/* Milestone Progress Card */}
      <div className="rounded-3xl bg-paper border border-line p-6 md:p-8 mb-8 shadow-sm">
        <div className="flex items-center justify-between gap-4 mb-3 flex-wrap">
          <h2 className="font-display text-xl font-bold text-ink">{statusHeadline(order.status)}</h2>
          <span className={`px-3 py-1 rounded-full text-xs font-semibold ${STATUS_CHIP_STYLES[order.status]}`}>
            {statusLabel(order.status)}
          </span>
        </div>

        {order.status === 'pending_payment' && (
          <p className="text-xs text-ink/70 font-medium mb-6">
            This order isn&apos;t confirmed until payment is complete.
            {order.paymentStatus === 'failed' ? ' Your last payment attempt failed.' : ''}{' '}
            <Link href="/checkout" className="text-accent font-semibold hover:underline">
              Return to checkout
            </Link>
          </p>
        )}
        {PRE_DISPATCH.has(order.status) && (
          <p className="text-xs text-ink/70 font-medium mb-6">Estimated dispatch: 3-5 working days</p>
        )}

        {/* Milestone Steps Bar */}
        <div className="py-4 border-t border-line">
          <OrderStatusTimeline status={order.status} />
        </div>

        {order.shipmentTracking && (
          <div className="mt-4 pt-4 border-t border-line text-xs text-ink/80 flex items-center gap-2">
            <span>Tracking: {order.shipmentTracking.provider} — {order.shipmentTracking.awbNumber}</span>
            {order.shipmentTracking.trackingUrl && (
              <a
                href={order.shipmentTracking.trackingUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-accent hover:underline font-semibold"
              >
                Track live →
              </a>
            )}
          </div>
        )}

        <div className="mt-4 pt-4 border-t border-line">
          <h3 className="text-xs font-semibold text-ink mb-2">Activity history</h3>
          <ul className="space-y-1 text-2xs text-ink/70">
            {!hasPendingPaymentEvent && (
              <li className="flex justify-between">
                <span>Order placed</span>
                <span>{formatPlacedAt(order.placedAt)}</span>
              </li>
            )}
            {events.map((ev, i) => (
              <li key={i} className="flex justify-between">
                <span>
                  {statusLabel(ev.status)}
                  {ev.note ? ` — ${ev.note}` : ''}
                  {ev.courier && <span className="ml-2">{ev.courier}</span>}
                  {ev.awbNumber && <span className="ml-2">{ev.awbNumber}</span>}
                </span>
                <span>{formatPlacedAt(ev.createdAt)}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="grid lg:grid-cols-[1fr_360px] gap-8 items-start">
        {/* Left: Items list & Actions */}
        <div className="space-y-6">
          <div className="rounded-3xl bg-paper border border-line p-6 shadow-sm">
            <h2 className="font-display text-lg font-bold text-ink mb-4">Items in your order</h2>
            <ul className="divide-y divide-line">
              {groupOrderItems(items, order.combos).map((group) => {
                if (group.kind === 'combo') {
                  return (
                    <li key={group.instanceId} className="py-4" data-testid="order-combo">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <h3 className="font-display text-base font-bold text-ink">{group.name}</h3>
                        <p className="text-sm font-semibold text-ink">
                          {group.price !== null ? formatPaise(group.price) : ''}
                          {group.mrp !== null && group.price !== null && group.mrp > group.price && (
                            <span className="ml-2 text-xs font-normal text-ink/45 line-through">{formatPaise(group.mrp)}</span>
                          )}
                        </p>
                      </div>
                      <p className="text-xs text-ink/60 mt-0.5">Combo offer · {group.frames.length} personalised frames</p>
                      <ul className="mt-3 space-y-2 rounded-2xl bg-tint p-3">
                        {group.frames.map(({ item, label, index }) => (
                          <li key={index} className="text-xs text-ink/80">
                            <span className="font-semibold text-ink">{label}</span>
                            {' · '}
                            {item.title}
                            {(item.sizeLabel || item.frameColour) && ` · ${[item.sizeLabel, item.frameColour].filter(Boolean).join(' · ')}`}
                            {item.personalization && (
                              <span className="text-ink/60">
                                {' · '}
                                {Object.keys(item.personalization.state.slots).length} photo
                                {Object.keys(item.personalization.state.slots).length === 1 ? '' : 's'}
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>
                      {group.slug && (
                        <Link
                          href={`/combo/${group.slug}`}
                          className="mt-3 inline-block px-4 py-2 rounded-full border border-line bg-paper hover:bg-tint text-ink text-xs font-semibold transition-colors"
                        >
                          Order this combo again
                        </Link>
                      )}
                    </li>
                  );
                }
                const { item, index: i } = group;
                const slug = productSlugs.get(item.productId);
                const key = `${item.personalizationId}-${i}`;
                return (
                  <li key={i} className="py-4 flex flex-col sm:flex-row gap-4 items-start justify-between">
                    <div>
                      <h3 className="font-display text-base font-bold text-ink">{item.title}</h3>
                      {(item.sizeLabel || item.frameColour || item.material || item.finish) && (
                        <p className="text-xs text-ink/70 mt-0.5">
                          {[item.sizeLabel, item.frameColour, item.material, item.finish === 'glitter' ? 'Glitter finish' : null, (item as { calendar?: boolean; calendarLabel?: string }).calendar ? `With ${(item as { calendarLabel?: string }).calendarLabel ?? 'daily calendar'}` : null].filter(Boolean).join(' · ')}
                        </p>
                      )}
                      <p className="text-xs text-ink/60 mt-0.5">Quantity: {item.qty} · {formatPaise(item.unitPrice ?? 0)} each</p>
                      {item.personalization && (
                        <p className="text-xs text-ink/60 mt-0.5">
                          Personalised ·{' '}
                          {Object.keys(item.personalization.state.slots).length} photo
                          {Object.keys(item.personalization.state.slots).length === 1 ? '' : 's'}
                          {Object.values(item.personalization.state.texts)
                            .map((t) => t.value.trim())
                            .filter(Boolean)
                            .map((v) => ` · “${v}”`)
                            .join('')}
                          {Object.values(item.personalization.state.dates ?? {})
                            .map((d) => ` · ${formatCalendarDate(d.date)}`)
                            .join('')}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-3">
                      {order.status === 'delivered' && (
                        <button
                          type="button"
                          onClick={() => handleReorder(item, i)}
                          disabled={reorderingKey === key}
                          className="px-4 py-2 rounded-full bg-gold hover:bg-gold-deep text-ink text-xs font-semibold transition-colors disabled:opacity-50"
                        >
                          {reorderingKey === key ? 'Adding…' : 'Reorder'}
                        </button>
                      )}
                      {slug && (
                        <Link
                          href={`/product/${slug}`}
                          className="px-4 py-2 rounded-full border border-line bg-paper hover:bg-tint text-ink text-xs font-semibold transition-colors"
                        >
                          Personalise again
                        </Link>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>

          {/* Cancellations & Returns */}
          {isCancellable && (
            <div className="p-6 rounded-3xl bg-field border border-line">
              <h3 className="font-display text-base font-bold text-ink mb-2">Need to cancel?</h3>
              <p className="text-xs text-ink/70 mb-4">
                You can cancel your order before it is printed and packed.
              </p>
              <button
                onClick={() => setShowCancelConfirm(true)}
                className="px-5 py-2.5 rounded-full border border-alert text-alert text-xs font-semibold hover:bg-alert hover:text-paper transition-colors"
              >
                Cancel order
              </button>
              {cancelError && <p className="text-xs text-alert mt-2">{cancelError}</p>}
              <ConfirmDialog
                isOpen={showCancelConfirm}
                title="Cancel this order?"
                message={
                  order.paymentStatus === 'paid'
                    ? "This can't be undone. A refund of your payment will be arranged to your original payment method."
                    : "This can't be undone. You haven't been charged for this order."
                }
                confirmLabel="Yes, cancel order"
                cancelLabel="Keep order"
                isLoading={isCancelling}
                onConfirm={handleCancel}
                onCancel={() => setShowCancelConfirm(false)}
              />
            </div>
          )}

          {order.status === 'delivered' && (
            <div className="p-6 rounded-3xl bg-field border border-line">
              <h3 className="font-display text-base font-bold text-ink mb-2">Returns & Exchanges</h3>
              {existingReturn ? (
                <div className="rounded-2xl border border-line bg-paper p-4 flex flex-col gap-1 text-xs">
                  <span className="font-semibold text-ink">{RETURN_STATUS_LABEL[existingReturn.status]}</span>
                  <span className="text-ink/60">&ldquo;{existingReturn.reason}&rdquo;</span>
                </div>
              ) : showReturnForm ? (
                <div className="space-y-4 pt-2">
                  <div>
                    <label htmlFor="return-reason-category" className="block text-2xs font-semibold text-ink mb-1">
                      What&apos;s the issue?
                    </label>
                    <select
                      id="return-reason-category"
                      value={returnReasonCategory}
                      onChange={(e) => setReturnReasonCategory(e.target.value as ReturnReasonCategory)}
                      className="w-full rounded-xl border border-line bg-paper px-3 py-2 text-xs text-ink focus:outline-none"
                    >
                      {Object.entries(RETURN_REASON_CATEGORY_LABEL).map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="return-reason" className="block text-2xs font-semibold text-ink mb-1">
                      Tell us more
                    </label>
                    <textarea
                      id="return-reason"
                      value={returnReason}
                      onChange={(e) => setReturnReason(e.target.value)}
                      rows={3}
                      className="w-full rounded-xl border border-line bg-paper px-3 py-2 text-xs text-ink focus:outline-none"
                    />
                  </div>

                  {returnReasonCategory === 'damaged' && (
                    <div>
                      <label htmlFor="return-evidence" className="block text-2xs font-semibold text-ink mb-1">
                        Photo of the damage (required)
                      </label>
                      <input
                        id="return-evidence"
                        type="file"
                        accept="image/*"
                        onChange={(e) => setReturnEvidenceFile(e.target.files?.[0] ?? null)}
                        className="text-xs text-ink"
                      />
                    </div>
                  )}

                  <div className="flex gap-4 items-center">
                    <span className="text-2xs font-semibold text-ink">Resolution:</span>
                    <label className="text-xs text-ink flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="radio"
                        name="res"
                        checked={returnPreferredResolution === 'refund'}
                        onChange={() => setReturnPreferredResolution('refund')}
                      />
                      Refund
                    </label>
                    <label className="text-xs text-ink flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="radio"
                        name="res"
                        checked={returnPreferredResolution === 'replacement'}
                        onChange={() => setReturnPreferredResolution('replacement')}
                      />
                      Replacement
                    </label>
                  </div>

                  {returnError && <p className="text-xs text-alert">{returnError}</p>}

                  <div className="flex gap-3">
                    <button
                      onClick={handleRequestReturn}
                      disabled={isSubmittingReturn || isUploadingEvidence}
                      className="px-5 py-2.5 rounded-full bg-gold hover:bg-gold-deep text-ink text-xs font-semibold transition-colors disabled:opacity-50"
                    >
                      {isUploadingEvidence ? 'Uploading…' : isSubmittingReturn ? 'Submitting…' : 'Submit return request'}
                    </button>
                    <button
                      onClick={() => setShowReturnForm(false)}
                      className="px-4 py-2.5 rounded-full border border-line bg-paper text-ink text-xs font-semibold"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  onClick={() => setShowReturnForm(true)}
                  className="px-5 py-2.5 rounded-full border border-line bg-paper hover:bg-tint text-ink text-xs font-semibold transition-colors"
                >
                  Return product
                </button>
              )}
            </div>
          )}
        </div>

        {/* Right: Delivery + order summary */}
        <div className="rounded-3xl bg-paper border border-line p-6 shadow-sm lg:sticky lg:top-32">
          <h2 className="font-display text-lg font-bold text-ink mb-4">Delivery to</h2>

          {(() => {
            const address = order.addressJson as StoredAddress | undefined;
            return (
              <div className="space-y-1 text-xs text-ink/80 mb-6">
                <p className="font-bold text-ink">{address?.recipientName || order.customerName || user.displayName || 'Customer'}</p>
                {address?.line1 && (
                  <p>
                    {address.line1}
                    {address.line2 ? `, ${address.line2}` : ''}
                  </p>
                )}
                {address?.city && (
                  <p>
                    {address.city}, {address.state} {address.pincode}
                  </p>
                )}
                {(address?.phone || user.phoneNumber) && <p>{address?.phone || user.phoneNumber}</p>}
                {address?.deliveryInstructions && <p className="text-ink/60">Note: {address.deliveryInstructions}</p>}
              </div>
            );
          })()}

          <h2 className="font-display text-lg font-bold text-ink mb-3">Order summary</h2>
          <dl className="space-y-1.5 text-xs mb-6">
            <div className="flex justify-between text-ink/70">
              <dt>Subtotal</dt>
              <dd className="font-medium text-ink">{formatPaise(order.subtotal)}</dd>
            </div>
            {order.discount > 0 && (
              <div className="flex justify-between text-accent">
                <dt>Discount{order.couponId ? ` (${order.couponId})` : ''}</dt>
                <dd className="font-medium">−{formatPaise(order.discount)}</dd>
              </div>
            )}
            <div className="flex justify-between text-ink/70">
              <dt>Shipping</dt>
              <dd className="font-medium text-ink">{order.shipping === 0 ? 'Free' : formatPaise(order.shipping)}</dd>
            </div>
            {order.taxLines?.map((tax, i) => (
              <div key={i} className="flex justify-between text-ink/50 text-2xs">
                <dt>Includes GST ({tax.rate}%)</dt>
                <dd>{formatPaise(tax.amount)}</dd>
              </div>
            ))}
            <div className="flex justify-between items-baseline pt-2 mt-1 border-t border-line">
              <dt className="font-display text-sm font-bold text-ink">Total</dt>
              <dd className="font-display text-lg font-bold text-ink">{formatPaise(order.total)}</dd>
            </div>
            <div className="flex justify-between text-ink/70 pt-1">
              <dt>Payment</dt>
              <dd className="font-semibold text-ink">{PAYMENT_STATUS_LABEL[order.paymentStatus]}</dd>
            </div>
          </dl>

          <div className="pt-4 border-t border-line">
            <p className="text-xs text-ink/60 mb-3">
              Questions about your frame? We&apos;re here to help.
            </p>
            {(contact.supportEmail || contact.whatsappDigits) && (
              <a
                href={contact.supportEmail ? `mailto:${contact.supportEmail}` : whatsappLink(contact, 'Hi, I need help with an order.')!}
                className="block w-full py-2.5 rounded-full border border-line bg-paper hover:bg-tint text-ink text-center text-xs font-semibold transition-colors"
              >
                Contact support
              </a>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}
