import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RECOVERY_SETTINGS,
  decidePreSend,
  inQuietHours,
  itemSummary,
  maskPhone,
  nextSendableTime,
  readRecoverySettings,
  recoveryTemplateName,
  stepDueAt,
  templateForStep,
  templateVariables,
  validateRecoverySettings,
  type PreSendFacts,
} from './recovery';
import { probeFromPayments } from './recovery-service';

// 06:30 UTC = 12:00 India time (outside quiet hours).
const NOON_IST = new Date('2026-12-01T06:30:00.000Z');
const settingsOn = { ...DEFAULT_RECOVERY_SETTINGS, automationEnabled: true };

function facts(over: Partial<PreSendFacts> = {}, rec: Partial<PreSendFacts['record']> = {}): PreSendFacts {
  return {
    now: NOON_IST,
    record: {
      active: true,
      segment: 'abandoned_cart',
      stepsDone: 0,
      remindersSent: 0,
      value: 59900,
      manualRequestedAt: null,
      nextReminderAt: NOON_IST.toISOString(),
      phone: '+919000000001',
      lastActivityAt: new Date(NOON_IST.getTime() - 50 * 60_000).toISOString(),
      ...rec,
    },
    settings: settingsOn,
    paidOrder: null,
    order: null,
    cartItemCount: 1,
    payment: { kind: 'none' },
    consent: 'opted_in',
    mode: 'mock',
    allowedPhones: [],
    ...over,
  };
}

const pendingOrder = { id: 'o1', orderNo: 'KG-1', userId: 'u1', status: 'pending_payment', paymentStatus: 'pending', total: 59900, razorpayOrderId: 'order_x' };

describe('decidePreSend', () => {
  it('sends step 1 of an abandoned cart when everything allows it', () => {
    expect(decidePreSend(facts())).toEqual({ action: 'send', step: 1, segment: 'abandoned_cart' });
  });

  it('a paid order stops everything (recovered), even with reminders left', () => {
    const paid = { ...pendingOrder, status: 'paid', paymentStatus: 'paid' };
    expect(decidePreSend(facts({ paidOrder: paid })).action).toBe('recovered');
    expect(decidePreSend(facts({ order: paid })).action).toBe('recovered');
  });

  it('never sends while RECOVERY_MODE is off, or automation is off (unless staff asked)', () => {
    expect(decidePreSend(facts({ mode: 'off' })).action).toBe('idle');
    expect(decidePreSend(facts({ settings: DEFAULT_RECOVERY_SETTINGS })).action).toBe('idle');
    expect(decidePreSend(facts({ settings: DEFAULT_RECOVERY_SETTINGS }, { manualRequestedAt: NOON_IST.toISOString() })).action).toBe('send');
    expect(decidePreSend(facts({ mode: 'off' }, { manualRequestedAt: NOON_IST.toISOString() })).action).toBe('idle');
  });

  it('needs marketing permission: not opted in, STOP, suppressed or no number → the step is skipped, never sent', () => {
    for (const consent of ['not_opted_in', 'opted_out', 'suppressed', 'invalid_phone'] as const) {
      expect(decidePreSend(facts({ consent })).action).toBe('skip_step');
    }
  });

  it('closes an abandoned cart that was emptied', () => {
    expect(decidePreSend(facts({ cartItemCount: 0 }))).toEqual({ action: 'close', reason: 'cart_emptied' });
  });

  it('pending order: abandoned checkout; webhook-failed order: failed payment', () => {
    expect(decidePreSend(facts({ order: pendingOrder }, { segment: 'abandoned_checkout' }))).toMatchObject({ action: 'send', segment: 'abandoned_checkout' });
    expect(decidePreSend(facts({ order: { ...pendingOrder, paymentStatus: 'failed' } }))).toMatchObject({ action: 'send', segment: 'failed_payment' });
  });

  it('never messages while Razorpay shows money captured or a payment in progress, or cannot be reached', () => {
    expect(decidePreSend(facts({ order: pendingOrder, payment: { kind: 'captured' } }))).toMatchObject({ action: 'wait', segment: 'pending_payment' });
    expect(decidePreSend(facts({ order: pendingOrder, payment: { kind: 'in_progress' } }))).toMatchObject({ action: 'wait', segment: 'pending_payment' });
    expect(decidePreSend(facts({ order: pendingOrder, payment: { kind: 'unknown' } })).action).toBe('wait');
  });

  it('at most 3 reminders', () => {
    expect(decidePreSend(facts({}, { stepsDone: 3, remindersSent: 3 })).action).toBe('idle');
    expect(decidePreSend(facts({}, { stepsDone: 1, remindersSent: 3 })).action).toBe('idle');
  });

  it('waits for the morning in quiet hours (India time)', () => {
    const night = new Date('2026-12-01T17:00:00.000Z'); // 22:30 IST
    const d = decidePreSend(facts({ now: night }, { lastActivityAt: new Date(night.getTime() - 50 * 60_000).toISOString() }));
    expect(d.action).toBe('wait');
    if (d.action === 'wait') expect(new Date(d.until).toISOString()).toBe('2026-12-02T03:30:00.000Z'); // 09:00 IST
  });

  it('skips a reminder whose time passed instead of sending it days late', () => {
    const old = new Date(NOON_IST.getTime() - 30 * 60 * 60_000).toISOString(); // 30 h ago: step 2 (24 h) is already due
    expect(decidePreSend(facts({}, { lastActivityAt: old }))).toMatchObject({ action: 'skip_step', reason: 'The time for this reminder passed.' });
  });

  it('live test list: only listed numbers are messaged', () => {
    expect(decidePreSend(facts({ mode: 'live', allowedPhones: ['+91 90000 00002'] })).action).toBe('skip_step');
    expect(decidePreSend(facts({ mode: 'live', allowedPhones: ['9000000001'] })).action).toBe('send');
  });

  it('minimum value applies to automatic reminders only', () => {
    const s = { ...settingsOn, minValue: 100000 };
    expect(decidePreSend(facts({ settings: s })).action).toBe('skip_step');
    expect(decidePreSend(facts({ settings: s }, { manualRequestedAt: NOON_IST.toISOString() })).action).toBe('send');
  });
});

describe('settings', () => {
  it('defaults are off with 45 min / 24 h / 48 h', () => {
    expect(readRecoverySettings(undefined)).toEqual(DEFAULT_RECOVERY_SETTINGS);
    expect(DEFAULT_RECOVERY_SETTINGS.automationEnabled).toBe(false);
    expect(DEFAULT_RECOVERY_SETTINGS.checkoutOptInEnabled).toBe(false);
    expect(DEFAULT_RECOVERY_SETTINGS.steps.map((s) => s.delayMinutes)).toEqual([45, 1440, 2880]);
  });
  it('rejects bad input', () => {
    const ok = { ...DEFAULT_RECOVERY_SETTINGS };
    expect(validateRecoverySettings(ok).ok).toBe(true);
    expect(validateRecoverySettings({ ...ok, steps: [{ delayMinutes: 10 }] }).ok).toBe(false);
    expect(validateRecoverySettings({ ...ok, steps: [{ delayMinutes: 60 }, { delayMinutes: 50 }] }).ok).toBe(false);
    expect(validateRecoverySettings({ ...ok, steps: [1, 2, 3, 4].map((i) => ({ delayMinutes: i * 60 })) }).ok).toBe(false);
    expect(validateRecoverySettings({ ...ok, expiryHours: 24 }).ok).toBe(false); // before the 48 h reminder
    expect(validateRecoverySettings({ ...ok, automationEnabled: 'yes' }).ok).toBe(false);
  });
  it('step times come from the last activity', () => {
    expect(stepDueAt('2026-12-01T00:00:00.000Z', 0, DEFAULT_RECOVERY_SETTINGS)).toBe('2026-12-01T00:45:00.000Z');
    expect(stepDueAt('2026-12-01T00:00:00.000Z', 3, DEFAULT_RECOVERY_SETTINGS)).toBeNull();
  });
});

describe('quiet hours', () => {
  it('21:00–09:00 India time', () => {
    expect(inQuietHours(new Date('2026-12-01T15:29:00Z'), DEFAULT_RECOVERY_SETTINGS)).toBe(false); // 20:59
    expect(inQuietHours(new Date('2026-12-01T15:30:00Z'), DEFAULT_RECOVERY_SETTINGS)).toBe(true); // 21:00
    expect(inQuietHours(new Date('2026-12-02T03:29:00Z'), DEFAULT_RECOVERY_SETTINGS)).toBe(true); // 08:59
    expect(nextSendableTime(new Date('2026-12-02T03:29:00Z'), DEFAULT_RECOVERY_SETTINGS).toISOString()).toBe('2026-12-02T03:44:00.000Z');
  });
});

describe('templates', () => {
  it('picks the template per step and segment', () => {
    expect(templateForStep(1, 'abandoned_cart', 3)).toBe('cart_reminder');
    expect(templateForStep(1, 'abandoned_checkout', 3)).toBe('checkout_reminder');
    expect(templateForStep(2, 'failed_payment', 3)).toBe('payment_retry');
    expect(templateForStep(3, 'abandoned_cart', 3)).toBe('last_reminder');
  });
  it('variables carry no ids or phone numbers', () => {
    const v = templateVariables('checkout_reminder', { customerName: 'Priya Kumar', items: [{ title: 'Couple frame' } as never, { title: 'Mug' } as never], value: 129900 });
    expect(v).toEqual(['Priya', 'Couple frame + 1 more', '1,299']);
    expect(itemSummary([])).toBe('your photo frame');
  });
  it('template names can be overridden only with a valid name', () => {
    expect(recoveryTemplateName('cart_reminder', {})).toBe('karthys_cart_reminder');
    expect(recoveryTemplateName('cart_reminder', { RECOVERY_TEMPLATE_CART: 'my_cart_v2' })).toBe('my_cart_v2');
    expect(recoveryTemplateName('cart_reminder', { RECOVERY_TEMPLATE_CART: 'Bad Name!' })).toBe('karthys_cart_reminder');
  });
  it('masks phone numbers', () => {
    expect(maskPhone('+919876543210')).toBe('+91 98••••3210');
  });
});

describe('Razorpay probe', () => {
  it('maps payment attempts safely', () => {
    expect(probeFromPayments([])).toEqual({ kind: 'none' });
    expect(probeFromPayments([{ status: 'failed' }, { status: 'captured' }])).toEqual({ kind: 'captured' });
    expect(probeFromPayments([{ status: 'failed' }, { status: 'authorized' }])).toEqual({ kind: 'in_progress' });
    expect(probeFromPayments([{ status: 'failed' }, { status: 'failed' }])).toEqual({ kind: 'failed_only' });
  });
});
