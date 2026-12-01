import 'server-only';
import { NextResponse } from 'next/server';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { getAdminApp } from '../../../../../lib/firebase-admin';
import { getUserIdFromAuthHeader } from '../../../../../lib/verify-id-token';
import { checkRateLimit } from '../../../../../lib/rate-limit';

const REASONS = ['offensive', 'spam', 'not_about_product', 'personal_info', 'other'] as const;

/** A signed-in customer reports a review. Once per customer per review; staff see the count and reasons. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const rateLimit = checkRateLimit(request, 'write');
  if (!rateLimit.allowed) return NextResponse.json({ error: 'Too many requests, please try again shortly' }, { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfterSeconds) } });
  const userId = await getUserIdFromAuthHeader(request);
  if (!userId) return NextResponse.json({ error: 'Sign in to report a review.' }, { status: 401 });
  const { id } = await params;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return NextResponse.json({ error: 'Review not found' }, { status: 404 });
  const body = (await request.json().catch(() => null)) as { reason?: unknown; note?: unknown } | null;
  const reason = REASONS.find((r) => r === body?.reason);
  if (!reason) return NextResponse.json({ error: 'Choose why you are reporting this review.' }, { status: 400 });
  const note = typeof body?.note === 'string' ? body.note.trim().slice(0, 300) : '';

  const db = getFirestore(getAdminApp());
  const reviewRef = db.collection('reviews').doc(id);
  const reportRef = db.collection('reviewReports').doc(`${id}_${userId}`);
  const result = await db.runTransaction(async (tx) => {
    const [review, existing] = await Promise.all([tx.get(reviewRef), tx.get(reportRef)]);
    if (!review.exists || (review.data() as { status?: string }).status !== 'approved') return 'not_found' as const;
    if (existing.exists) return 'already' as const;
    tx.create(reportRef, { reviewId: id, userId, reason, ...(note && { note }), at: new Date().toISOString() });
    tx.update(reviewRef, { reportCount: FieldValue.increment(1) });
    return 'ok' as const;
  });
  if (result === 'not_found') return NextResponse.json({ error: 'Review not found' }, { status: 404 });
  return NextResponse.json({ reported: true, alreadyReported: result === 'already' }, { status: 200 });
}
