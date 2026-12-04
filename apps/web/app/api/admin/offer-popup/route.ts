import { NextResponse } from 'next/server';
import { getFirestore } from 'firebase-admin/firestore';
import { OfferPopupSettingsSchema, couponHeadline, parseOfferPopupSettings } from '@bro-pics/shared';
import { getAdminApp } from '../../../../lib/firebase-admin';
import { requirePermission } from '../../../../lib/require-permission';
import { checkRateLimit } from '../../../../lib/rate-limit';
import { adminApiError } from '../../../../lib/admin-api-error';
import { writeAuditLog } from '../../../../lib/audit-log';
import { findCouponByCode } from '../../../../lib/coupon-lookup';

/** The welcome offer popup settings (offerConfig/popup, server-only). */

function limited(request: Request): NextResponse | null {
  const r = checkRateLimit(request, 'staff');
  return r.allowed ? null : NextResponse.json({ error: 'Too many requests, please try again shortly' }, { status: 429, headers: { 'Retry-After': String(r.retryAfterSeconds) } });
}

export async function GET(request: Request): Promise<NextResponse> {
  const tooMany = limited(request);
  if (tooMany) return tooMany;
  const permission = await requirePermission(request, 'content:read');
  if (!permission.ok) return adminApiError(permission.status, permission.status === 401 ? 'unauthenticated' : 'forbidden', 'Content read access required');
  const db = getFirestore(getAdminApp());
  const settings = parseOfferPopupSettings((await db.collection('offerConfig').doc('popup').get()).data() ?? null);
  const coupon = await findCouponByCode(db, settings.couponCode);
  return NextResponse.json({ settings, coupon: coupon ? { exists: true, headline: couponHeadline(coupon) } : { exists: false, headline: null } });
}

export async function PUT(request: Request): Promise<NextResponse> {
  const tooMany = limited(request);
  if (tooMany) return tooMany;
  const permission = await requirePermission(request, 'content:write');
  if (!permission.ok) return adminApiError(permission.status, permission.status === 401 ? 'unauthenticated' : 'forbidden', 'Content write access required');
  const parsed = OfferPopupSettingsSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return adminApiError(400, 'invalid_request', parsed.error.issues[0]?.message ?? 'Check the popup settings.');
  const db = getFirestore(getAdminApp());
  const coupon = await findCouponByCode(db, parsed.data.couponCode);
  if (!coupon) return adminApiError(400, 'invalid_request', `There is no coupon called ${parsed.data.couponCode}. Create it in Coupons first.`);
  await db.collection('offerConfig').doc('popup').set({ ...parsed.data, updatedAt: new Date().toISOString(), updatedBy: permission.uid });
  await writeAuditLog(db, { actorUid: permission.uid, action: 'offers.popup_settings', resource: 'offerConfig', resourceId: 'popup', details: parsed.data });
  return NextResponse.json({ settings: parsed.data, coupon: { exists: true, headline: couponHeadline(coupon) } });
}
