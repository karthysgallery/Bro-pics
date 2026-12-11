import { NextResponse } from 'next/server';
import { logger } from '@bro-pics/shared';
import { adminApiError } from '../../../../../../lib/admin-api-error';
import { writeAuditLog } from '../../../../../../lib/audit-log';
import { feedbackGuard } from '../../../../../../lib/customer-feedback-guard';
import { parseRequestedWidth, readStorageImage } from '../../../../../../lib/image-proxy';
import { readFeedback } from '../../../../../../lib/customer-feedback';
import {
  FEEDBACK_COLLECTION,
  deleteFeedbackImage,
  feedbackImagePath,
  prepareFeedbackImage,
  refreshFeedbackPages,
  saveFeedbackImage,
} from '../../../../../../lib/customer-feedback-store';

interface RouteParams {
  params: Promise<{ id: string }>;
}

const validId = (id: string) => /^[A-Za-z0-9_-]{1,128}$/.test(id);

/** Staff preview of any item's picture (pending ones too). Never cached. */
export async function GET(request: Request, { params }: RouteParams): Promise<NextResponse> {
  const g = await feedbackGuard(request, 'content:read');
  if (!g.ok) return g.response;
  const { id } = await params;
  if (!validId(id)) return adminApiError(400, 'invalid_request', 'Invalid feedback id');
  const item = readFeedback(id, (await g.db.collection(FEEDBACK_COLLECTION).doc(id).get()).data());
  if (!item) return adminApiError(404, 'not_found', 'This feedback no longer exists.');
  const width = parseRequestedWidth(new URL(request.url).searchParams.get('w'), 1600);
  try {
    const image = await readStorageImage(item.image.path, width);
    return new NextResponse(new Uint8Array(image.body), { status: 200, headers: { 'Content-Type': image.contentType, 'Cache-Control': 'private, no-store' } });
  } catch {
    return adminApiError(404, 'not_found', 'The picture could not be read.');
  }
}

/**
 * Replaces the picture (for example after cropping or hiding more details). A changed picture has not been checked
 * yet, so the item goes back to Pending and the privacy tick is cleared until someone checks it again.
 */
export async function POST(request: Request, { params }: RouteParams): Promise<NextResponse> {
  const g = await feedbackGuard(request, 'content:write');
  if (!g.ok) return g.response;
  const { id } = await params;
  if (!validId(id)) return adminApiError(400, 'invalid_request', 'Invalid feedback id');
  const ref = g.db.collection(FEEDBACK_COLLECTION).doc(id);
  const current = readFeedback(id, (await ref.get()).data());
  if (!current) return adminApiError(404, 'not_found', 'This feedback no longer exists.');
  const form = await request.formData().catch(() => null);
  const image = await prepareFeedbackImage(form?.get('file'));
  if (!image.ok) return adminApiError(400, 'invalid_request', image.message);

  const version = current.image.version + 1;
  const path = feedbackImagePath(id, version);
  await saveFeedbackImage(path, image.bytes);
  const now = new Date().toISOString();
  const update = {
    image: { path, width: image.width, height: image.height, version },
    approval: 'pending' as const,
    privacyChecked: false,
    approvedAt: null,
    approvedBy: null,
    updatedAt: now,
    updatedBy: g.uid,
  };
  await ref.update(update);
  await deleteFeedbackImage(current.image.path).catch((error) => logger.error('Could not delete the old feedback picture', { id, error: String(error) }));
  await writeAuditLog(g.db, { actorUid: g.uid, action: 'customer_feedback.replace_image', resource: 'customer_feedback', resourceId: id, details: { version } }).catch((error) =>
    logger.error('Failed to write audit log', { error: String(error) })
  );
  refreshFeedbackPages();
  return NextResponse.json({ feedback: readFeedback(id, { ...current, ...update }) });
}
