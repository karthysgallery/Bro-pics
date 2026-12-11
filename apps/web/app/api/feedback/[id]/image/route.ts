import { NextResponse } from 'next/server';
import { getFirestore } from 'firebase-admin/firestore';
import { getAdminApp } from '../../../../../lib/firebase-admin';
import { checkRateLimit } from '../../../../../lib/rate-limit';
import { parseRequestedWidth, readStorageImage } from '../../../../../lib/image-proxy';
import { isLive, readFeedback } from '../../../../../lib/customer-feedback';
import { FEEDBACK_COLLECTION } from '../../../../../lib/customer-feedback-store';

interface RouteParams {
  params: Promise<{ id: string }>;
}

/**
 * A feedback screenshot for the shop. Served only while the item is approved, active and both staff checks are
 * ticked; the moment it is hidden, deleted or sent back to Pending this answers 404. Cached for a few minutes only
 * (never "immutable"), so a customer's removal request takes effect quickly.
 */
export async function GET(request: Request, { params }: RouteParams): Promise<NextResponse> {
  const rateLimit = checkRateLimit(request, 'image');
  if (!rateLimit.allowed) {
    return NextResponse.json({ error: 'Too many requests, please try again shortly' }, { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfterSeconds) } });
  }
  const { id } = await params;
  const notFound = () => NextResponse.json({ error: 'Image not found' }, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) return notFound();

  const item = readFeedback(id, (await getFirestore(getAdminApp()).collection(FEEDBACK_COLLECTION).doc(id).get()).data());
  if (!item || !isLive(item)) return notFound();
  const url = new URL(request.url);
  // An old version number (the picture was replaced) never serves the new picture under the old address, or vice versa.
  const v = url.searchParams.get('v');
  if (v && Number(v) !== item.image.version) return notFound();

  const width = parseRequestedWidth(url.searchParams.get('w'), 1200);
  try {
    const image = await readStorageImage(item.image.path, width);
    return new NextResponse(new Uint8Array(image.body), {
      status: 200,
      headers: { 'Content-Type': image.contentType, 'Cache-Control': 'public, max-age=300, s-maxage=300' },
    });
  } catch {
    return notFound();
  }
}
