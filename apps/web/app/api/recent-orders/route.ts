import { NextRequest, NextResponse } from 'next/server';
import { getFirestore } from 'firebase-admin/firestore';
import { checkRateLimit } from '../../../lib/rate-limit';
import { getAdminApp } from '../../../lib/firebase-admin';
import { getRecentOrders } from '../../../lib/recent-orders';

/**
 * Real recent paid orders for the "Order placed" notice: first name, city and order time only (no ids, numbers,
 * addresses or amounts). Cached for a minute at the edge.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const rateLimit = checkRateLimit(request, 'read');
  if (!rateLimit.allowed) return NextResponse.json({ orders: [] }, { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfterSeconds) } });
  try {
    const orders = await getRecentOrders(getFirestore(getAdminApp()));
    return NextResponse.json({ orders }, { headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=120' } });
  } catch {
    return NextResponse.json({ orders: [] });
  }
}
