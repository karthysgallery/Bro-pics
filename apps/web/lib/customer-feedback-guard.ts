import { NextResponse } from 'next/server';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { getAdminApp } from './firebase-admin';
import { requirePermission } from './require-permission';
import { checkRateLimit } from './rate-limit';
import { adminApiError } from './admin-api-error';

export type FeedbackGuard = { ok: true; uid: string; db: Firestore } | { ok: false; response: NextResponse };

/** Staff only: the same rate limit and content permissions as the other website content (videos, testimonials). */
export async function feedbackGuard(request: Request, permission: 'content:read' | 'content:write'): Promise<FeedbackGuard> {
  const rateLimit = checkRateLimit(request, 'staff');
  if (!rateLimit.allowed) {
    return {
      ok: false,
      response: NextResponse.json({ error: 'Too many requests, please try again shortly' }, { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfterSeconds) } }),
    };
  }
  const p = await requirePermission(request, permission);
  if (!p.ok) {
    return { ok: false, response: adminApiError(p.status, p.status === 401 ? 'unauthenticated' : 'forbidden', permission === 'content:write' ? 'Content write access required' : 'Content read access required') };
  }
  return { ok: true, uid: p.uid, db: getFirestore(getAdminApp()) };
}
