import 'server-only';
import { NextResponse } from 'next/server';
import { getStorage } from 'firebase-admin/storage';
import sharp from 'sharp';
import { getAdminApp } from '../../../../lib/firebase-admin';
import { getUserIdFromAuthHeader } from '../../../../lib/verify-id-token';
import { checkRateLimit } from '../../../../lib/rate-limit';
import { REVIEW_PHOTO_MAX_BYTES, reviewPhotoPrefix } from '../../../../lib/review-photos';

/**
 * A photo for a customer's review (signed-in customers only). The picture is re-encoded on the server (EXIF and
 * location stripped, at most 1600 px, JPEG) and stored under the customer's own review folder; the review itself
 * (POST /api/reviews) can only attach photos from that folder. Shown on the shop only once the review is approved.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const rateLimit = checkRateLimit(request, 'upload');
  if (!rateLimit.allowed) {
    return NextResponse.json({ error: 'Too many photos at once. Please wait a moment and try again.' }, { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfterSeconds) } });
  }
  const userId = await getUserIdFromAuthHeader(request);
  if (!userId) return NextResponse.json({ error: 'Sign in to add photos to your review.' }, { status: 401 });

  const form = await request.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File)) return NextResponse.json({ error: 'Choose a photo.' }, { status: 400 });
  if (file.size > REVIEW_PHOTO_MAX_BYTES) {
    return NextResponse.json({ error: `This photo is too large (limit ${REVIEW_PHOTO_MAX_BYTES / (1024 * 1024)} MB).` }, { status: 413 });
  }
  let jpeg: Buffer;
  try {
    jpeg = await sharp(Buffer.from(await file.arrayBuffer()), { limitInputPixels: 80_000_000 })
      .rotate()
      .resize(1600, 1600, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 84, mozjpeg: true })
      .toBuffer();
  } catch {
    return NextResponse.json({ error: 'This file is not a photo we can read. Use a JPG, PNG, WebP or HEIC photo.' }, { status: 415 });
  }
  const path = `${reviewPhotoPrefix(userId)}${crypto.randomUUID()}.jpg`;
  await getStorage(getAdminApp())
    .bucket()
    .file(path)
    .save(jpeg, { contentType: 'image/jpeg', resumable: false, metadata: { cacheControl: 'public, max-age=31536000' } });
  return NextResponse.json({ path }, { status: 200 });
}
