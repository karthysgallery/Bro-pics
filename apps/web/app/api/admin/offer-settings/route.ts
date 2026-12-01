import { NextResponse } from 'next/server';
import { getFirestore } from 'firebase-admin/firestore';
import { parseOfferSegmentSettings } from '@bro-pics/shared';
import { getAdminApp } from '../../../../lib/firebase-admin';
import { requirePermission } from '../../../../lib/require-permission';
import { checkRateLimit } from '../../../../lib/rate-limit';
import { adminApiError } from '../../../../lib/admin-api-error';
import { writeAuditLog } from '../../../../lib/audit-log';

/** The admin's thresholds for the "high value" and "inactive" customer groups (offerConfig/segments, server-only). */

function limited(request: Request): NextResponse | null {
  const r = checkRateLimit(request, 'staff');
  return r.allowed ? null : NextResponse.json({ error: 'Too many requests, please try again shortly' }, { status: 429, headers: { 'Retry-After': String(r.retryAfterSeconds) } });
}

export async function GET(request: Request): Promise<NextResponse> {
  const tooMany = limited(request);
  if (tooMany) return tooMany;
  const permission = await requirePermission(request, 'content:read');
  if (!permission.ok) return adminApiError(permission.status, permission.status === 401 ? 'unauthenticated' : 'forbidden', 'Content read access required');
  const snap = await getFirestore(getAdminApp()).collection('offerConfig').doc('segments').get();
  return NextResponse.json({ settings: parseOfferSegmentSettings(snap.exists ? snap.data() : null) });
}

export async function PUT(request: Request): Promise<NextResponse> {
  const tooMany = limited(request);
  if (tooMany) return tooMany;
  const permission = await requirePermission(request, 'content:write');
  if (!permission.ok) return adminApiError(permission.status, permission.status === 401 ? 'unauthenticated' : 'forbidden', 'Content write access required');
  const body = (await request.json().catch(() => null)) as { highValueMinPaise?: unknown; inactiveDays?: unknown } | null;
  const ok = (v: unknown, min: number, max: number) => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
  if (!body || !ok(body.highValueMinPaise, 0, 100_000_000) || !ok(body.inactiveDays, 7, 3650)) {
    return adminApiError(400, 'invalid_request', 'Enter a whole rupee amount for high value, and 7 to 3650 days for inactive.');
  }
  const settings = { highValueMinPaise: body.highValueMinPaise as number, inactiveDays: body.inactiveDays as number };
  const db = getFirestore(getAdminApp());
  await db.collection('offerConfig').doc('segments').set({ ...settings, updatedAt: new Date().toISOString(), updatedBy: permission.uid });
  await writeAuditLog(db, { actorUid: permission.uid, action: 'offers.segment_settings', resource: 'offerConfig', resourceId: 'segments', details: settings });
  return NextResponse.json({ settings });
}
