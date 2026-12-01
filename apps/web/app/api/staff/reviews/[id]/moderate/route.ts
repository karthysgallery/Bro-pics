import 'server-only';
import { NextResponse } from 'next/server';
import { getFirestore } from 'firebase-admin/firestore';
import { getAdminApp } from '../../../../../../lib/firebase-admin';
import { requirePermission } from '../../../../../../lib/require-permission';
import { checkRateLimit } from '../../../../../../lib/rate-limit';
import { writeAuditLog } from '../../../../../../lib/audit-log';
import { logger } from '@bro-pics/shared';

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const rateLimit = checkRateLimit(request, 'staff');
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { error: 'Too many requests, please try again shortly' },
      { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfterSeconds) } }
    );
  }

  const permission = await requirePermission(request, 'reviews:moderate');
  if (!permission.ok) {
    return NextResponse.json({ error: 'Staff access required' }, { status: permission.status });
  }
  const staffUserId = permission.uid;

  const body = await request.json().catch(() => null);
  const action = body?.action;
  if (action !== 'approve' && action !== 'reject' && action !== 'hide' && action !== 'reply') {
    return NextResponse.json({ error: "action must be 'approve', 'reject', 'hide' or 'reply'" }, { status: 400 });
  }
  // [ABE-22] Optional moderation note — visible only to staff (nothing
  // public reads `moderationNote`), typically used to record why a
  // borderline review was rejected or what was edited/redacted.
  const note = body?.note;
  if (note !== undefined && typeof note !== 'string') {
    return NextResponse.json({ error: 'note must be a string' }, { status: 400 });
  }

  const { id } = await context.params;
  const db = getFirestore(getAdminApp());
  const reviewRef = db.collection('reviews').doc(id);
  const reviewDoc = await reviewRef.get();
  if (!reviewDoc.exists) {
    return NextResponse.json({ error: 'Review not found' }, { status: 404 });
  }
  const current = reviewDoc.data() as { status: string };
  const now = new Date().toISOString();

  // The shop's public reply (empty text removes it). Shown under the review once it is approved.
  if (action === 'reply') {
    const text = typeof body?.text === 'string' ? body.text.trim() : '';
    if (text.length > 1000) return NextResponse.json({ error: 'A reply can be up to 1000 characters.' }, { status: 400 });
    await reviewRef.update({ reply: text ? { text, at: now } : null });
    await reviewRef.collection('history').add({ action: text ? 'reply' : 'reply_removed', by: staffUserId, at: now });
    await writeAuditLog(db, { actorUid: staffUserId, action: 'review.reply', resource: 'review', resourceId: id, details: { removed: !text } }).catch((error) =>
      logger.error('Failed to write audit log', { reviewId: id, error: String(error) })
    );
    return NextResponse.json({ id, reply: text ? { text, at: now } : null }, { status: 200 });
  }

  const nextStatus = action === 'approve' ? 'approved' : action === 'hide' ? 'hidden' : 'rejected';
  // Pending reviews are approved or rejected; an approved review can be hidden (kept, can be shown again);
  // a hidden or rejected review can be approved again.
  if (current.status === nextStatus) {
    return NextResponse.json({ error: `Review is already ${nextStatus}` }, { status: 409 });
  }
  if (action === 'hide' && current.status !== 'approved') {
    return NextResponse.json({ error: 'Only a published review can be hidden. Reject a review that is still waiting.' }, { status: 409 });
  }
  const update: Record<string, unknown> = { status: nextStatus };
  if (typeof note === 'string') {
    update.moderationNote = note;
  }
  await reviewRef.update(update);
  await reviewRef.collection('history').add({ action, from: current.status, to: nextStatus, by: staffUserId, at: now, ...(typeof note === 'string' && note && { note: note.slice(0, 500) }) });

  await writeAuditLog(db, {
    actorUid: staffUserId,
    action: 'review.moderate',
    resource: 'review',
    resourceId: id,
    details: { fromStatus: current.status, toStatus: nextStatus },
  }).catch((error) => logger.error('Failed to write audit log', { reviewId: id, error: String(error) }));

  return NextResponse.json({ id, status: nextStatus }, { status: 200 });
}
