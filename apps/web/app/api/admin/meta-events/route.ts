import { NextResponse } from 'next/server';
import { getFirestore } from 'firebase-admin/firestore';
import { roleHasPermission } from '@bro-pics/shared';
import { classifyMetaError } from '@bro-pics/shared/src/marketing/meta-capi';
import { getAdminApp } from '../../../../lib/firebase-admin';
import { getPermissionContext, requirePermission } from '../../../../lib/require-permission';
import { checkRateLimit } from '../../../../lib/rate-limit';
import { adminApiError } from '../../../../lib/admin-api-error';

/**
 * What the shop's server sent to Meta's Conversions API (the `metaEvents` log): Purchase for every paid order and the
 * server copies of AddToCart / InitiateCheckout. Real records only, newest first. Never returns customer data (the
 * stored hashes, browser ids and order contents stay on the server).
 */
const toIso = (v: unknown): string | null => {
  if (!v) return null;
  if (typeof v === 'string') return v;
  if (v instanceof Date) return v.toISOString();
  const t = v as { toDate?: () => Date };
  return typeof t.toDate === 'function' ? t.toDate().toISOString() : null;
};

export async function GET(request: Request): Promise<NextResponse> {
  const rl = checkRateLimit(request, 'staff');
  if (!rl.allowed) return NextResponse.json({ error: 'Too many requests, please try again shortly' }, { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds) } });
  const permission = await requirePermission(request, 'analytics:read');
  if (!permission.ok) return adminApiError(permission.status, permission.status === 401 ? 'unauthenticated' : 'forbidden', 'Reports access required');
  // Links to orders only for staff who may open orders.
  const ctx = await getPermissionContext(request);
  const canSeeOrders = Boolean(ctx.authenticated && ctx.role && roleHasPermission(ctx.role, 'orders:read'));

  const db = getFirestore(getAdminApp());
  const [settingsSnap, recent] = await Promise.all([db.collection('settings').doc('marketing').get(), db.collection('metaEvents').orderBy('updatedAt', 'desc').limit(150).get()]);
  const s = (settingsSnap.data() ?? {}) as { metaEnabled?: boolean; metaPixelId?: string; metaTestEventCode?: string };

  const events = recent.docs.map((d, index) => {
    const e = d.data() as { kind?: string; eventName?: string; orderId?: string; status?: string; reason?: string; lastError?: string; attempts?: number; eventsReceived?: number | null; test?: boolean; eventTimeS?: number; updatedAt?: unknown; sentAt?: unknown };
    return {
      // A row key only: the stored id (purchase_<orderId>) is not shown to staff who may not open orders.
      id: canSeeOrders ? d.id : `row_${index}`,
      event: e.kind === 'mirror' ? (e.eventName ?? 'Unknown') : 'Purchase',
      orderId: canSeeOrders ? (e.orderId ?? null) : null,
      status: e.status ?? 'unknown',
      reason: e.reason ?? null,
      // A safe category only; Meta's raw error text stays on the server.
      error: classifyMetaError(e.lastError),
      attempts: e.attempts ?? 0,
      received: e.eventsReceived ?? null,
      test: e.test === true,
      eventTime: e.eventTimeS ? new Date(e.eventTimeS * 1000).toISOString() : null,
      updatedAt: toIso(e.updatedAt),
    };
  });
  const weekAgo = Date.now() - 7 * 86_400_000;
  const lastWeek = events.filter((e) => e.updatedAt && Date.parse(e.updatedAt) >= weekAgo);
  const summary: Record<string, Record<string, number>> = {};
  for (const e of lastWeek) {
    summary[e.event] ??= {};
    summary[e.event][e.status] = (summary[e.event][e.status] ?? 0) + 1;
  }
  return NextResponse.json({
    setup: { enabled: s.metaEnabled === true, pixelSet: /^\d{10,20}$/.test(s.metaPixelId ?? ''), testMode: Boolean(s.metaTestEventCode) },
    summary,
    events,
    shown: events.length,
  });
}
