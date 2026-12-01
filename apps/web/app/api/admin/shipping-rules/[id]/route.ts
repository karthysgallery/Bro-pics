import { NextResponse } from 'next/server';
import { getFirestore } from 'firebase-admin/firestore';
import { validateShippingRuleInput } from '@bro-pics/shared';
import { getAdminApp } from '../../../../../lib/firebase-admin';
import { requireRulesEditor } from '../../../../../lib/require-rules-editor';
import { checkRateLimit } from '../../../../../lib/rate-limit';
import { adminApiError } from '../../../../../lib/admin-api-error';
import { writeAuditLog } from '../../../../../lib/audit-log';

/** Edit or delete one delivery rule. Orders already placed keep their own saved delivery charge. */

const ID = /^[A-Za-z0-9_-]{1,64}$/;

async function guard(request: Request): Promise<{ uid: string } | NextResponse> {
  const rateLimit = checkRateLimit(request, 'staff');
  if (!rateLimit.allowed) return NextResponse.json({ error: 'Too many requests, please try again shortly' }, { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfterSeconds) } });
  const permission = await requireRulesEditor(request);
  if (!permission.ok) return adminApiError(permission.status, permission.status === 401 ? 'unauthenticated' : 'forbidden', 'Only an owner or administrator can change delivery rules');
  return { uid: permission.uid };
}

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const allowed = await guard(request);
  if (allowed instanceof NextResponse) return allowed;
  const { id } = await params;
  if (!ID.test(id)) return adminApiError(400, 'invalid_request', 'Unknown rule.');
  const checked = validateShippingRuleInput(await request.json().catch(() => null));
  if (!checked.ok) return adminApiError(400, 'invalid_request', checked.error);
  const db = getFirestore(getAdminApp());
  const ref = db.collection('shippingRules').doc(id);
  if (!(await ref.get()).exists) return adminApiError(404, 'not_found', 'This rule no longer exists.');
  await ref.set({ ...checked.rule, updatedAt: new Date().toISOString(), updatedBy: allowed.uid }, { merge: true });
  await writeAuditLog(db, { actorUid: allowed.uid, action: 'shipping.rule_update', resource: 'shippingRule', resourceId: id, details: { name: checked.rule.name, enabled: checked.rule.enabled, charge: checked.rule.charge, blocked: checked.rule.blocked } });
  return NextResponse.json({ id });
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const allowed = await guard(request);
  if (allowed instanceof NextResponse) return allowed;
  const { id } = await params;
  if (!ID.test(id)) return adminApiError(400, 'invalid_request', 'Unknown rule.');
  const db = getFirestore(getAdminApp());
  const ref = db.collection('shippingRules').doc(id);
  const snap = await ref.get();
  if (!snap.exists) return NextResponse.json({ deleted: true });
  await ref.delete();
  await writeAuditLog(db, { actorUid: allowed.uid, action: 'shipping.rule_delete', resource: 'shippingRule', resourceId: id, details: { rule: snap.data() } });
  return NextResponse.json({ deleted: true });
}
