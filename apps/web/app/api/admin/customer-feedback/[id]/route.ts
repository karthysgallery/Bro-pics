import { NextResponse } from 'next/server';
import { logger } from '@bro-pics/shared';
import { adminApiError } from '../../../../../lib/admin-api-error';
import { writeAuditLog } from '../../../../../lib/audit-log';
import { feedbackGuard } from '../../../../../lib/customer-feedback-guard';
import { FeedbackUpdateSchema, approvalBlocker, normaliseFields, readFeedback } from '../../../../../lib/customer-feedback';
import { FEEDBACK_COLLECTION, deleteFeedbackImage, refreshFeedbackPages } from '../../../../../lib/customer-feedback-store';

interface RouteParams {
  params: Promise<{ id: string }>;
}

const validId = (id: string) => /^[A-Za-z0-9_-]{1,128}$/.test(id);

/** Edits details, shows/hides, approves or rejects. Approving needs both staff ticks (permission + privacy check). */
export async function PATCH(request: Request, { params }: RouteParams): Promise<NextResponse> {
  const g = await feedbackGuard(request, 'content:write');
  if (!g.ok) return g.response;
  const { id } = await params;
  if (!validId(id)) return adminApiError(400, 'invalid_request', 'Invalid feedback id');
  const ref = g.db.collection(FEEDBACK_COLLECTION).doc(id);
  const current = readFeedback(id, (await ref.get()).data());
  if (!current) return adminApiError(404, 'not_found', 'This feedback no longer exists.');

  const parsed = FeedbackUpdateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return adminApiError(400, 'invalid_request', 'Some feedback details are not valid.', { issues: parsed.error.issues });
  const { approval: requested, ...rest } = parsed.data;
  const fields = normaliseFields({ ...current, ...rest });

  if (rest.productId && rest.productId !== current.productId && !(await g.db.collection('products').doc(rest.productId).get()).exists) {
    return adminApiError(400, 'invalid_request', 'The chosen product no longer exists.');
  }

  let approval = requested ?? current.approval;
  // Taking away either tick takes the item off the website until it is approved again.
  if (approval === 'approved' && (!fields.consentConfirmed || !fields.privacyChecked) && !requested) approval = 'pending';
  if (approval === 'approved') {
    const blocker = approvalBlocker(fields);
    if (blocker) return adminApiError(400, 'invalid_request', blocker);
  }

  const now = new Date().toISOString();
  const update = {
    title: fields.title,
    customerName: fields.customerName,
    description: fields.description,
    category: fields.category,
    productId: fields.productId,
    placement: fields.placement,
    allProducts: fields.allProducts,
    sortOrder: fields.sortOrder,
    isActive: fields.isActive,
    consentConfirmed: fields.consentConfirmed,
    privacyChecked: fields.privacyChecked,
    approval,
    updatedAt: now,
    updatedBy: g.uid,
    ...(approval === 'approved' && current.approval !== 'approved' ? { approvedAt: now, approvedBy: g.uid } : {}),
    ...(approval !== 'approved' ? { approvedAt: null, approvedBy: null } : {}),
  };
  await ref.update(update);
  await writeAuditLog(g.db, {
    actorUid: g.uid,
    action: 'customer_feedback.update',
    resource: 'customer_feedback',
    resourceId: id,
    details: { approval, isActive: fields.isActive, placement: fields.placement },
  }).catch((error) => logger.error('Failed to write audit log', { error: String(error) }));
  refreshFeedbackPages();
  return NextResponse.json({ feedback: readFeedback(id, { ...current, ...update, image: current.image }) });
}

/** Deletes the item and its picture for good (for example when a customer asks for their message to be removed). */
export async function DELETE(request: Request, { params }: RouteParams): Promise<NextResponse> {
  const g = await feedbackGuard(request, 'content:write');
  if (!g.ok) return g.response;
  const { id } = await params;
  if (!validId(id)) return adminApiError(400, 'invalid_request', 'Invalid feedback id');
  const ref = g.db.collection(FEEDBACK_COLLECTION).doc(id);
  const current = readFeedback(id, (await ref.get()).data());
  if (!current) return adminApiError(404, 'not_found', 'This feedback no longer exists.');
  await ref.delete();
  await deleteFeedbackImage(current.image.path).catch((error) => logger.error('Could not delete a feedback picture', { id, error: String(error) }));
  await writeAuditLog(g.db, { actorUid: g.uid, action: 'customer_feedback.delete', resource: 'customer_feedback', resourceId: id, details: {} }).catch((error) =>
    logger.error('Failed to write audit log', { error: String(error) })
  );
  refreshFeedbackPages();
  return NextResponse.json({ deleted: true });
}
