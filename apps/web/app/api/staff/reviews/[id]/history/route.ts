import 'server-only';
import { NextResponse } from 'next/server';
import { getFirestore } from 'firebase-admin/firestore';
import { getAdminApp } from '../../../../../../lib/firebase-admin';
import { requirePermission } from '../../../../../../lib/require-permission';
import { checkRateLimit } from '../../../../../../lib/rate-limit';

/** A review's moderation history and the reports customers sent about it (staff only). */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const rateLimit = checkRateLimit(request, 'staff');
  if (!rateLimit.allowed) return NextResponse.json({ error: 'Too many requests, please try again shortly' }, { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfterSeconds) } });
  const permission = await requirePermission(request, 'reviews:moderate');
  if (!permission.ok) return NextResponse.json({ error: 'Staff access required' }, { status: permission.status });
  const { id } = await params;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return NextResponse.json({ error: 'Review not found' }, { status: 404 });
  const db = getFirestore(getAdminApp());
  const [history, reports] = await Promise.all([
    db.collection('reviews').doc(id).collection('history').orderBy('at', 'desc').limit(50).get(),
    db.collection('reviewReports').where('reviewId', '==', id).limit(50).get(),
  ]);
  return NextResponse.json({
    history: history.docs.map((d) => {
      const h = d.data() as { action: string; from?: string; to?: string; by?: string; at: string; note?: string };
      return { action: h.action, from: h.from ?? null, to: h.to ?? null, by: h.by === 'customer' ? 'customer' : 'staff', at: h.at, note: h.note ?? null };
    }),
    reports: reports.docs.map((d) => {
      const r = d.data() as { reason: string; note?: string; at: string };
      return { reason: r.reason, note: r.note ?? null, at: r.at };
    }),
  });
}
