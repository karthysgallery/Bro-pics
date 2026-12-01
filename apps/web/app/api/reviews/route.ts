import 'server-only';
import { NextResponse } from 'next/server';
import { getFirestore } from 'firebase-admin/firestore';
import { getAdminApp } from '../../../lib/firebase-admin';
import { getUserIdFromAuthHeader } from '../../../lib/verify-id-token';
import { findVerifiedPurchase } from '../../../lib/order-lookup';
import { checkRateLimit } from '../../../lib/rate-limit';
import { ReviewSchema } from '@bro-pics/shared';
import { getStorage } from 'firebase-admin/storage';
import { validReviewPhotos, validReviewVideos } from '../../../lib/review-photos';

export async function POST(request: Request): Promise<NextResponse> {
  const rateLimit = checkRateLimit(request, 'write');
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { error: 'Too many requests, please try again shortly' },
      { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfterSeconds) } }
    );
  }

  const userId = await getUserIdFromAuthHeader(request);
  if (!userId) {
    return NextResponse.json({ error: 'Sign in required' }, { status: 401 });
  }

  const body = await request.json();
  const productId = typeof body?.productId === 'string' ? body.productId : null;
  const rating = typeof body?.rating === 'number' ? body.rating : null;
  const title = typeof body?.title === 'string' ? body.title.trim().slice(0, 120) : '';
  const reviewBody = typeof body?.body === 'string' ? body.body.trim() : null;
  const authorName = typeof body?.authorName === 'string' ? body.authorName.trim().replace(/\s+/g, ' ').slice(0, 40) : '';

  if (!productId || rating === null || !reviewBody) {
    return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
  }
  if (reviewBody.length > 2000) {
    return NextResponse.json({ error: 'Your review is too long (2000 characters at most).' }, { status: 400 });
  }
  // Photos: only ones this customer uploaded (their own review folder), at most five, and they must exist.
  const media = validReviewPhotos(body?.media, userId);
  if (!media) return NextResponse.json({ error: 'Those photos cannot be added to a review.' }, { status: 400 });
  if (media.length) {
    const bucket = getStorage(getAdminApp()).bucket();
    const found = await Promise.all(media.map((p) => bucket.file(p).exists().then(([e]) => e)));
    if (found.some((e) => !e)) return NextResponse.json({ error: 'A photo did not finish uploading. Add it again.' }, { status: 400 });
  }
  const videos = validReviewVideos(body?.videos, userId);
  if (!videos) return NextResponse.json({ error: 'Those videos cannot be added to a review.' }, { status: 400 });
  if (videos.length) {
    const bucket = getStorage(getAdminApp()).bucket();
    const found = await Promise.all(videos.map((p) => bucket.file(p).exists().then(([e]) => e)));
    if (found.some((e) => !e)) return NextResponse.json({ error: 'A video did not finish uploading. Add it again.' }, { status: 400 });
  }
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return NextResponse.json({ error: 'rating must be an integer from 1 to 5' }, { status: 400 });
  }

  const db = getFirestore(getAdminApp());

  const productDoc = await db.collection('products').doc(productId).get();
  if (!productDoc.exists) {
    return NextResponse.json({ error: 'Unknown productId' }, { status: 404 });
  }

  const existingSnapshot = await db
    .collection('reviews')
    .where('userId', '==', userId)
    .where('productId', '==', productId)
    .limit(1)
    .get();
  if (!existingSnapshot.empty) {
    return NextResponse.json({ error: 'You have already reviewed this product' }, { status: 409 });
  }

  const verifiedPurchase = await findVerifiedPurchase(db, userId, productId);

  const reviewRef = db.collection('reviews').doc();
  const review = ReviewSchema.parse({
    id: reviewRef.id,
    productId,
    userId,
    ...(verifiedPurchase && { orderId: verifiedPurchase.orderId }),
    rating,
    title,
    body: reviewBody,
    ...(authorName && { authorName }),
    media,
    ...(videos.length && { videos }),
    isVerified: verifiedPurchase !== null,
    status: 'pending',
    createdAt: new Date(),
  });

  await reviewRef.set(review);

  return NextResponse.json({ id: reviewRef.id, status: 'pending' }, { status: 200 });
}
