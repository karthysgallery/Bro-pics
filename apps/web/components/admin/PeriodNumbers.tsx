'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '../../lib/auth-context';
import { formatPaise } from '../../lib/format-price';

interface Growth {
  days: number;
  orders: { paid: number; unpaid: number; revenue: number; averageOrder: number };
  delivery: { income: number; freeDeliveryOrders: number };
  offers: { discountGiven: number; couponOrders: number; topCoupons: Array<{ code: string; uses: number; discount: number }> };
  recovery: { carts: number; reminded: number; recovered: number; recoveredValue: number };
  reviews: { received: number; approved: number; averageRating: number | null; reported: number; waiting: number };
}

/** Dashboard numbers for a period, all from real orders, recoveries and reviews. Hidden for staff without reports access. */
export function PeriodNumbers() {
  const { user } = useAuth();
  const [days, setDays] = useState(30);
  const [data, setData] = useState<Growth | null>(null);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    void (async () => {
      const token = await user.getIdToken();
      const res = await fetch(`/api/admin/dashboard/growth?days=${days}`, { headers: { Authorization: `Bearer ${token}` } });
      if (cancelled) return;
      if (res.status === 403) return setHidden(true);
      if (res.ok) setData((await res.json()) as Growth);
    })().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [user, days]);

  if (hidden) return null;
  const cards: Array<{ label: string; value: string; note: string; href?: string }> = data
    ? [
        { label: 'Sales', value: formatPaise(data.orders.revenue), note: `${data.orders.paid} paid orders · average ${formatPaise(data.orders.averageOrder)}`, href: '/admin/orders' },
        { label: 'Delivery income', value: formatPaise(data.delivery.income), note: `${data.delivery.freeDeliveryOrders} orders delivered free`, href: '/admin/delivery/rules' },
        { label: 'Discounts given', value: formatPaise(data.offers.discountGiven), note: `${data.offers.couponOrders} orders used a coupon`, href: '/admin/coupons' },
        { label: 'Recovered carts', value: formatPaise(data.recovery.recoveredValue), note: `${data.recovery.recovered} paid after a reminder · ${data.recovery.carts} carts left`, href: '/admin/recovery' },
        {
          label: 'Reviews',
          value: data.reviews.averageRating !== null ? `${data.reviews.averageRating} ★` : String(data.reviews.received),
          note: `${data.reviews.received} new · ${data.reviews.waiting} waiting${data.reviews.reported ? ` · ${data.reviews.reported} reported` : ''}`,
          href: '/admin/reviews',
        },
        { label: 'Not paid', value: String(data.orders.unpaid), note: 'orders started but not paid', href: '/admin/payments' },
      ]
    : [];

  return (
    <section aria-label="Period numbers" className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-bold text-ink">Last {days} days</h2>
        <div className="flex gap-1 text-2xs">
          {[7, 30, 90].map((d) => (
            <button key={d} type="button" onClick={() => setDays(d)} aria-pressed={days === d} className={`rounded-full px-2.5 py-1 font-semibold ${days === d ? 'bg-ink text-paper' : 'border border-line text-ink/70'}`}>
              {d} days
            </button>
          ))}
        </div>
      </div>
      {!data ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-24 animate-pulse rounded-xl border border-line bg-paper" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
          {cards.map((k) => (
            <Link key={k.label} href={k.href ?? '#'} className="rounded-xl border border-line bg-paper p-4 hover:border-ink/40">
              <p className="text-xs font-medium text-ink/60">{k.label}</p>
              <p className="mt-1 font-display text-2xl font-bold tracking-tight text-ink">{k.value}</p>
              <p className="mt-0.5 text-2xs text-ink/50">{k.note}</p>
            </Link>
          ))}
        </div>
      )}
      {data && data.offers.topCoupons.length > 0 && (
        <p className="text-2xs text-ink/55">Most used coupons: {data.offers.topCoupons.map((c) => `${c.code} (${c.uses})`).join(', ')}</p>
      )}
    </section>
  );
}
