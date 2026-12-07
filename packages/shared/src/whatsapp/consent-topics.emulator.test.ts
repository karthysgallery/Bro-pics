import { describe, it, expect, beforeAll } from 'vitest';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { customerIdForPhone } from '../billing/invoice-engine';
import type { Customer } from '../schemas/billing';
import { SUPPRESSIONS, recordCustomerOptIn, recordMarketingOptOut, recordSignInNotice, recordTopicChoice, topicEligibility } from './consent';

const enabled = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
const run = Date.now().toString().slice(-6);
const phone = (n: number) => `+9190${run}${String(n).padStart(2, '0')}`;

describe.skipIf(!enabled)('WhatsApp consent topics (Firestore emulator, synthetic numbers only)', { timeout: 30_000 }, () => {
  let db: Firestore;
  const now = '2026-12-02T06:00:00.000Z';
  const customer = async (p: string) => (await db.collection('customers').doc(customerIdForPhone(p)).get()).data() as Customer;
  const suppressed = async (p: string) => (await db.collection(SUPPRESSIONS).doc(customerIdForPhone(p)).get()).exists;
  beforeAll(() => {
    db = getFirestore(getApps()[0] ?? initializeApp({ projectId: 'demo-bropics' }));
  });

  it('sign-in notice: cart reminders on, offers and suggestions stay off, with the notice kept as evidence', async () => {
    const p = phone(41);
    expect(await recordSignInNotice(db, { phone: p, nowIso: now })).toBe(true);
    const c = await customer(p);
    expect(topicEligibility(c, 'cart_recovery', { suppressed: false }).eligible).toBe(true);
    expect(topicEligibility(c, 'offers', { suppressed: false }).eligible).toBe(false);
    expect(topicEligibility(c, 'recommendations', { suppressed: false }).eligible).toBe(false);
    expect(c.consent.topics?.cart_recovery).toMatchObject({ status: 'opted_in', source: 'whatsapp_signin' });
    expect(String(c.consent.topics?.cart_recovery?.evidence)).toContain('Reply STOP anytime');
    // Signing in again changes nothing.
    expect(await recordSignInNotice(db, { phone: p, nowIso: '2026-12-03T06:00:00.000Z' })).toBe(false);
  });

  it('sign-in notice never undoes a STOP or an account switch-off', async () => {
    const stopped = phone(42);
    await recordMarketingOptOut(db, { phone: stopped, source: 'whatsapp_reply', nowIso: now });
    expect(await recordSignInNotice(db, { phone: stopped, nowIso: now })).toBe(false);
    expect((await customer(stopped)).consent.marketing.status).toBe('opted_out');
    expect(await suppressed(stopped)).toBe(true);

    const switchedOff = phone(43);
    await recordTopicChoice(db, { phone: switchedOff, topic: 'cart_recovery', optIn: false, source: 'account', evidence: 'test', nowIso: now });
    expect(await recordSignInNotice(db, { phone: switchedOff, nowIso: now })).toBe(false);
    expect((await customer(switchedOff)).consent.topics?.cart_recovery?.status).toBe('opted_out');
  });

  it('sign-in notice keeps an earlier full yes (offers stay on)', async () => {
    const p = phone(44);
    await recordCustomerOptIn(db, { phone: p, source: 'pos', evidence: 'counter', nowIso: now, topics: ['offers'] });
    expect(await recordSignInNotice(db, { phone: p, nowIso: now })).toBe(true);
    const c = await customer(p);
    expect(topicEligibility(c, 'offers', { suppressed: false }).eligible).toBe(true);
    expect(topicEligibility(c, 'cart_recovery', { suppressed: false }).eligible).toBe(true);
  });

  it('saying yes to one topic does not switch on the others', async () => {
    const p = phone(1);
    await recordTopicChoice(db, { phone: p, topic: 'cart_recovery', optIn: true, source: 'account', evidence: 'test', nowIso: now });
    const c = await customer(p);
    expect(topicEligibility(c, 'cart_recovery', { suppressed: false }).eligible).toBe(true);
    expect(topicEligibility(c, 'offers', { suppressed: false }).eligible).toBe(false);
    expect(topicEligibility(c, 'recommendations', { suppressed: false }).eligible).toBe(false);
    expect(c.consent.topics?.cart_recovery).toMatchObject({ status: 'opted_in', source: 'account', at: now });
  });

  it('switching one topic off leaves the others and the marketing permission alone', async () => {
    const p = phone(2);
    await recordCustomerOptIn(db, { phone: p, source: 'checkout', evidence: 'ticked', nowIso: now });
    await recordTopicChoice(db, { phone: p, topic: 'offers', optIn: false, source: 'account', evidence: 'test', nowIso: now });
    const c = await customer(p);
    expect(c.consent.marketing.status).toBe('opted_in');
    expect(topicEligibility(c, 'offers', { suppressed: false }).eligible).toBe(false);
    expect(topicEligibility(c, 'cart_recovery', { suppressed: false }).eligible).toBe(true);
  });

  it('STOP turns every topic off and suppresses the number; START turns them back on', async () => {
    const p = phone(3);
    await recordCustomerOptIn(db, { phone: p, source: 'checkout', evidence: 'ticked', nowIso: now });
    await recordMarketingOptOut(db, { phone: p, source: 'whatsapp_reply', nowIso: now });
    let c = await customer(p);
    expect(Object.values(c.consent.topics ?? {}).every((t) => t.status === 'opted_out')).toBe(true);
    expect(await suppressed(p)).toBe(true);
    await recordCustomerOptIn(db, { phone: p, source: 'whatsapp_reply', evidence: 'START', nowIso: now });
    c = await customer(p);
    expect(topicEligibility(c, 'offers', { suppressed: await suppressed(p) }).eligible).toBe(true);
  });

  it('the signed-in customer switching a topic back on after an opt-out lifts it for that topic only', async () => {
    const p = phone(4);
    await recordCustomerOptIn(db, { phone: p, source: 'checkout', evidence: 'ticked', nowIso: now });
    await recordMarketingOptOut(db, { phone: p, source: 'checkout_untick', nowIso: now });
    await recordTopicChoice(db, { phone: p, topic: 'offers', optIn: true, source: 'account', evidence: 'test', nowIso: now });
    const c = await customer(p);
    expect(await suppressed(p)).toBe(false);
    expect(topicEligibility(c, 'offers', { suppressed: false }).eligible).toBe(true);
    expect(topicEligibility(c, 'cart_recovery', { suppressed: false }).eligible).toBe(false); // still off from the opt-out
  });

  it('a general yes (checkout box or START) keeps a topic the customer switched off in their account', async () => {
    const p = phone(5);
    await recordCustomerOptIn(db, { phone: p, source: 'checkout', evidence: 'ticked', nowIso: now });
    await recordTopicChoice(db, { phone: p, topic: 'offers', optIn: false, source: 'account', evidence: 'test', nowIso: now });
    await recordCustomerOptIn(db, { phone: p, source: 'checkout', evidence: 'ticked again', nowIso: now });
    const c = await customer(p);
    expect(topicEligibility(c, 'offers', { suppressed: false }).eligible).toBe(false);
    expect(topicEligibility(c, 'cart_recovery', { suppressed: false }).eligible).toBe(true);
  });

  it('switching a topic off before the shop knows the number is still remembered when they later say yes', async () => {
    const p = phone(6);
    await recordTopicChoice(db, { phone: p, topic: 'offers', optIn: false, source: 'account', evidence: 'test', nowIso: now });
    await recordCustomerOptIn(db, { phone: p, source: 'checkout', evidence: 'ticked', nowIso: now });
    const c = await customer(p);
    expect(topicEligibility(c, 'offers', { suppressed: false }).eligible).toBe(false);
    expect(topicEligibility(c, 'cart_recovery', { suppressed: false }).eligible).toBe(true);
  });

  it('a yes and a topic switched off at the same moment never lose the switch-off', async () => {
    const p = phone(7);
    await recordCustomerOptIn(db, { phone: p, source: 'checkout', evidence: 'ticked', nowIso: now });
    await Promise.all([
      recordTopicChoice(db, { phone: p, topic: 'offers', optIn: false, source: 'account', evidence: 'test', nowIso: now }),
      recordCustomerOptIn(db, { phone: p, source: 'checkout', evidence: 'again', nowIso: now }),
    ]);
    const c = await customer(p);
    expect(c.consent.topics?.offers?.status).toBe('opted_out');
  });
});
