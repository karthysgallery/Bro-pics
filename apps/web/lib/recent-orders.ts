import type { Firestore } from 'firebase-admin/firestore';

/** What the shop shows about one real recent order: a first name, a city and when it was placed. Nothing else. */
export interface RecentOrder {
  name: string;
  city: string;
  placedAt: string;
}

/** How far back "recent" goes. Older orders are never shown. */
export const RECENT_ORDER_WINDOW_DAYS = 7;
const SHOWN = 8;
const DONE = new Set(['cancelled', 'refunded', 'returned', 'failed', 'rto', 'rto_delivered']);

const titleCase = (s: string) => s.toLowerCase().replace(/(^|[\s-])\p{L}/gu, (m) => m.toUpperCase());

/** A first name only: letters, 2–14 long; anything else (initials, numbers, emoji, a business name) gives null. */
export function displayFirstName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const first = raw.trim().split(/\s+/)[0] ?? '';
  const letters = first.replace(/[.,]/g, '');
  if (!/^\p{L}{2,14}$/u.test(letters)) return null;
  return titleCase(letters);
}

/** A city name: letters, spaces, dots and hyphens, up to 30 long; anything else gives null. */
export function displayCity(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const city = raw.trim().replace(/\s+/g, ' ');
  if (!/^[\p{L}][\p{L} .-]{1,29}$/u.test(city)) return null;
  return titleCase(city);
}

type OrderDoc = {
  status?: unknown;
  paymentStatus?: unknown;
  placedAt?: unknown;
  couponId?: unknown;
  total?: unknown;
  customerName?: unknown;
  addressJson?: { recipientName?: unknown; city?: unknown } | null;
};

/**
 * One order as shown, or null when it must not be shown: not paid, cancelled/refunded, outside the window, a shop
 * test (the owner's ALLWIN test coupons or a total under ₹100), or without a usable first name and city.
 */
export function toRecentOrder(o: OrderDoc, now: Date): RecentOrder | null {
  if (o.paymentStatus !== 'paid') return null;
  if (typeof o.status === 'string' && DONE.has(o.status)) return null;
  if (typeof o.couponId === 'string' && /^ALLWIN/i.test(o.couponId)) return null;
  if (typeof o.total !== 'number' || o.total < 10_000) return null;
  const at = placedAtMs(o.placedAt);
  if (!Number.isFinite(at) || at > now.getTime() + 60_000 || now.getTime() - at > RECENT_ORDER_WINDOW_DAYS * 86_400_000) return null;
  const name = displayFirstName(o.addressJson?.recipientName) ?? displayFirstName(o.customerName);
  const city = displayCity(o.addressJson?.city);
  if (!name || !city) return null;
  return { name, city, placedAt: new Date(at).toISOString() };
}

/** The newest real paid orders (at most 8, last 7 days), newest first. */
export async function getRecentOrders(db: Firestore, now: Date = new Date()): Promise<RecentOrder[]> {
  const snap = await db.collection('orders').orderBy('placedAt', 'desc').limit(60).get();
  const out: RecentOrder[] = [];
  for (const d of snap.docs) {
    const shown = toRecentOrder(d.data() as OrderDoc, now);
    if (shown) out.push(shown);
    if (out.length >= SHOWN) break;
  }
  return out;
}

/** "Just now", "5 minutes ago", "3 hours ago", "Yesterday", "4 days ago": always from the real order time. */
/** Orders store placedAt as a Firestore Timestamp (live) or an ISO string (older/seeded data). */
function placedAtMs(v: unknown): number {
  if (typeof v === 'string') return Date.parse(v);
  if (v instanceof Date) return v.getTime();
  if (v && typeof (v as { toMillis?: unknown }).toMillis === 'function') return (v as { toMillis: () => number }).toMillis();
  return NaN;
}

export function timeAgo(placedAt: string, now: Date): string {
  const mins = Math.max(0, Math.floor((now.getTime() - Date.parse(placedAt)) / 60_000));
  if (mins < 2) return 'Just now';
  if (mins < 60) return `${mins} minutes ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return hours === 1 ? '1 hour ago' : `${hours} hours ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? 'Yesterday' : `${days} days ago`;
}
