import { NextResponse } from 'next/server';
import { adminApiError } from '../../../../../lib/admin-api-error';
import { feedbackGuard } from '../../../../../lib/customer-feedback-guard';
import { FeedbackReorderSchema } from '../../../../../lib/customer-feedback';
import { FEEDBACK_COLLECTION, refreshFeedbackPages } from '../../../../../lib/customer-feedback-store';

/** Saves the display order: the first id shows first. */
export async function POST(request: Request): Promise<NextResponse> {
  const g = await feedbackGuard(request, 'content:write');
  if (!g.ok) return g.response;
  const parsed = FeedbackReorderSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return adminApiError(400, 'invalid_request', 'Send the feedback ids in their new order.');
  const ids = [...new Set(parsed.data.orderedIds)];
  const refs = ids.map((id) => g.db.collection(FEEDBACK_COLLECTION).doc(id));
  const snaps = await g.db.getAll(...refs);
  const batch = g.db.batch();
  const now = new Date().toISOString();
  snaps.forEach((snap, index) => {
    if (snap.exists) batch.update(snap.ref, { sortOrder: index, updatedAt: now, updatedBy: g.uid });
  });
  await batch.commit();
  refreshFeedbackPages();
  return NextResponse.json({ ok: true });
}
