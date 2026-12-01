import 'server-only';
import { NextResponse } from 'next/server';
import { getStorage } from 'firebase-admin/storage';
import { getAdminApp } from '../../../../lib/firebase-admin';
import { getUserIdFromAuthHeader } from '../../../../lib/verify-id-token';
import { checkRateLimit } from '../../../../lib/rate-limit';
import { REVIEW_VIDEO_MAX_BYTES, reviewVideoPrefix, sniffVideo } from '../../../../lib/review-photos';

/**
 * A short video for a customer's review (signed-in customers only). The file's real type is read from its first
 * bytes (MP4, MOV or WebM only; the name and the browser's claimed type are ignored). Stored under the customer's own
 * review folder; shown on the shop only once staff approve the review.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const rateLimit = checkRateLimit(request, 'upload');
  if (!rateLimit.allowed) {
    return NextResponse.json({ error: 'Too many uploads at once. Please wait a moment and try again.' }, { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfterSeconds) } });
  }
  const userId = await getUserIdFromAuthHeader(request);
  if (!userId) return NextResponse.json({ error: 'Sign in to add a video to your review.' }, { status: 401 });

  const length = Number(request.headers.get('content-length') ?? 0);
  if (length > REVIEW_VIDEO_MAX_BYTES + 64 * 1024) {
    return NextResponse.json({ error: `This video is too large (limit ${REVIEW_VIDEO_MAX_BYTES / (1024 * 1024)} MB). Try a shorter clip.` }, { status: 413 });
  }
  const form = await request.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File)) return NextResponse.json({ error: 'Choose a video.' }, { status: 400 });
  if (file.size > REVIEW_VIDEO_MAX_BYTES) {
    return NextResponse.json({ error: `This video is too large (limit ${REVIEW_VIDEO_MAX_BYTES / (1024 * 1024)} MB). Try a shorter clip.` }, { status: 413 });
  }
  const bytes = Buffer.from(await file.arrayBuffer());
  const kind = sniffVideo(bytes.subarray(0, 16));
  if (!kind) return NextResponse.json({ error: 'This file is not a video we can show. Use an MP4, MOV or WebM video.' }, { status: 415 });

  const path = `${reviewVideoPrefix(userId)}${crypto.randomUUID()}.${kind.ext}`;
  await getStorage(getAdminApp())
    .bucket()
    .file(path)
    .save(bytes, { contentType: kind.contentType, resumable: false, metadata: { cacheControl: 'public, max-age=31536000', contentDisposition: 'inline' } });
  return NextResponse.json({ path }, { status: 200 });
}
