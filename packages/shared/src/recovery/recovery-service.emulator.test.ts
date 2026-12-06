import { describe, it, expect, beforeAll } from 'vitest';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getFirestore, Timestamp, type Firestore } from 'firebase-admin/firestore';
import { MockTransport } from '../whatsapp/service';
import { customerIdForPhone } from '../billing/invoice-engine';
import { RECOVERIES, RECOVERY_SETTINGS_DOC, RECOVERY_TOKENS, DEFAULT_RECOVERY_SETTINGS, type CartRecovery, type PaymentProbe } from './recovery';
import { hashToken, lookupRecoveryToken, processRecord, restoreFromToken, runRecoverySweep, syncFromCart, syncFromOrder, type SweepDeps } from './recovery-service';

// Real Firestore (emulator): firebase emulators:exec --only firestore "cd packages/shared && npx vitest run src/recovery"
const enabled = Boolean(process.env.FIRESTORE_EMULATOR_HOST);

describe.skipIf(!enabled)('cart recovery (Firestore emulator, synthetic customers only)', { timeout: 60_000 }, () => {
  let db: Firestore;
  const run = Math.random().toString(36).slice(2, 8);
  let n = 0;
  const phoneRun = String(Math.floor(Math.random() * 1e6)).padStart(6, '0');
  const line = (title = 'Couple frame', price = 59900) => ({ variantId: `v_${run}`, personalizationId: `p_${run}_${++n}`, title, unitPriceSnapshot: price, qty: 1 });

  beforeAll(async () => {
    db = getFirestore(getApps()[0] ?? initializeApp({ projectId: 'demo-bropics' }));
    await db.collection(RECOVERY_SETTINGS_DOC.collection).doc(RECOVERY_SETTINGS_DOC.id).set({ ...DEFAULT_RECOVERY_SETTINGS, automationEnabled: true });
  });

  async function customer(opts: { optIn?: boolean; phone?: string } = {}) {
    const uid = `qa_rec_${run}_${++n}`;
    // Unique per run, so records left by earlier runs never share a number with this one.
    const phone = opts.phone ?? `+919${phoneRun}${String(1000 + n).slice(-3)}`;
    await db.collection('users').doc(uid).set({ phone, displayName: 'Test Customer' });
    await db.collection('customers').doc(customerIdForPhone(phone)).set({
      id: customerIdForPhone(phone),
      phone,
      consent: { transactional: { status: 'unknown', at: null, source: null }, marketing: { status: opts.optIn === false ? 'unknown' : 'opted_in', at: null, source: 'checkout' } },
    });
    return { uid, phone };
  }
  const active = async (uid: string) => {
    const s = await db.collection(RECOVERIES).where('userId', '==', uid).get();
    return s.docs.map((d) => d.data() as CartRecovery);
  };
  const deps = (over: Partial<SweepDeps> & { at: Date; probe?: PaymentProbe }): SweepDeps & { transport: MockTransport } => ({
    db,
    transport: new MockTransport(),
    mode: 'mock',
    allowedPhones: [],
    probePayment: async () => over.probe ?? { kind: 'none' },
    linkBase: 'https://example.test/continue/',
    now: () => over.at,
    ...over,
  }) as unknown as SweepDeps & { transport: MockTransport };
  // 12:00 India time on a fixed day, plus offsets.
  const base = Date.parse('2026-12-01T06:30:00.000Z');
  const at = (minutes: number) => new Date(base + minutes * 60_000);

  async function cartAt(uid: string, items: unknown[], minutes: number) {
    await db.collection('carts').doc(uid).set({ items });
    return syncFromCart(db, uid, items, { now: at(minutes) });
  }

  it('a shopper with no profile name is greeted by the name on their earlier order', async () => {
    const { uid } = await customer();
    await db.collection('users').doc(uid).set({ displayName: null }, { merge: true });
    await db.collection('orders').doc(`qa_ord_${run}_${++n}`).set({ userId: uid, status: 'delivered', paymentStatus: 'paid', addressJson: { recipientName: 'Priya Raman' }, createdAt: '2026-11-20T10:00:00.000Z' });
    await cartAt(uid, [line()], 0);
    const [rec] = await active(uid);
    expect(rec?.customerName).toBe('Priya Raman');
  });

  it('a cart creates ONE active record; edits refresh it; emptying closes it', async () => {
    const { uid } = await customer();
    expect(await cartAt(uid, [line()], 0)).toBe('created');
    expect(await cartAt(uid, [line(), line('Mug', 29900)], 5)).toBe('updated');
    let recs = await active(uid);
    expect(recs).toHaveLength(1);
    expect(recs[0]).toMatchObject({ active: true, segment: 'abandoned_cart', itemCount: 2, value: 89800, nextReminderAt: at(50).toISOString() });
    expect(await cartAt(uid, [], 6)).toBe('closed');
    recs = await active(uid);
    expect(recs[0]).toMatchObject({ active: false, closedReason: 'cart_emptied' });
  });

  it('sweep sends step 1 once with a token link; a second (concurrent) sweep does not send again', async () => {
    const { uid, phone } = await customer();
    await cartAt(uid, [line()], 0);
    const d1 = deps({ at: at(46) });
    const d2 = deps({ at: at(46) });
    await Promise.all([runRecoverySweep(d1), runRecoverySweep(d2)]);
    const sent = [...d1.transport.sent, ...d2.transport.sent].filter((m) => m.to === phone);
    expect(sent).toHaveLength(1);
    expect(sent[0].template).toBe('karthys_cart_reminder');
    const token = (sent[0].components.find((c) => c.type === 'button')!.parameters[0] as { text: string }).text;
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // Only the hash is stored; the raw token is nowhere in Firestore.
    expect((await db.collection(RECOVERY_TOKENS).doc(token).get()).exists).toBe(false);
    expect((await db.collection(RECOVERY_TOKENS).doc(hashToken(token)).get()).exists).toBe(true);
    const [rec] = await active(uid);
    expect(rec).toMatchObject({ stepsDone: 1, remindersSent: 1 });
    expect(rec.reminders[0]).toMatchObject({ step: 1, outcome: 'sent', template: 'karthys_cart_reminder' });
    const msg = (await db.collection('whatsappMessages').doc(`rec_${rec.id}_1`).get()).data();
    expect(msg).toMatchObject({ category: 'marketing', status: 'sent', related: { type: 'cart_recovery', id: rec.id } });
    // Same time again: step 2 is not due yet.
    const d3 = deps({ at: at(47) });
    await runRecoverySweep(d3);
    expect(d3.transport.sent.filter((m) => m.to === phone)).toHaveLength(0);
  });

  it('a sweep working from an old due list never sends the next step straight after the previous one', async () => {
    const { uid, phone } = await customer();
    await cartAt(uid, [line()], 0);
    const [rec0] = await active(uid);
    const d1 = deps({ at: at(46) });
    await runRecoverySweep(d1); // step 1 sent; next due in 24 h
    const d2 = deps({ at: at(46) });
    expect(await processRecord(d2, rec0.id, { ...DEFAULT_RECOVERY_SETTINGS, automationEnabled: true })).toBe('idle');
    expect(d2.transport.sent.filter((m) => m.to === phone)).toHaveLength(0);
    expect((await active(uid))[0]).toMatchObject({ stepsDone: 1, remindersSent: 1 });
  });

  it('no WhatsApp permission → nothing sent, the step is logged as skipped with the reason', async () => {
    const { uid, phone } = await customer({ optIn: false });
    await cartAt(uid, [line()], 0);
    const d = deps({ at: at(46) });
    await runRecoverySweep(d);
    expect(d.transport.sent.filter((m) => m.to === phone)).toHaveLength(0);
    const [rec] = await active(uid);
    expect(rec.reminders[0]).toMatchObject({ outcome: 'skipped', reason: 'Customer has not allowed WhatsApp messages.' });
  });

  it('RECOVERY_MODE off → nothing sent and no step used up', async () => {
    const { uid, phone } = await customer();
    await cartAt(uid, [line()], 0);
    const d = deps({ at: at(46), mode: 'off' });
    await runRecoverySweep(d);
    expect(d.transport.sent.filter((m) => m.to === phone)).toHaveLength(0);
    const [rec] = await active(uid);
    expect(rec.stepsDone).toBe(0);
    expect(Date.parse(rec.nextReminderAt!)).toBeGreaterThan(at(46).getTime());
  });

  it('checkout → failed payment (webhook) → retry message; then paid → recovered and reminders stop', async () => {
    const { uid, phone } = await customer();
    await cartAt(uid, [line()], 0);
    const orderId = `qa_rec_order_${run}_${++n}`;
    const order = { orderNo: 'KG-QA-1', userId: uid, status: 'pending_payment', paymentStatus: 'pending', total: 64900, razorpayOrderId: 'order_qa', placedAt: Timestamp.fromDate(at(1)) };
    await syncFromOrder(db, orderId, undefined, order, { now: at(1) });
    let [rec] = await active(uid);
    expect(rec).toMatchObject({ segment: 'abandoned_checkout', orderId, value: 64900 });
    await syncFromOrder(db, orderId, order, { ...order, paymentStatus: 'failed' }, { now: at(2) });
    [rec] = await active(uid);
    expect(rec.segment).toBe('failed_payment');

    // Razorpay says an attempt is still in progress → wait, no "failed" message.
    await db.collection('orders').doc(orderId).set({ ...order, paymentStatus: 'failed' });
    const dWait = deps({ at: at(47), probe: { kind: 'in_progress' } });
    await runRecoverySweep(dWait);
    expect(dWait.transport.sent.filter((m) => m.to === phone)).toHaveLength(0);
    [rec] = await active(uid);
    expect(rec.segment).toBe('pending_payment');

    // Every attempt failed → the payment-retry template.
    const dFail = deps({ at: at(110), probe: { kind: 'failed_only' } });
    await runRecoverySweep(dFail);
    const sent = dFail.transport.sent.filter((m) => m.to === phone);
    expect(sent).toHaveLength(1);
    expect(sent[0].template).toBe('karthys_payment_retry');

    // The customer pays: recovered, after a reminder; no later sweep sends anything.
    const paid = { ...order, status: 'paid', paymentStatus: 'paid' };
    await db.collection('orders').doc(orderId).set(paid);
    await syncFromOrder(db, orderId, { ...order, paymentStatus: 'failed' }, paid, { now: at(120) });
    [rec] = await active(uid);
    expect(rec).toMatchObject({ active: false, segment: 'recovered', recoveredOrderId: orderId, recoveredValue: 64900, recoveredAfterReminder: true, nextReminderAt: null });
    const dLater = deps({ at: at(3000) });
    await runRecoverySweep(dLater);
    expect(dLater.transport.sent.filter((m) => m.to === phone)).toHaveLength(0);
  });

  it('a paid order the record did not know about still stops the reminder (re-check before send)', async () => {
    const { uid, phone } = await customer();
    await cartAt(uid, [line()], 0);
    await db.collection('orders').doc(`qa_rec_other_${run}_${++n}`).set({ orderNo: 'KG-QA-2', userId: uid, status: 'payment_confirmed', paymentStatus: 'paid', total: 59900, placedAt: Timestamp.fromDate(at(10)) });
    const d = deps({ at: at(46) });
    await runRecoverySweep(d);
    expect(d.transport.sent.filter((m) => m.to === phone)).toHaveLength(0);
    const [rec] = await active(uid);
    expect(rec.segment).toBe('recovered');
  });

  it('STOP after the first reminder → later reminders are skipped', async () => {
    const { uid, phone } = await customer();
    await cartAt(uid, [line()], 0);
    const d1 = deps({ at: at(46) });
    await runRecoverySweep(d1);
    expect(d1.transport.sent.filter((m) => m.to === phone)).toHaveLength(1);
    await db.collection('customers').doc(customerIdForPhone(phone)).update({ 'consent.marketing': { status: 'opted_out', at: at(60).toISOString(), source: 'whatsapp_reply' } });
    const d2 = deps({ at: at(24 * 60 + 1) });
    await runRecoverySweep(d2);
    expect(d2.transport.sent.filter((m) => m.to === phone)).toHaveLength(0);
    const [rec] = await active(uid);
    expect(rec.reminders.find((r) => r.step === 2)).toMatchObject({ outcome: 'skipped', reason: 'Customer replied STOP.' });
  });

  it('never more than 3 reminders, then the record expires and its link stops working', async () => {
    const { uid, phone } = await customer();
    await cartAt(uid, [line()], 0);
    let total = 0;
    let lastToken = '';
    for (const m of [46, 24 * 60 + 1, 48 * 60 + 1, 60 * 60, 72 * 60]) {
      const d = deps({ at: at(m) });
      await runRecoverySweep(d);
      const mine = d.transport.sent.filter((x) => x.to === phone);
      total += mine.length;
      if (mine[0]) lastToken = (mine[0].components.find((c) => c.type === 'button')!.parameters[0] as { text: string }).text;
    }
    expect(total).toBe(3);
    expect((await lookupRecoveryToken(db, lastToken, at(73 * 60))).ok).toBe(true);
    await runRecoverySweep(deps({ at: at(8 * 24 * 60) }));
    const [rec] = await active(uid);
    expect(rec).toMatchObject({ active: false, segment: 'expired' });
    expect(await lookupRecoveryToken(db, lastToken, at(8 * 24 * 60))).toEqual({ ok: false, reason: 'expired' });
  });

  it('an ordinary quick purchase is NOT a recovery; a purchase after the cart was abandoned is', async () => {
    const quick = await customer();
    await cartAt(quick.uid, [line()], 0);
    const o = { orderNo: 'KG-QA-Q', userId: quick.uid, status: 'pending_payment', paymentStatus: 'pending', total: 59900, placedAt: Timestamp.fromDate(at(2)) };
    await syncFromOrder(db, `qa_rec_q_${run}`, undefined, o, { now: at(2) });
    expect(await syncFromOrder(db, `qa_rec_q_${run}`, o, { ...o, status: 'paid', paymentStatus: 'paid' }, { now: at(3) })).toBe('purchased');
    expect((await active(quick.uid))[0]).toMatchObject({ active: false, closedReason: 'purchased', recoveredAt: null });

    const late = await customer();
    await cartAt(late.uid, [line()], 0);
    const o2 = { ...o, userId: late.uid, orderNo: 'KG-QA-L', placedAt: Timestamp.fromDate(at(120)) };
    await syncFromOrder(db, `qa_rec_l_${run}`, o2, { ...o2, status: 'paid', paymentStatus: 'paid' }, { now: at(121) });
    expect((await active(late.uid))[0]).toMatchObject({ segment: 'recovered', recoveredAfterReminder: false });
  });

  it('emptying and refilling a cart does not restart the reminders (7-day cooldown); "Stop" blocks new ones', async () => {
    const { uid, phone } = await customer();
    await cartAt(uid, [line()], 0);
    const d1 = deps({ at: at(46) });
    await runRecoverySweep(d1);
    expect(d1.transport.sent.filter((m) => m.to === phone)).toHaveLength(1);
    await cartAt(uid, [], 50); // closed: cart emptied
    await cartAt(uid, [line('Again')], 55); // new record carries the reminder already used
    let open = (await active(uid)).find((r) => r.active)!;
    expect(open).toMatchObject({ stepsDone: 1, remindersSent: 1 });
    const d2 = deps({ at: at(100) });
    await runRecoverySweep(d2);
    expect(d2.transport.sent.filter((m) => m.to === phone)).toHaveLength(0); // reminder 1 not repeated

    await db.collection(RECOVERIES).doc(open.id).update({ active: false, closedReason: 'stopped_by_staff', updatedAt: at(101).toISOString() });
    await cartAt(uid, [], 102);
    await cartAt(uid, [line('Third')], 103);
    open = (await active(uid)).find((r) => r.active)!;
    expect(open).toMatchObject({ stepsDone: 3, nextReminderAt: null });
  });

  it('a definite WhatsApp rejection (throttled) is retried; a permanent error or a timeout is not (could double-send)', async () => {
    class Flaky extends MockTransport {
      constructor(private errors: string[]) {
        super();
      }
      override async sendTemplate(input: Parameters<MockTransport['sendTemplate']>[0]) {
        const e = this.errors.shift();
        if (e) throw new Error(e);
        return super.sendTemplate(input);
      }
    }
    const a = await customer();
    await cartAt(a.uid, [line()], 0);
    const flaky = new Flaky(['WhatsApp: Too many messages (code 130429)']);
    await runRecoverySweep({ ...deps({ at: at(46) }), transport: flaky });
    let [rec] = await active(a.uid);
    expect(rec).toMatchObject({ stepsDone: 0, remindersSent: 0 });
    await runRecoverySweep({ ...deps({ at: at(60) }), transport: flaky }); // after the 5-minute backoff
    [rec] = await active(a.uid);
    expect(rec).toMatchObject({ stepsDone: 1, remindersSent: 1 });
    expect(flaky.sent.filter((m) => m.to === a.phone)).toHaveLength(1);

    const b = await customer();
    await cartAt(b.uid, [line()], 0);
    await runRecoverySweep({ ...deps({ at: at(46) }), transport: new Flaky(['WhatsApp: Template name does not exist (code 132001)']) });
    [rec] = await active(b.uid);
    expect(rec).toMatchObject({ stepsDone: 1, remindersSent: 0 });
    expect(rec.reminders[0]).toMatchObject({ outcome: 'failed' });

    const c = await customer();
    await cartAt(c.uid, [line()], 0);
    await runRecoverySweep({ ...deps({ at: at(46) }), transport: new Flaky(['WhatsApp: HTTP 504']) });
    [rec] = await active(c.uid);
    expect(rec).toMatchObject({ stepsDone: 1, remindersSent: 0 }); // not retried: it may have been delivered
  });

  it('restore link: only the owner can restore; items merge into the current cart without duplicates', async () => {
    const { uid, phone } = await customer();
    const saved = line('Heart mosaic');
    await cartAt(uid, [saved], 0);
    const d = deps({ at: at(46) });
    await runRecoverySweep(d);
    const token = (d.transport.sent.find((m) => m.to === phone)!.components.find((c) => c.type === 'button')!.parameters[0] as { text: string }).text;

    expect(await restoreFromToken(db, token, 'someone_else', at(50))).toEqual({ ok: false, reason: 'wrong_account' });
    expect(await restoreFromToken(db, 'x'.repeat(43), uid, at(50))).toEqual({ ok: false, reason: 'invalid' });

    // Meanwhile the cart holds something else: the saved design is added next to it, never replacing it.
    const mug = line('Mug');
    await db.collection('carts').doc(uid).set({ items: [mug] });
    expect(await restoreFromToken(db, token, uid, at(55))).toEqual({ ok: true, goTo: 'cart', added: 1 });
    expect(await restoreFromToken(db, token, uid, at(56))).toEqual({ ok: true, goTo: 'cart', added: 0 });
    const cart = (await db.collection('carts').doc(uid).get()).data() as { items: Array<{ title: string }> };
    expect(cart.items.map((i) => i.title).sort()).toEqual(['Heart mosaic', 'Mug']);
    const [rec] = await active(uid);
    expect(rec.restoredAt).toBe(at(56).toISOString());
  });
});
