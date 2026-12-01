import { NextResponse } from 'next/server';
import { getFirestore } from 'firebase-admin/firestore';
import { MAX_SHIPPING_RULES, parseShippingRule, parseShippingRuleConfig, roleHasPermission, validateShippingRuleInput } from '@bro-pics/shared';
import { getAdminApp } from '../../../../lib/firebase-admin';
import { getPermissionContext, requirePermission } from '../../../../lib/require-permission';
import { requireRulesEditor } from '../../../../lib/require-rules-editor';
import { checkRateLimit } from '../../../../lib/rate-limit';
import { adminApiError } from '../../../../lib/admin-api-error';
import { writeAuditLog } from '../../../../lib/audit-log';

/**
 * Admin delivery rules (`shippingRules`) and their switch (`shippingRuleConfig/settings`). Both are server-only
 * collections: the browser never reads them, checkout prices delivery on the server.
 */

function limited(request: Request): NextResponse | null {
  const rateLimit = checkRateLimit(request, 'staff');
  return rateLimit.allowed ? null : NextResponse.json({ error: 'Too many requests, please try again shortly' }, { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfterSeconds) } });
}

export async function GET(request: Request): Promise<NextResponse> {
  const tooMany = limited(request);
  if (tooMany) return tooMany;
  const permission = await requirePermission(request, 'settings:read');
  if (!permission.ok) return adminApiError(permission.status, permission.status === 401 ? 'unauthenticated' : 'forbidden', 'Settings read access required');

  const ctx = await getPermissionContext(request);
  const db = getFirestore(getAdminApp());
  const [configSnap, rulesSnap, productsSnap, categoriesSnap, combosSnap] = await Promise.all([
    db.collection('shippingRuleConfig').doc('settings').get(),
    db.collection('shippingRules').get(),
    db.collection('products').select('title', 'isActive', 'status').get(),
    db.collection('categories').select('name', 'parentId', 'isActive').get(),
    db.collection('combos').select('name', 'status').get(),
  ]);
  const rules = rulesSnap.docs
    .map((d) => {
      const rule = parseShippingRule(d.id, d.data());
      return rule ? { ...rule, updatedAt: (d.data().updatedAt as string | undefined) ?? null } : null;
    })
    .filter((r) => r !== null)
    .sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name));
  const name = (v: unknown, fallback: string) => (typeof v === 'string' && v.trim() ? v : fallback);
  return NextResponse.json({
    config: parseShippingRuleConfig(configSnap.exists ? configSnap.data() : null),
    rules,
    canEdit: Boolean(ctx.authenticated && ctx.role && roleHasPermission(ctx.role, 'settings:write') && roleHasPermission(ctx.role, 'shipping:write')),
    options: {
      products: productsSnap.docs.map((d) => ({ id: d.id, name: name(d.data().title, d.id), active: d.data().isActive !== false })).sort((a, b) => a.name.localeCompare(b.name)),
      categories: categoriesSnap.docs.map((d) => ({ id: d.id, name: name(d.data().name, d.id), parentId: (d.data().parentId as string | null) ?? null })).sort((a, b) => a.name.localeCompare(b.name)),
      combos: combosSnap.docs.map((d) => ({ id: d.id, name: name(d.data().name, d.id) })).sort((a, b) => a.name.localeCompare(b.name)),
    },
  });
}

/** Create a rule. */
export async function POST(request: Request): Promise<NextResponse> {
  const tooMany = limited(request);
  if (tooMany) return tooMany;
  const permission = await requireRulesEditor(request);
  if (!permission.ok) return adminApiError(permission.status, permission.status === 401 ? 'unauthenticated' : 'forbidden', 'Only an owner or administrator can change delivery rules');
  const body = await request.json().catch(() => null);
  const checked = validateShippingRuleInput(body);
  if (!checked.ok) return adminApiError(400, 'invalid_request', checked.error);

  const db = getFirestore(getAdminApp());
  const count = (await db.collection('shippingRules').count().get()).data().count;
  if (count >= MAX_SHIPPING_RULES) return adminApiError(400, 'invalid_request', `You can have up to ${MAX_SHIPPING_RULES} delivery rules. Delete or combine some first.`);
  const ref = db.collection('shippingRules').doc();
  const now = new Date().toISOString();
  await ref.set({ ...checked.rule, createdAt: now, updatedAt: now, updatedBy: permission.uid });
  await writeAuditLog(db, { actorUid: permission.uid, action: 'shipping.rule_create', resource: 'shippingRule', resourceId: ref.id, details: { name: checked.rule.name, charge: checked.rule.charge, blocked: checked.rule.blocked } });
  return NextResponse.json({ id: ref.id }, { status: 201 });
}

/** Switch rules on/off and choose how several charges combine. */
export async function PUT(request: Request): Promise<NextResponse> {
  const tooMany = limited(request);
  if (tooMany) return tooMany;
  const permission = await requireRulesEditor(request);
  if (!permission.ok) return adminApiError(permission.status, permission.status === 401 ? 'unauthenticated' : 'forbidden', 'Only an owner or administrator can change delivery rules');
  const body = (await request.json().catch(() => null)) as { enabled?: unknown; mode?: unknown } | null;
  if (!body || typeof body.enabled !== 'boolean' || (body.mode !== 'highest' && body.mode !== 'sum')) {
    return adminApiError(400, 'invalid_request', 'Send enabled (true/false) and mode ("highest" or "sum").');
  }
  const db = getFirestore(getAdminApp());
  const ref = db.collection('shippingRuleConfig').doc('settings');
  const before = await ref.get();
  const config = { enabled: body.enabled, mode: body.mode };
  await ref.set({ ...config, updatedAt: new Date().toISOString(), updatedBy: permission.uid });
  await writeAuditLog(db, { actorUid: permission.uid, action: 'shipping.rule_config', resource: 'shippingRuleConfig', resourceId: 'settings', details: { before: before.exists ? parseShippingRuleConfig(before.data()) : null, after: config } });
  return NextResponse.json({ config });
}
