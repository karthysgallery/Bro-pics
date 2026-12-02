import { NextResponse } from 'next/server';
import { getFirestore } from 'firebase-admin/firestore';
import { getAdminApp } from '../../../../lib/firebase-admin';
import { requirePermission } from '../../../../lib/require-permission';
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
  const permission = await requirePermission(request, 'settings:read');
  if (!permission.ok) return adminApiError(permission.status, permission.status === 401 ? 'unauthenticated' : 'forbidden', 'Settings read access required');

  const db = getFirestore(getAdminApp());
  const [settingsSnap, recent] = await Promise.all([db.collection('settings').doc('marketing').get(), db.collection('metaEvents').orderBy('updatedAt', 'desc').limit(150).get()]);
  const s = (settingsSnap.data() ?? {}) as { metaEnabled?: boolean; metaPixelId?: string; metaTestEventCode?: string };

  const events = recent.docs.map((d) => {
    const e = d.data() as { kind?: string; eventName?: string; orderId?: string; status?: string; reason?: string; lastError?: string; attempts?: number; eventsReceived?: number | null; test?: boolean; eventTimeS?: number; updatedAt?: unknown; sentAt?: unknown };
    return {
      id: d.id,
      event: e.kind === 'mirror' ? (e.eventName ?? 'Unknown') : 'Purchase',
      orderId: e.orderId ?? null,
      status: e.status ?? 'unknown',
      reason: e.reason ?? null,
      error: e.lastError ? e.lastError.replace(/access_token=[^&\s]+/g, 'access_token=***').slice(0, 300) : null,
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
