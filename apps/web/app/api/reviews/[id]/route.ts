import 'server-only';
import { NextResponse } from 'next/server';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { getAdminApp } from '../../../../lib/firebase-admin';
import { getUserIdFromAuthHeader } from '../../../../lib/verify-id-token';
import { checkRateLimit } from '../../../../lib/rate-limit';
import { validReviewPhotos, validReviewVideos } from '../../../../lib/review-photos';

/**
 * A customer edits their own review. The edited review goes back to "waiting for approval" (an approved review is
 * taken off the shop until staff approve the new text). A review staff hid or rejected cannot be edited.
 * The verified-purchase badge is never changed here: it comes only from the customer's paid order.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const rateLimit = checkRateLimit(request, 'write');
  if (!rateLimit.allowed) return NextResponse.json({ error: 'Too many requests, please try again shortly' }, { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfterSeconds) } });
  const userId = await getUserIdFromAuthHeader(request);
  if (!userId) return NextResponse.json({ error: 'Sign in required' }, { status: 401 });
  const { id } = await params;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return NextResponse.json({ error: 'Review not found' }, { status: 404 });

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const rating = body?.rating;
  const text = typeof body?.body === 'string' ? body.body.trim() : '';
  if (typeof rating !== 'number' || !Number.isInteger(rating) || rating < 1 || rating > 5) return NextResponse.json({ error: 'Choose 1 to 5 stars.' }, { status: 400 });
  if (!text) return NextResponse.json({ error: 'Write a few words about your frame.' }, { status: 400 });
  if (text.length > 2000) return NextResponse.json({ error: 'Your review is too long (2000 characters at most).' }, { status: 400 });
  const title = typeof body?.title === 'string' ? body.title.trim().slice(0, 120) : '';
  const authorName = typeof body?.authorName === 'string' ? body.authorName.trim().replace(/\s+/g, ' ').slice(0, 40) : '';
  const media = validReviewPhotos(body?.media, userId);
  const videos = validReviewVideos(body?.videos, userId);
  if (!media || !videos) return NextResponse.json({ error: 'Those photos or videos cannot be added to a review.' }, { status: 400 });

  const db = getFirestore(getAdminApp());
  const ref = db.collection('reviews').doc(id);
  const snap = await ref.get();
  const current = snap.exists ? (snap.data() as { userId?: string; status?: string; media?: string[]; videos?: string[] }) : null;
  if (!current || current.userId !== userId) return NextResponse.json({ error: 'Review not found' }, { status: 404 });
  if (current.status === 'hidden' || current.status === 'rejected') return NextResponse.json({ error: 'This review can no longer be edited. Message us on WhatsApp if something needs changing.' }, { status: 409 });

  const added = [...media, ...videos].filter((p) => ![...(current.media ?? []), ...(current.videos ?? [])].includes(p));
  if (added.length) {
    const bucket = getStorage(getAdminApp()).bucket();
    const found = await Promise.all(added.map((p) => bucket.file(p).exists().then(([e]) => e)));
    if (found.some((e) => !e)) return NextResponse.json({ error: 'A photo or video did not finish uploading. Add it again.' }, { status: 400 });
  }

  const now = new Date().toISOString();
  await ref.update({
    rating,
    title,
    body: text,
    authorName: authorName || FieldValue.delete(),
    media,
    videos,
    status: 'pending',
    editedAt: now,
  });
  await ref.collection('history').add({ action: 'customer_edit', from: current.status ?? null, to: 'pending', by: 'customer', at: now });
  return NextResponse.json({ id, status: 'pending' }, { status: 200 });
}
