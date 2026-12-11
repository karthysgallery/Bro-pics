import { NextResponse } from 'next/server';
import { logger } from '@bro-pics/shared';
import { adminApiError } from '../../../../lib/admin-api-error';
import { writeAuditLog } from '../../../../lib/audit-log';
import { feedbackGuard } from '../../../../lib/customer-feedback-guard';
import { FeedbackFieldsSchema, normaliseFields, readFeedback } from '../../../../lib/customer-feedback';
import {
  FEEDBACK_COLLECTION,
  feedbackImagePath,
  listFeedback,
  prepareFeedbackImage,
  refreshFeedbackPages,
  saveFeedbackImage,
} from '../../../../lib/customer-feedback-store';

/** Every feedback item, for the Admin list (pending, rejected and inactive ones too). */
export async function GET(request: Request): Promise<NextResponse> {
  const g = await feedbackGuard(request, 'content:read');
  if (!g.ok) return g.response;
  return NextResponse.json({ feedback: await listFeedback(g.db) });
}

/**
 * Adds a feedback screenshot. Multipart: `file` (the picture, already cropped / with personal details hidden in the
 * Admin editor) and `fields` (JSON). A new item is always Pending: it is approved separately, after the checks.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const g = await feedbackGuard(request, 'content:write');
  if (!g.ok) return g.response;
  const form = await request.formData().catch(() => null);
  if (!form) return adminApiError(400, 'invalid_request', 'Send the screenshot and details as a form.');

  let rawFields: unknown;
  try {
    rawFields = JSON.parse(String(form.get('fields') ?? '{}'));
  } catch {
    return adminApiError(400, 'invalid_request', 'The feedback details could not be read.');
  }
  const parsed = FeedbackFieldsSchema.safeParse(rawFields);
  if (!parsed.success) return adminApiError(400, 'invalid_request', 'Some feedback details are not valid.', { issues: parsed.error.issues });
  const fields = normaliseFields(parsed.data);
  if (fields.productId && !(await g.db.collection('products').doc(fields.productId).get()).exists) {
    return adminApiError(400, 'invalid_request', 'The chosen product no longer exists.');
  }

  const image = await prepareFeedbackImage(form.get('file'));
  if (!image.ok) return adminApiError(400, 'invalid_request', image.message);

  const ref = g.db.collection(FEEDBACK_COLLECTION).doc();
  const path = feedbackImagePath(ref.id, 1);
  await saveFeedbackImage(path, image.bytes);
  const now = new Date().toISOString();
  const doc = {
    ...fields,
    approval: 'pending' as const,
    image: { path, width: image.width, height: image.height, version: 1 },
    createdAt: now,
    updatedAt: now,
    createdBy: g.uid,
    updatedBy: g.uid,
    approvedAt: null,
    approvedBy: null,
  };
  await ref.set(doc);
  await writeAuditLog(g.db, { actorUid: g.uid, action: 'customer_feedback.create', resource: 'customer_feedback', resourceId: ref.id, details: { productId: fields.productId } }).catch((error) =>
    logger.error('Failed to write audit log', { error: String(error) })
  );
  refreshFeedbackPages();
  return NextResponse.json({ feedback: readFeedback(ref.id, doc) }, { status: 201 });
}
