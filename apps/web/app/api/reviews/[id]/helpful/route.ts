import 'server-only';
import { NextResponse } from 'next/server';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { getAdminApp } from '../../../../../lib/firebase-admin';
import { getUserIdFromAuthHeader } from '../../../../../lib/verify-id-token';
import { checkRateLimit } from '../../../../../lib/rate-limit';

/** "Helpful": one vote per signed-in customer per review; sending it again takes the vote back. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const rateLimit = checkRateLimit(request, 'write');
  if (!rateLimit.allowed) return NextResponse.json({ error: 'Too many requests, please try again shortly' }, { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfterSeconds) } });
  const userId = await getUserIdFromAuthHeader(request);
  if (!userId) return NextResponse.json({ error: 'Sign in to mark a review helpful.' }, { status: 401 });
  const { id } = await params;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return NextResponse.json({ error: 'Review not found' }, { status: 404 });

  const db = getFirestore(getAdminApp());
  const reviewRef = db.collection('reviews').doc(id);
  const voteRef = db.collection('reviewVotes').doc(`${id}_${userId}`);
  const result = await db.runTransaction(async (tx) => {
    const [review, vote] = await Promise.all([tx.get(reviewRef), tx.get(voteRef)]);
    if (!review.exists || (review.data() as { status?: string }).status !== 'approved') return null;
    const count = (review.data() as { helpfulCount?: number }).helpfulCount ?? 0;
    if ((review.data() as { userId?: string }).userId === userId) return { voted: false, count, own: true };
    if (vote.exists) {
      tx.delete(voteRef);
      tx.update(reviewRef, { helpfulCount: FieldValue.increment(-1) });
      return { voted: false, count: Math.max(0, count - 1) };
    }
    tx.create(voteRef, { reviewId: id, userId, at: new Date().toISOString() });
    tx.update(reviewRef, { helpfulCount: FieldValue.increment(1) });
    return { voted: true, count: count + 1 };
  });
  if (!result) return NextResponse.json({ error: 'Review not found' }, { status: 404 });
  if ('own' in result) return NextResponse.json({ error: 'You cannot vote on your own review.' }, { status: 400 });
  return NextResponse.json(result, { status: 200 });
}
