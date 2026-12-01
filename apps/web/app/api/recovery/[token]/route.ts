import 'server-only';
import { NextResponse } from 'next/server';
import { billingDb } from '../../../../lib/billing/server';
import { getUserIdFromAuthHeader } from '../../../../lib/verify-id-token';
import { checkRateLimit } from '../../../../lib/rate-limit';
import { lookupRecoveryToken, markTokenOpened, restoreFromToken } from '@bro-pics/shared/src/recovery/recovery-service';

/**
 * "Continue your order" link (from a WhatsApp reminder). The token is random and only its hash is stored.
 *  GET  → what was saved (item names, quantities, the saved value). No name, phone, order id or account id is ever
 *         returned, so a forwarded link reveals nothing about the customer. The link never signs anyone in.
 *  POST → (signed in) puts the saved items back into the customer's own cart. Only the account it belongs to.
 */

const REASON_TEXT: Record<string, string> = {
  invalid: 'This link is not valid.',
  expired: 'This link has expired.',
  completed: 'This order has already been placed. Thank you!',
  wrong_account: 'This link belongs to a different account. Sign in with the WhatsApp number the reminder was sent to.',
};

const noStore = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };

export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }): Promise<NextResponse> {
  const rl = checkRateLimit(request, 'read');
  if (!rl.allowed) return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds) } });
  const { token } = await params;
  const db = billingDb();
  const found = await lookupRecoveryToken(db, token);
  if (!found.ok) return NextResponse.json({ ok: false, reason: found.reason, message: REASON_TEXT[found.reason] }, { status: found.reason === 'invalid' ? 404 : 410, headers: noStore });
  await markTokenOpened(db, token, new Date().toISOString()).catch(() => undefined);
  const r = found.value.record;
  return NextResponse.json(
    {
      ok: true,
      items: r.items.slice(0, 20).map((l) => ({ title: String(l.title ?? 'Photo frame').slice(0, 120), qty: Math.max(1, Number(l.qty) || 1) })),
      moreItems: Math.max(0, r.items.length - 20),
      value: r.value,
      paymentFailed: r.segment === 'failed_payment',
    },
    { headers: noStore }
  );
}

export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }): Promise<NextResponse> {
  const rl = checkRateLimit(request, 'write');
  if (!rl.allowed) return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds) } });
  const uid = await getUserIdFromAuthHeader(request);
  if (!uid) return NextResponse.json({ ok: false, reason: 'sign_in', message: 'Sign in to continue.' }, { status: 401, headers: noStore });
  const { token } = await params;
  const result = await restoreFromToken(billingDb(), token, uid);
  if (!result.ok) return NextResponse.json({ ok: false, reason: result.reason, message: REASON_TEXT[result.reason] }, { status: result.reason === 'wrong_account' ? 403 : result.reason === 'invalid' ? 404 : 410, headers: noStore });
  return NextResponse.json({ ok: true, goTo: result.goTo === 'checkout' ? '/checkout' : '/cart', added: result.added }, { headers: noStore });
}
