import { NextResponse } from 'next/server';
import { getFirestore } from 'firebase-admin/firestore';
import { roleHasPermission } from '@bro-pics/shared';
import { getAdminApp } from '../../../../lib/firebase-admin';
import { requirePermission, getPermissionContext } from '../../../../lib/require-permission';
import { checkRateLimit } from '../../../../lib/rate-limit';
import { adminApiError } from '../../../../lib/admin-api-error';
import { customerIdForPhone } from '@bro-pics/shared/src/billing/invoice-engine';
import { SUPPRESSIONS } from '@bro-pics/shared/src/whatsapp/consent';
import { RECOVERIES, RECOVERY_SETTINGS_DOC, RECOVERY_TEMPLATES, readRecoverySettings, recoveryTemplateName, validateRecoverySettings, type CartRecovery } from '@bro-pics/shared/src/recovery/recovery';
import { issueRecoveryToken } from '@bro-pics/shared/src/recovery/recovery-service';
import type { Customer } from '@bro-pics/shared/src/schemas/billing';

/**
 * Admin → Cart recovery.
 *  GET   (customers:read)      the newest records, with each reminder's delivery status and the customer's WhatsApp
 *                              permission; settings; what the server switch says. Real data only.
 *  PATCH (see each action)     { id, action: 'contacted' (orders:write) | 'send_now' | 'stop' | 'link' (marketing:whatsapp) }
 *  PUT   (marketing:whatsapp)  settings.
 */

const LIMIT = 500;
const LINK_BASE = 'https://karthysgallery.in/continue/';

function limited(request: Request) {
  const rl = checkRateLimit(request, 'staff');
  return rl.allowed ? null : NextResponse.json({ error: 'Too many requests, please try again shortly' }, { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds) } });
}

const db = () => getFirestore(getAdminApp());

export async function GET(request: Request): Promise<NextResponse> {
  const tooMany = limited(request);
  if (tooMany) return tooMany;
  const permission = await requirePermission(request, 'customers:read');
  if (!permission.ok) return adminApiError(permission.status, permission.status === 401 ? 'unauthenticated' : 'forbidden', 'Staff access required');
  const ctx = await getPermissionContext(request);
  const can = (k: Parameters<typeof roleHasPermission>[1]) => Boolean(ctx.authenticated && ctx.role && roleHasPermission(ctx.role, k));

  const store = db();
  const [snap, settingsSnap] = await Promise.all([store.collection(RECOVERIES).orderBy('updatedAt', 'desc').limit(LIMIT).get(), store.collection(RECOVERY_SETTINGS_DOC.collection).doc(RECOVERY_SETTINGS_DOC.id).get()]);
  // Ordinary purchases (paid before the cart ever counted as abandoned) are not recoveries: never shown or counted.
  const records = snap.docs.map((d) => d.data() as CartRecovery).filter((r) => r.closedReason !== 'purchased');

  // Delivery status of every reminder, and each customer's permission, in two batched reads.
  const messageIds = [...new Set(records.flatMap((r) => (r.reminders ?? []).map((x) => x.messageId).filter((x): x is string => Boolean(x))))];
  const phones = [...new Set(records.map((r) => r.phone).filter((p): p is string => Boolean(p)))];
  const [messages, customers, suppressions] = await Promise.all([
    messageIds.length ? store.getAll(...messageIds.map((id) => store.collection('whatsappMessages').doc(id))) : Promise.resolve([]),
    phones.length ? store.getAll(...phones.map((p) => store.collection('customers').doc(customerIdForPhone(p)))) : Promise.resolve([]),
    phones.length ? store.getAll(...phones.map((p) => store.collection(SUPPRESSIONS).doc(customerIdForPhone(p)))) : Promise.resolve([]),
  ]);
  const messageStatus = new Map(messages.filter((m) => m.exists).map((m) => [m.id, String((m.data() as { status?: string }).status ?? '')]));
  const suppressed = new Set(suppressions.filter((s) => s.exists).map((s) => s.id));
  const consent = new Map(
    customers.map((c, i) => {
      const status = (c.data() as Customer | undefined)?.consent?.marketing?.status;
      const id = customerIdForPhone(phones[i]);
      return [phones[i], status === 'opted_out' || suppressed.has(id) ? 'opted_out' : status === 'opted_in' ? 'opted_in' : 'not_opted_in'] as const;
    })
  );

  const stored = settingsSnap.data() as { serverStatus?: unknown } | undefined;
  return NextResponse.json({
    records: records.map((r) => ({
      id: r.id,
      active: r.active,
      segment: r.segment,
      customerName: r.customerName,
      phone: r.phone,
      consent: r.phone ? consent.get(r.phone) ?? 'not_opted_in' : 'no_number',
      items: (r.items ?? []).map((l) => ({ title: l.title, qty: l.qty })),
      itemCount: r.itemCount,
      value: r.value,
      orderId: r.orderId,
      orderNo: r.orderNo,
      lastActivityAt: r.lastActivityAt,
      createdAt: r.createdAt,
      nextReminderAt: r.nextReminderAt,
      remindersSent: r.remindersSent,
      stepsDone: r.stepsDone,
      reminders: (r.reminders ?? []).map((x) => ({ ...x, delivery: x.messageId ? messageStatus.get(x.messageId) ?? null : null })),
      manualRequestedAt: r.manualRequestedAt,
      recoveredAt: r.recoveredAt,
      recoveredValue: r.recoveredValue,
      recoveredAfterReminder: r.recoveredAfterReminder,
      closedReason: r.closedReason,
      contacted: r.contacted,
      linkOpenedAt: r.linkOpenedAt,
      restoredAt: r.restoredAt,
      expiresAt: r.expiresAt,
    })),
    limit: LIMIT,
    settings: readRecoverySettings(stored),
    serverStatus: stored?.serverStatus ?? null,
    templates: RECOVERY_TEMPLATES.map((t) => ({ ...t, name: recoveryTemplateName(t.key) })),
    canManage: can('marketing:whatsapp'),
    canMarkContacted: can('orders:write'),
  });
}

export async function PATCH(request: Request): Promise<NextResponse> {
  const tooMany = limited(request);
  if (tooMany) return tooMany;
  const body = (await request.json().catch(() => null)) as { id?: unknown; action?: unknown; note?: unknown } | null;
  const id = typeof body?.id === 'string' && /^[A-Za-z0-9]{10,40}$/.test(body.id) ? body.id : null;
  const action = body?.action;
  if (!id || !['contacted', 'send_now', 'stop', 'link'].includes(String(action))) return adminApiError(400, 'invalid_request', 'id and a valid action are required');
  const permission = await requirePermission(request, action === 'contacted' ? 'orders:write' : 'marketing:whatsapp');
  if (!permission.ok) return adminApiError(permission.status, permission.status === 401 ? 'unauthenticated' : 'forbidden', 'Not allowed');

  const store = db();
  const ref = store.collection(RECOVERIES).doc(id);
  const nowIso = new Date().toISOString();

  if (action === 'link') {
    const r = (await ref.get()).data() as CartRecovery | undefined;
    if (!r?.active) return adminApiError(409, 'conflict', 'This record is closed, so it has no working link.');
    const token = await issueRecoveryToken(store, r, nowIso);
    return NextResponse.json({ link: `${LINK_BASE}${token}`, expiresAt: r.expiresAt });
  }

  const result = await store.runTransaction(async (tx) => {
    const s = await tx.get(ref);
    const r = s.data() as CartRecovery | undefined;
    if (!r) return { status: 404, message: 'Not found.' };
    if (action === 'contacted') {
      const note = typeof body?.note === 'string' ? body.note.trim().slice(0, 300) || null : null;
      tx.update(ref, { contacted: { by: permission.uid, at: nowIso, note }, updatedAt: nowIso });
      return { status: 200, message: 'Marked as contacted.' };
    }
    if (!r.active) return { status: 409, message: 'This record is already closed.' };
    if (action === 'stop') {
      tx.update(ref, { active: false, closedReason: 'stopped_by_staff', nextReminderAt: null, manualRequestedAt: null, updatedAt: nowIso });
      return { status: 200, message: 'Reminders stopped for this customer.' };
    }
    // send_now: the next sweep (within 10 minutes) sends it after every safety check (permission, payment, quiet hours).
    if (r.stepsDone >= 3 || r.remindersSent >= 3) return { status: 409, message: 'All 3 reminders are already used.' };
    tx.update(ref, { manualRequestedAt: nowIso, nextReminderAt: nowIso, updatedAt: nowIso });
    return { status: 200, message: 'Queued. It goes out within 10 minutes if the customer allowed WhatsApp messages and has not paid.' };
  });
  if (result.status !== 200) return adminApiError(result.status, result.status === 404 ? 'not_found' : 'conflict', result.message);
  return NextResponse.json({ ok: true, message: result.message });
}

export async function PUT(request: Request): Promise<NextResponse> {
  const tooMany = limited(request);
  if (tooMany) return tooMany;
  const permission = await requirePermission(request, 'marketing:whatsapp');
  if (!permission.ok) return adminApiError(permission.status, permission.status === 401 ? 'unauthenticated' : 'forbidden', 'Not allowed');
  const parsed = validateRecoverySettings(await request.json().catch(() => null));
  if (!parsed.ok) return adminApiError(400, 'invalid_request', parsed.message);
  await db()
    .collection(RECOVERY_SETTINGS_DOC.collection)
    .doc(RECOVERY_SETTINGS_DOC.id)
    .set({ ...parsed.value, updatedAt: new Date().toISOString(), updatedBy: permission.uid }, { merge: true });
  return NextResponse.json({ settings: parsed.value });
}
