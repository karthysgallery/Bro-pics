import 'server-only';
import { NextResponse } from 'next/server';
import { billingDb } from '../../../../lib/billing/server';
import { getUserIdFromAuthHeader } from '../../../../lib/verify-id-token';
import { checkRateLimit } from '../../../../lib/rate-limit';
import { customerIdForPhone, normalizeIndianMobile } from '@bro-pics/shared/src/billing/invoice-engine';
import { MARKETING_TOPICS, MARKETING_TOPIC_LABELS, isSuppressed, recordTopicChoice, type MarketingTopic } from '@bro-pics/shared/src/whatsapp/consent';
import type { Customer } from '@bro-pics/shared/src/schemas/billing';

/**
 * The signed-in customer's WhatsApp choices, one switch per kind of promotional message, for their VERIFIED sign-in
 * number (never a typed number). Order updates are separate and always sent (they are part of the order).
 *  GET  → { available, topics: [{ topic, label, on, at }] }
 *  POST { topic, optIn } → records the choice with its time, source and wording.
 */

async function verifiedPhone(uid: string): Promise<string | null> {
  const phone = (((await billingDb().collection('users').doc(uid).get()).data() as { phone?: string } | undefined) ?? {}).phone;
  if (typeof phone !== 'string') return null;
  try {
    return normalizeIndianMobile(phone);
  } catch {
    return null;
  }
}

export async function GET(request: Request): Promise<NextResponse> {
  const rl = checkRateLimit(request, 'read');
  if (!rl.allowed) return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds) } });
  const uid = await getUserIdFromAuthHeader(request);
  if (!uid) return NextResponse.json({ error: 'Sign in required' }, { status: 401 });
  const phone = await verifiedPhone(uid);
  if (!phone) return NextResponse.json({ available: false, topics: [] });
  const db = billingDb();
  const id = customerIdForPhone(phone);
  const [snap, suppressed] = await Promise.all([db.collection('customers').doc(id).get(), isSuppressed(db, id)]);
  const c = snap.data() as Customer | undefined;
  const permitted = c?.consent?.marketing?.status === 'opted_in' && !suppressed;
  return NextResponse.json({
    available: true,
    topics: MARKETING_TOPICS.map((topic) => {
      const t = c?.consent?.topics?.[topic];
      return { topic, label: MARKETING_TOPIC_LABELS[topic], on: permitted && t?.status !== 'opted_out', at: t?.at ?? c?.consent?.marketing?.at ?? null };
    }),
  });
}

export async function POST(request: Request): Promise<NextResponse> {
  const rl = checkRateLimit(request, 'write');
  if (!rl.allowed) return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds) } });
  const uid = await getUserIdFromAuthHeader(request);
  if (!uid) return NextResponse.json({ error: 'Sign in required' }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { topic?: unknown; optIn?: unknown } | null;
  const topic = MARKETING_TOPICS.find((t) => t === body?.topic) as MarketingTopic | undefined;
  if (!topic || typeof body?.optIn !== 'boolean') return NextResponse.json({ error: 'Choose a message type and on or off.' }, { status: 400 });
  const phone = await verifiedPhone(uid);
  if (!phone) return NextResponse.json({ error: 'Your account has no verified WhatsApp number.' }, { status: 409 });
  const db = billingDb();
  await recordTopicChoice(db, {
    phone,
    topic,
    optIn: body.optIn,
    source: 'account',
    evidence: `${body.optIn ? 'Switched on' : 'Switched off'} in My account (signed in as ${uid}): "${MARKETING_TOPIC_LABELS[topic]} on WhatsApp. Reply STOP anytime to stop."`,
    nowIso: new Date().toISOString(),
  });
  if (body.optIn) await db.collection('customers').doc(customerIdForPhone(phone)).set({ userId: uid }, { merge: true });
  return NextResponse.json({ topic, on: body.optIn });
}
