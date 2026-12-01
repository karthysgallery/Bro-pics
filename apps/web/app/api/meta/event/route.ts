import 'server-only';
import { NextResponse } from 'next/server';
import { getFirestore } from 'firebase-admin/firestore';
import { MIRRORED_EVENTS, isMirrorEventId, normalisePhone, sha256, type MirroredEvent } from '@bro-pics/shared/src/marketing/meta-capi';
import { getAdminApp } from '../../../../lib/firebase-admin';
import { getUserIdFromAuthHeader } from '../../../../lib/verify-id-token';
import { checkRateLimit } from '../../../../lib/rate-limit';

const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || 'https://karthysgallery.in').replace(/\/$/, '');

/**
 * Queues the server copy of a browser AddToCart / InitiateCheckout for Meta's Conversions API (a Cloud Function
 * sends it with the access token, which this web service never holds). Only when Meta is switched on in Admin and
 * the visitor allowed ad measurement. Prices sent by the browser are only used as the event's value (nothing is
 * charged from them). The visitor's IP and browser name are kept only until the event is sent.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const rl = checkRateLimit(request, 'write');
  if (!rl.allowed) return NextResponse.json({ ok: false }, { status: 429 });
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const event = MIRRORED_EVENTS.find((e) => e === body?.event) as MirroredEvent | undefined;
  if (!body || !event || !isMirrorEventId(event, body.eventId) || body.consent !== true) return NextResponse.json({ ok: false }, { status: 400 });

  const db = getFirestore(getAdminApp());
  const settings = (await db.collection('settings').doc('marketing').get()).data() as { metaEnabled?: boolean } | undefined;
  if (!settings?.metaEnabled) return NextResponse.json({ ok: true, queued: false });

  const ids = Array.isArray(body.contentIds) ? body.contentIds.filter((x): x is string => typeof x === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(x)).slice(0, 50) : [];
  const contents = Array.isArray(body.contents)
    ? body.contents
        .filter((c): c is { id: string; quantity: number; itemPricePaise: number } => !!c && typeof c === 'object' && ids.includes((c as { id: string }).id))
        .map((c) => ({ id: c.id, quantity: Math.max(1, Math.min(100, Math.floor(Number(c.quantity) || 1))), itemPricePaise: Math.max(0, Math.min(10_000_000, Math.round(Number(c.itemPricePaise) || 0))) }))
        .slice(0, 50)
    : [];
  if (ids.length === 0) return NextResponse.json({ ok: false }, { status: 400 });
  const valuePaise = Math.max(0, Math.min(100_000_000, Math.round(Number(body.valuePaise) || 0)));
  const numItems = Math.max(1, Math.min(1000, Math.floor(Number(body.numItems) || 1)));
  const path = typeof body.sourcePath === 'string' && /^\/[A-Za-z0-9/_\-.]{0,200}$/.test(body.sourcePath) ? body.sourcePath : '/';
  const cookie = (v: unknown, re: RegExp) => (typeof v === 'string' && re.test(v) ? v : undefined);

  // Signed-in customer: their verified number and account id, hashed here. Guests send nothing personal.
  let hashedPhone: string | undefined;
  let hashedExternalId: string | undefined;
  const uid = await getUserIdFromAuthHeader(request).catch(() => null);
  if (uid) {
    hashedExternalId = sha256(uid);
    const phone = (((await db.collection('users').doc(uid).get()).data() as { phone?: string } | undefined) ?? {}).phone;
    const p = normalisePhone(phone);
    if (p) hashedPhone = sha256(p);
  }
  const ip = (request.headers.get('x-forwarded-for') ?? '').split(',')[0].trim();

  const ref = db.collection('metaEvents').doc(body.eventId as string);
  await ref
    .create({
      kind: 'mirror',
      eventName: event,
      status: 'queued',
      attempts: 0,
      eventTimeS: Math.floor(Date.now() / 1000),
      input: {
        sourceUrl: `${SITE_URL}${path}`,
        contentIds: ids,
        contents,
        valuePaise,
        numItems,
        ...(hashedPhone && { hashedPhone }),
        ...(hashedExternalId && { hashedExternalId }),
        ...(cookie(body.fbp, /^fb\.\d\.\d+\.\d+$/) && { fbp: body.fbp }),
        ...(cookie(body.fbc, /^fb\.\d\.\d+\.[A-Za-z0-9_-]{1,500}$/) && { fbc: body.fbc }),
        ...(ip && /^[0-9a-fA-F:.]{3,45}$/.test(ip) && { clientIp: ip }),
        ...(request.headers.get('user-agent') && { userAgent: request.headers.get('user-agent')!.slice(0, 400) }),
      },
      createdAt: new Date(),
      updatedAt: new Date(),
    })
    .catch(() => undefined); // the same event id twice: already queued
  return NextResponse.json({ ok: true, queued: true });
}
