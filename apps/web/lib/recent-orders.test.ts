import { describe, it, expect } from 'vitest';
import { displayCity, displayFirstName, timeAgo, toRecentOrder } from './recent-orders';

const now = new Date('2026-12-08T10:00:00.000Z');
const paid = (over: Record<string, unknown> = {}) => ({
  status: 'print_rendering',
  paymentStatus: 'paid',
  placedAt: '2026-12-08T09:59:30.000Z',
  total: 61500,
  addressJson: { recipientName: 'mani kandan', city: 'chennai' },
  ...over,
});

describe('recent orders (real orders only, privacy-safe)', () => {
  it('shows only the first name and city, with the real time', () => {
    expect(toRecentOrder(paid(), now)).toEqual({ name: 'Mani', city: 'Chennai', placedAt: '2026-12-08T09:59:30.000Z' });
  });
  it('reads a Firestore Timestamp placedAt (how live orders store it)', () => {
    const ts = { toMillis: () => Date.parse('2026-12-08T09:59:30.000Z') };
    expect(toRecentOrder(paid({ placedAt: ts }), now)?.placedAt).toBe('2026-12-08T09:59:30.000Z');
  });
  it('never shows unpaid, cancelled or refunded orders', () => {
    expect(toRecentOrder(paid({ paymentStatus: 'pending' }), now)).toBeNull();
    expect(toRecentOrder(paid({ status: 'cancelled' }), now)).toBeNull();
    expect(toRecentOrder(paid({ paymentStatus: 'refunded' }), now)).toBeNull();
  });
  it('leaves out the shop’s own test orders', () => {
    expect(toRecentOrder(paid({ couponId: 'ALLWIN99', total: 444 }), now)).toBeNull();
    expect(toRecentOrder(paid({ total: 444 }), now)).toBeNull();
  });
  it('leaves out orders older than 7 days or dated in the future', () => {
    expect(toRecentOrder(paid({ placedAt: '2026-11-30T09:00:00.000Z' }), now)).toBeNull();
    expect(toRecentOrder(paid({ placedAt: '2026-12-09T10:00:00.000Z' }), now)).toBeNull();
  });
  it('needs a real-looking first name and city, else the order is not shown', () => {
    expect(toRecentOrder(paid({ addressJson: { recipientName: 'K', city: 'Chennai' } }), now)).toBeNull();
    expect(toRecentOrder(paid({ addressJson: { recipientName: 'Priya', city: '' } }), now)).toBeNull();
    expect(displayFirstName('  priya  raman ')).toBe('Priya');
    expect(displayFirstName('A1 Studio')).toBeNull();
    expect(displayCity('krishnankovil')).toBe('Krishnankovil');
    expect(displayCity('600001')).toBeNull();
  });
  it('labels time honestly: only the last 2 minutes are "Just now"', () => {
    expect(timeAgo('2026-12-08T09:59:30.000Z', now)).toBe('Just now');
    expect(timeAgo('2026-12-08T09:55:00.000Z', now)).toBe('5 minutes ago');
    expect(timeAgo('2026-12-08T08:30:00.000Z', now)).toBe('1 hour ago');
    expect(timeAgo('2026-12-07T08:00:00.000Z', now)).toBe('Yesterday');
    expect(timeAgo('2026-12-04T08:00:00.000Z', now)).toBe('4 days ago');
  });
});
