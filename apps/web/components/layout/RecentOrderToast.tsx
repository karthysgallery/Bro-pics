'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { timeAgo, type RecentOrder } from '../../lib/recent-orders';

/** Pages where nothing may sit over the buttons: the cart, checkout, payment and account pages. */
const QUIET = [/^\/cart/, /^\/checkout/, /^\/continue/, /^\/account/, /^\/orders?\//, /^\/payment/];
const FIRST_DELAY_MS = 12_000;
const SHOW_MS = 6_000;
const GAP_MS = 35_000;
const PER_VISIT = 3;
const REFRESH_MS = 5 * 60_000;
const CLOSED_KEY = 'kg_recent_orders_closed';
const SEEN_KEY = 'kg_recent_orders_seen';

const keyOf = (o: RecentOrder) => `${o.placedAt}|${o.city}`;

function readSet(key: string): Set<string> {
  try {
    return new Set(JSON.parse(sessionStorage.getItem(key) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

/**
 * "Just now · Order placed — Mani from Chennai": real paid orders only (first name, city and the real time), one at a
 * time, a few per visit, each order at most once per visit. Closing it hides it for the rest of the visit. Never on
 * the cart, checkout or account pages, and it sits clear of the WhatsApp button and the phone's Add to cart bar.
 */
export function RecentOrderToast() {
  const pathname = usePathname() ?? '/';
  const quiet = QUIET.some((r) => r.test(pathname));
  const [orders, setOrders] = useState<RecentOrder[]>([]);
  const [shown, setShown] = useState<RecentOrder | null>(null);
  const [now, setNow] = useState(() => new Date());
  const count = useRef(0);

  useEffect(() => {
    let alive = true;
    const load = () =>
      fetch('/api/recent-orders')
        .then((r) => (r.ok ? r.json() : { orders: [] }))
        .then((d: { orders?: RecentOrder[] }) => alive && setOrders(Array.isArray(d.orders) ? d.orders : []))
        .catch(() => {});
    void load();
    const id = setInterval(load, REFRESH_MS);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  useEffect(() => {
    if (quiet || orders.length === 0) return;
    let closed = false;
    try {
      closed = sessionStorage.getItem(CLOSED_KEY) === '1';
    } catch {}
    if (closed) return;
    let hideTimer: ReturnType<typeof setTimeout> | undefined;
    const next = () => {
      if (count.current >= PER_VISIT) return;
      // Wait while the cookie bar is open: it sits on the same corner and would hide the note.
      if (document.querySelector('[aria-label="Cookie consent"]')) return;
      const seen = readSet(SEEN_KEY);
      const order = orders.find((o) => !seen.has(keyOf(o)));
      if (!order) return;
      seen.add(keyOf(order));
      try {
        sessionStorage.setItem(SEEN_KEY, JSON.stringify([...seen]));
      } catch {}
      count.current += 1;
      setNow(new Date());
      setShown(order);
      hideTimer = setTimeout(() => setShown(null), SHOW_MS);
    };
    // First note 12 s in; while the cookie bar is still open, look again every few seconds.
    let first: ReturnType<typeof setTimeout>;
    const tryFirst = () => {
      if (document.querySelector('[aria-label="Cookie consent"]')) first = setTimeout(tryFirst, 4_000);
      else next();
    };
    first = setTimeout(tryFirst, FIRST_DELAY_MS);
    const loop = setInterval(next, GAP_MS);
    return () => {
      clearTimeout(first);
      clearInterval(loop);
      if (hideTimer) clearTimeout(hideTimer);
    };
  }, [orders, quiet]);

  if (quiet || !shown) return null;

  const close = () => {
    setShown(null);
    count.current = PER_VISIT;
    try {
      sessionStorage.setItem(CLOSED_KEY, '1');
    } catch {}
  };

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="recent-order"
      className="recent-order fixed bottom-4 left-3 z-30 w-[min(17.5rem,calc(100vw-6rem))] animate-[recent-order-in_0.35s_ease-out] rounded-2xl border border-line bg-paper/95 p-3 pr-8 shadow-lg backdrop-blur-md md:bottom-6 md:left-6"
    >
      <p className="flex items-center gap-1.5 text-[11px] font-semibold text-[#1f9d55]">
        <span className="h-1.5 w-1.5 rounded-full bg-[#1f9d55]" aria-hidden="true" />
        {timeAgo(shown.placedAt, now)} · Order placed
      </p>
      <p className="mt-0.5 text-sm font-bold text-ink">
        {shown.name} <span className="font-normal text-ink/65">from {shown.city}</span>
      </p>
      <button type="button" onClick={close} aria-label="Close" className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full text-ink/45 hover:bg-tint hover:text-ink">
        <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
          <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
        </svg>
      </button>
    </div>
  );
}
