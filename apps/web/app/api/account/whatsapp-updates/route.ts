import 'server-only';
import { NextResponse } from 'next/server';
import { billingDb } from '../../../../lib/billing/server';
import { getUserIdFromAuthHeader } from '../../../../lib/verify-id-token';
import { checkRateLimit } from '../../../../lib/rate-limit';
import { customerIdForPhone, normalizeIndianMobile } from '@bro-pics/shared/src/billing/invoice-engine';
import { isSuppressed, recordCustomerOptIn, recordMarketingOptOut } from '@bro-pics/shared/src/whatsapp/consent';
import type { Customer } from '@bro-pics/shared/src/schemas/billing';
import { loadRecoverySettings } from '@bro-pics/shared/src/recovery/recovery-service';

/**
 * The signed-in customer's own choice about WhatsApp reminders and offers (marketing permission).
 *  GET  → { status: 'opted_in' | 'not_opted_in' | 'opted_out', available }
 *  POST { optIn: boolean } → records the choice for the customer's VERIFIED sign-in number (never a number typed in a
 *       form), with the wording they agreed to as evidence. Unticking is a real opt-out.
 */

const OPT_IN_WORDING = 'Send me order reminders and offers on WhatsApp. Reply STOP anytime to stop.';

async function verifiedPhone(uid: string): Promise<string | null> {
  const snap = await billingDb().collection('users').doc(uid).get();
  const phone = (snap.data() as { phone?: string } | undefined)?.phone;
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
  // The box shows only once the owner switched it on (Admin → Cart recovery → Settings), after approving the wording.
  if (!(await loadRecoverySettings(billingDb())).checkoutOptInEnabled) return NextResponse.json({ status: 'not_opted_in', available: false });
  const phone = await verifiedPhone(uid);
  if (!phone) return NextResponse.json({ status: 'not_opted_in', available: false });
  const db = billingDb();
  const id = customerIdForPhone(phone);
  const c = (await db.collection('customers').doc(id).get()).data() as Customer | undefined;
  const marketing = c?.consent?.marketing?.status;
  const status = marketing === 'opted_out' || (await isSuppressed(db, id)) ? 'opted_out' : marketing === 'opted_in' ? 'opted_in' : 'not_opted_in';
  return NextResponse.json({ status, available: true });
}

export async function POST(request: Request): Promise<NextResponse> {
  const rl = checkRateLimit(request, 'write');
  if (!rl.allowed) return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds) } });
  const uid = await getUserIdFromAuthHeader(request);
  if (!uid) return NextResponse.json({ error: 'Sign in required' }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { optIn?: unknown } | null;
  if (typeof body?.optIn !== 'boolean') return NextResponse.json({ error: 'optIn must be true or false' }, { status: 400 });
  const phone = await verifiedPhone(uid);
  if (!phone) return NextResponse.json({ error: 'Your account has no verified WhatsApp number.' }, { status: 409 });
  const db = billingDb();
  const nowIso = new Date().toISOString();
  if (body.optIn) {
    await recordCustomerOptIn(db, { phone, source: 'checkout', evidence: `Ticked at checkout (signed in as ${uid}): "${OPT_IN_WORDING}"`, nowIso });
    await db.collection('customers').doc(customerIdForPhone(phone)).set({ userId: uid }, { merge: true });
  } else {
    await recordMarketingOptOut(db, { phone, source: 'checkout_untick', nowIso });
  }
  return NextResponse.json({ status: body.optIn ? 'opted_in' : 'opted_out' });
}
