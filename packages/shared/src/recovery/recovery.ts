import type { CartLine } from '../cart/merge-cart-items';

/**
 * Abandoned cart & payment recovery: the pure rules (no Firestore, no network), shared by the Cloud Functions that keep
 * the records and send reminders, the Admin screen and the "continue your order" page.
 *
 * One ACTIVE record per signed-in customer (`cartRecoveries/{id}`, `active: true`). It is fed only by server-side
 * changes: the customer's cart document, their orders, and the Razorpay webhook's verdict on the order. A browser event
 * never decides that a payment failed.
 */

export const RECOVERIES = 'cartRecoveries';
export const RECOVERY_TOKENS = 'recoveryTokens';
/** Private (no client rule matches it, so only the server reads it). Not under settings/, which the shop can read. */
export const RECOVERY_SETTINGS_DOC = { collection: 'cartRecoveryConfig', id: 'settings' } as const;

export const SEGMENTS = ['abandoned_cart', 'abandoned_checkout', 'failed_payment', 'pending_payment', 'recovered', 'expired'] as const;
export type RecoverySegment = (typeof SEGMENTS)[number];

export const SEGMENT_LABEL: Record<RecoverySegment, string> = {
  abandoned_cart: 'Abandoned cart',
  abandoned_checkout: 'Abandoned checkout',
  failed_payment: 'Failed payment',
  pending_payment: 'Pending payment',
  recovered: 'Recovered',
  expired: 'Expired',
};

/** Why an active record was closed without a purchase. */
export type CloseReason = 'cart_emptied' | 'expired' | 'stopped_by_staff' | 'opted_out' | 'purchased';
// 'purchased' = the customer paid before the cart ever counted as abandoned (an ordinary purchase). Such records are
// not recoveries and are left out of every Admin number.

export type ReminderOutcome = 'sent' | 'skipped' | 'failed';

export interface ReminderLog {
  step: number;
  outcome: ReminderOutcome;
  at: string;
  template: string | null;
  /** whatsappMessages doc id, for delivery / read status. */
  messageId: string | null;
  /** Why it was skipped or failed, in staff words. */
  reason: string | null;
  manual: boolean;
}

/** A cart line as kept on the record: exactly what the cart had, so a restore puts back the same design. */
export type RecoveryLine = CartLine;

export interface CartRecovery {
  id: string;
  userId: string;
  active: boolean;
  segment: RecoverySegment;
  customerName: string | null;
  /** E.164 from the verified sign-in. Server and Admin only; never in a URL or a customer page. */
  phone: string | null;
  items: RecoveryLine[];
  itemCount: number;
  /** Paise, from the cart's own unit prices (the order total once an order exists). Checkout recalculates real prices. */
  value: number;
  orderId: string | null;
  orderNo: string | null;
  razorpayOrderId: string | null;
  lastActivityAt: string;
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
  /** The next reminder may go out at or after this time; null = nothing scheduled. */
  nextReminderAt: string | null;
  remindersSent: number;
  /** Steps already handled (sent, skipped or failed for good), so a step is never repeated. */
  stepsDone: number;
  reminders: ReminderLog[];
  /** Staff asked for the next reminder now (still needs permission and the server switch). */
  manualRequestedAt: string | null;
  recoveredAt: string | null;
  recoveredOrderId: string | null;
  recoveredValue: number | null;
  /** True when the purchase came after at least one reminder. */
  recoveredAfterReminder: boolean;
  closedReason: CloseReason | null;
  contacted: { by: string; at: string; note: string | null } | null;
  linkOpenedAt: string | null;
  restoredAt: string | null;
}

// ---------------------------------------------------------------------------
// Settings (Admin → Cart recovery → Settings). Stored at cartRecoveryConfig/settings.

export interface RecoveryStep {
  /** Minutes after the customer's last activity. */
  delayMinutes: number;
}

export interface RecoverySettings {
  /** Automatic reminders. Off by default; also needs RECOVERY_MODE on the server. */
  automationEnabled: boolean;
  steps: RecoveryStep[];
  /** No message is sent from quietStartHour to quietEndHour (India time); it waits for the morning. */
  quietStartHour: number;
  quietEndHour: number;
  /** A record with no purchase this long after the last activity is closed as expired (and its link stops working). */
  expiryHours: number;
  /** Carts below this value (paise) get no automatic reminder. */
  minValue: number;
  /** Show the "WhatsApp reminders and offers" box at checkout. Off until the owner approves the wording. */
  checkoutOptInEnabled: boolean;
}

export const MAX_REMINDERS = 3;

export const DEFAULT_RECOVERY_SETTINGS: RecoverySettings = {
  automationEnabled: false,
  steps: [{ delayMinutes: 45 }, { delayMinutes: 24 * 60 }, { delayMinutes: 48 * 60 }],
  quietStartHour: 21,
  quietEndHour: 9,
  expiryHours: 7 * 24,
  minValue: 0,
  checkoutOptInEnabled: false,
};

const int = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) ? v : null);

/** Reads stored settings over the defaults; anything malformed falls back to the default for that field. */
export function readRecoverySettings(raw: unknown): RecoverySettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const v = validateRecoverySettings({ ...DEFAULT_RECOVERY_SETTINGS, ...r });
  return v.ok ? v.value : { ...DEFAULT_RECOVERY_SETTINGS, automationEnabled: r.automationEnabled === true, checkoutOptInEnabled: r.checkoutOptInEnabled === true };
}

export function validateRecoverySettings(input: unknown): { ok: true; value: RecoverySettings } | { ok: false; message: string } {
  const r = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  if (typeof r.automationEnabled !== 'boolean') return { ok: false, message: 'automationEnabled must be true or false.' };
  const checkoutOptInEnabled = r.checkoutOptInEnabled === undefined ? false : r.checkoutOptInEnabled;
  if (typeof checkoutOptInEnabled !== 'boolean') return { ok: false, message: 'checkoutOptInEnabled must be true or false.' };
  if (!Array.isArray(r.steps) || r.steps.length < 1 || r.steps.length > MAX_REMINDERS) return { ok: false, message: `Set 1 to ${MAX_REMINDERS} reminders.` };
  const steps: RecoveryStep[] = [];
  let previous = 0;
  for (const [i, s] of r.steps.entries()) {
    const d = int((s as Record<string, unknown> | null)?.delayMinutes);
    if (d === null || d < 30 || d > 7 * 24 * 60) return { ok: false, message: `Reminder ${i + 1}: the wait must be between 30 minutes and 7 days.` };
    if (d <= previous) return { ok: false, message: `Reminder ${i + 1} must come after reminder ${i}.` };
    previous = d;
    steps.push({ delayMinutes: d });
  }
  const qs = int(r.quietStartHour);
  const qe = int(r.quietEndHour);
  if (qs === null || qe === null || qs < 0 || qs > 23 || qe < 0 || qe > 23) return { ok: false, message: 'Quiet hours must be whole hours from 0 to 23.' };
  const expiry = int(r.expiryHours);
  if (expiry === null || expiry < 24 || expiry > 30 * 24) return { ok: false, message: 'Expiry must be between 1 and 30 days.' };
  if (expiry * 60 <= previous) return { ok: false, message: 'Expiry must be later than the last reminder.' };
  const minValue = int(r.minValue);
  if (minValue === null || minValue < 0 || minValue > 10_000_000) return { ok: false, message: 'Minimum cart value is not valid.' };
  return { ok: true, value: { automationEnabled: r.automationEnabled, steps, quietStartHour: qs, quietEndHour: qe, expiryHours: expiry, minValue, checkoutOptInEnabled } };
}

// ---------------------------------------------------------------------------
// Scheduling

const MIN = 60_000;

/** When step `stepIndex` (0-based) is due, measured from the last activity. Null when there is no such step. */
export function stepDueAt(lastActivityAt: string, stepIndex: number, settings: RecoverySettings): string | null {
  const step = settings.steps[stepIndex];
  if (!step || stepIndex >= MAX_REMINDERS) return null;
  return new Date(Date.parse(lastActivityAt) + step.delayMinutes * MIN).toISOString();
}

/**
 * A cart counts as ABANDONED once a reminder went out, or once the first reminder's wait has passed since the last
 * activity. Before that the customer is simply still shopping or paying, and a purchase then is an ordinary sale.
 */
export function isAbandoned(r: Pick<CartRecovery, 'remindersSent' | 'lastActivityAt'>, settings: Pick<RecoverySettings, 'steps'>, at: Date): boolean {
  if (r.remindersSent > 0) return true;
  const first = settings.steps[0]?.delayMinutes ?? DEFAULT_RECOVERY_SETTINGS.steps[0].delayMinutes;
  return at.getTime() >= Date.parse(r.lastActivityAt) + first * MIN;
}

export function expiresAtFor(lastActivityAt: string, settings: RecoverySettings): string {
  return new Date(Date.parse(lastActivityAt) + settings.expiryHours * 60 * MIN).toISOString();
}

/** India Standard Time hour (UTC+5:30, no daylight saving). */
export function istHour(at: Date): number {
  return new Date(at.getTime() + 330 * MIN).getUTCHours();
}

export function inQuietHours(at: Date, settings: Pick<RecoverySettings, 'quietStartHour' | 'quietEndHour'>): boolean {
  const h = istHour(at);
  const { quietStartHour: s, quietEndHour: e } = settings;
  if (s === e) return false;
  return s < e ? h >= s && h < e : h >= s || h < e;
}

/** The first moment at or after `at` outside quiet hours (checked in 15-minute steps, at most a day ahead). */
export function nextSendableTime(at: Date, settings: Pick<RecoverySettings, 'quietStartHour' | 'quietEndHour'>): Date {
  let t = at;
  for (let i = 0; i < 4 * 24 && inQuietHours(t, settings); i++) t = new Date(t.getTime() + 15 * MIN);
  return t;
}

// ---------------------------------------------------------------------------
// What the cart / order says

export interface OrderView {
  id: string;
  orderNo: string;
  userId: string;
  status: string;
  paymentStatus: string;
  total: number;
  razorpayOrderId: string | null;
}

export const PAID_ORDER_STATUSES = new Set([
  'paid',
  'payment_confirmed',
  'photo_validation',
  'print_rendering',
  'print_ready',
  'in_production',
  'printed_packed',
  'quality_check',
  'packed',
  'rework',
  'shipped',
  'delivered',
  'refunded',
  'replacement_issued',
]);

export function orderIsPaid(o: Pick<OrderView, 'status' | 'paymentStatus'>): boolean {
  return o.paymentStatus === 'paid' || o.paymentStatus === 'refunded' || PAID_ORDER_STATUSES.has(o.status);
}

/** The segment for an order still waiting for money. Only the Razorpay webhook (server) ever sets paymentStatus 'failed'. */
export function segmentForUnpaidOrder(o: Pick<OrderView, 'status' | 'paymentStatus'>): RecoverySegment | null {
  if (o.status !== 'pending_payment') return null;
  return o.paymentStatus === 'failed' ? 'failed_payment' : 'abandoned_checkout';
}

export function cartValue(items: Array<Pick<CartLine, 'unitPriceSnapshot' | 'qty'>>): number {
  return items.reduce((sum, l) => sum + Math.max(0, Math.round(Number(l.unitPriceSnapshot) || 0)) * Math.max(1, Math.round(Number(l.qty) || 1)), 0);
}

export function itemCount(items: Array<Pick<CartLine, 'qty'>>): number {
  return items.reduce((n, l) => n + Math.max(1, Math.round(Number(l.qty) || 1)), 0);
}

/** "Couple frame" / "Couple frame + 2 more": the short item text used in a reminder. */
export function itemSummary(items: Array<Pick<CartLine, 'title'>>): string {
  if (!items.length) return 'your photo frame';
  const first = String(items[0].title ?? '').trim().slice(0, 60) || 'your photo frame';
  return items.length > 1 ? `${first} + ${items.length - 1} more` : first;
}

export function firstName(name: string | null | undefined): string {
  const n = String(name ?? '').trim().split(/\s+/)[0] ?? '';
  return n.slice(0, 30) || 'there';
}

// ---------------------------------------------------------------------------
// Pre-send decision (pure). The caller gathers fresh facts; this says what to do.

export type PaymentProbe =
  | { kind: 'none' } // no Razorpay order, or nothing to check
  | { kind: 'captured' } // money is in: do not message, the webhook / reconciliation will mark it paid
  | { kind: 'in_progress' } // created / authorized attempt: wait, never call it failed
  | { kind: 'failed_only' } // every attempt failed
  | { kind: 'unknown' }; // Razorpay could not be reached: do not risk a wrong message

export interface PreSendFacts {
  now: Date;
  record: Pick<CartRecovery, 'active' | 'segment' | 'stepsDone' | 'remindersSent' | 'value' | 'manualRequestedAt' | 'nextReminderAt' | 'phone' | 'lastActivityAt'>;
  settings: RecoverySettings;
  /** A paid order by this customer since the record began. */
  paidOrder: OrderView | null;
  /** The record's order as it is now (null when there is none). */
  order: OrderView | null;
  /** Items in the customer's cart right now. */
  cartItemCount: number;
  payment: PaymentProbe;
  consent: 'opted_in' | 'not_opted_in' | 'opted_out' | 'suppressed' | 'invalid_phone';
  /** RECOVERY_MODE on the server: off sends nothing. */
  mode: 'off' | 'mock' | 'live';
  /** Live test list: when non-empty, only these numbers (last 10 digits) may be messaged. */
  allowedPhones: string[];
}

export type PreSendDecision =
  | { action: 'recovered'; order: OrderView }
  | { action: 'close'; reason: CloseReason }
  | { action: 'wait'; until: string; segment?: RecoverySegment; why: string }
  | { action: 'skip_step'; reason: string; segment?: RecoverySegment }
  | { action: 'send'; step: number; segment: RecoverySegment }
  | { action: 'idle'; why: string };

export function decidePreSend(f: PreSendFacts): PreSendDecision {
  const { record, settings, now } = f;
  if (!record.active) return { action: 'idle', why: 'Record is closed.' };
  if (f.paidOrder) return { action: 'recovered', order: f.paidOrder };
  if (f.order && orderIsPaid(f.order)) return { action: 'recovered', order: f.order };

  // What the customer is stuck on now.
  let segment: RecoverySegment = record.segment;
  if (f.order && f.order.status === 'pending_payment') segment = segmentForUnpaidOrder(f.order) ?? segment;
  if (f.order && f.order.status !== 'pending_payment' && f.cartItemCount > 0) segment = 'abandoned_cart'; // order cancelled / superseded
  if (!f.order && segment !== 'abandoned_cart') segment = 'abandoned_cart';
  if (segment === 'abandoned_cart' && f.cartItemCount === 0) return { action: 'close', reason: 'cart_emptied' };

  if (f.order && f.order.status === 'pending_payment') {
    if (f.payment.kind === 'captured') return { action: 'wait', until: new Date(now.getTime() + 30 * MIN).toISOString(), segment: 'pending_payment', why: 'Razorpay shows the money arrived; waiting for the order to be marked paid.' };
    if (f.payment.kind === 'in_progress') return { action: 'wait', until: new Date(now.getTime() + 60 * MIN).toISOString(), segment: 'pending_payment', why: 'A payment is still in progress at Razorpay.' };
    if (f.payment.kind === 'unknown') return { action: 'wait', until: new Date(now.getTime() + 30 * MIN).toISOString(), why: 'Could not check Razorpay; trying again later.' };
    if (f.payment.kind === 'failed_only') segment = 'failed_payment';
  }

  const step = record.stepsDone + 1;
  if (record.stepsDone >= Math.min(MAX_REMINDERS, settings.steps.length) || record.remindersSent >= MAX_REMINDERS) return { action: 'idle', why: 'All reminders are done.' };

  const manual = Boolean(record.manualRequestedAt);
  if (f.mode === 'off') return { action: 'idle', why: 'Reminders are switched off on the server (RECOVERY_MODE).' };
  if (!manual && !settings.automationEnabled) return { action: 'idle', why: 'Automatic reminders are off in Admin.' };

  if (f.consent !== 'opted_in') {
    const why = { not_opted_in: 'Customer has not allowed WhatsApp messages.', opted_out: 'Customer replied STOP.', suppressed: 'Number is on the do-not-message list.', invalid_phone: 'No valid WhatsApp number.' }[f.consent];
    return { action: 'skip_step', reason: why, segment };
  }
  // A reminder whose moment has passed (automation was off, or the server was down) is not sent late: once the next
  // reminder's time has come, this one is skipped, so a customer never gets two at once or a "45 minutes" note days later.
  const nextDue = stepDueAt(record.lastActivityAt, step, settings);
  if (!manual && nextDue && Date.parse(nextDue) <= now.getTime()) return { action: 'skip_step', reason: 'The time for this reminder passed.', segment };
  if (!manual && record.value < settings.minValue) return { action: 'skip_step', reason: 'Cart value is below the minimum for reminders.', segment };
  if (f.mode === 'live' && f.allowedPhones.length) {
    const allowed = new Set(f.allowedPhones.map((p) => p.replace(/\D/g, '').slice(-10)));
    if (!allowed.has(String(record.phone ?? '').replace(/\D/g, '').slice(-10))) return { action: 'skip_step', reason: 'Not on the test number list (RECOVERY_TEST_RECIPIENTS).', segment };
  }
  if (inQuietHours(now, settings)) return { action: 'wait', until: nextSendableTime(now, settings).toISOString(), segment, why: 'Quiet hours.' };
  return { action: 'send', step, segment };
}

// ---------------------------------------------------------------------------
// Templates (Phase 7). Wording is a suggestion to submit; Meta approves what is actually submitted.

export type RecoveryTemplateKey = 'cart_reminder' | 'checkout_reminder' | 'payment_retry' | 'last_reminder';

export interface RecoveryTemplateSpec {
  key: RecoveryTemplateKey;
  defaultName: string;
  envVar: string;
  category: 'MARKETING' | 'UTILITY';
  /** Body variables in order. */
  variables: string[];
  body: string;
  /** URL button: https://karthysgallery.in/continue/{{1}} where {{1}} is the one-time token. */
  button: string;
  footer: string;
}

export const RECOVERY_TEMPLATES: readonly RecoveryTemplateSpec[] = [
  {
    key: 'cart_reminder',
    defaultName: 'karthys_cart_reminder',
    envVar: 'RECOVERY_TEMPLATE_CART',
    category: 'MARKETING',
    variables: ['first name', 'item summary'],
    body: 'Hi {{1}}, your {{2}} is still waiting in your KarthysGallery cart. Your photos and design are saved. Tap below to continue your order.',
    button: 'Continue your order',
    footer: 'Reply STOP to stop these messages',
  },
  {
    key: 'checkout_reminder',
    defaultName: 'karthys_checkout_reminder',
    envVar: 'RECOVERY_TEMPLATE_CHECKOUT',
    category: 'MARKETING',
    variables: ['first name', 'item summary', 'amount'],
    body: 'Hi {{1}}, you were one step away from ordering {{2}} (₹{{3}}). Your design is saved. Tap below to finish your order whenever you are ready.',
    button: 'Continue your order',
    footer: 'Reply STOP to stop these messages',
  },
  {
    key: 'payment_retry',
    defaultName: 'karthys_payment_retry',
    envVar: 'RECOVERY_TEMPLATE_PAYMENT',
    category: 'MARKETING',
    variables: ['first name', 'item summary', 'amount'],
    body: 'Hi {{1}}, your payment of ₹{{3}} for {{2}} did not go through, and no money was taken for this order. Your design is saved. Tap below to try again.',
    button: 'Try payment again',
    footer: 'Reply STOP to stop these messages',
  },
  {
    key: 'last_reminder',
    defaultName: 'karthys_cart_last_reminder',
    envVar: 'RECOVERY_TEMPLATE_LAST',
    category: 'MARKETING',
    variables: ['first name', 'item summary'],
    body: 'Hi {{1}}, a last reminder: your {{2}} is saved for a few more days. Need help with photos or sizes? Just reply to this message.',
    button: 'Continue your order',
    footer: 'Reply STOP to stop these messages',
  },
];

export function recoveryTemplate(key: RecoveryTemplateKey): RecoveryTemplateSpec {
  return RECOVERY_TEMPLATES.find((t) => t.key === key)!;
}

export function recoveryTemplateName(key: RecoveryTemplateKey, env: Record<string, string | undefined> = {}): string {
  const spec = recoveryTemplate(key);
  const fromEnv = (env[spec.envVar] ?? '').trim();
  return /^[a-z0-9_]{1,512}$/.test(fromEnv) ? fromEnv : spec.defaultName;
}

/** Which template a step uses. The last allowed step is the gentle "last reminder" (unless the payment failed). */
export function templateForStep(step: number, segment: RecoverySegment, totalSteps: number): RecoveryTemplateKey {
  if (segment === 'failed_payment') return 'payment_retry';
  if (step >= Math.min(MAX_REMINDERS, totalSteps) && step > 1) return 'last_reminder';
  return segment === 'abandoned_checkout' || segment === 'pending_payment' ? 'checkout_reminder' : 'cart_reminder';
}

export function templateVariables(key: RecoveryTemplateKey, r: Pick<CartRecovery, 'customerName' | 'items' | 'value'>): string[] {
  const amount = (r.value / 100).toLocaleString('en-IN', { maximumFractionDigits: 0 });
  const base = [firstName(r.customerName), itemSummary(r.items)];
  return recoveryTemplate(key).variables.length === 3 ? [...base, amount] : base;
}

export const recoveryMessageId = (recoveryId: string, step: number) => `rec_${recoveryId}_${step}`;

/** "+91 98••••43 21" style: enough for staff to recognise, used wherever the full number is not needed. */
export function maskPhone(phone: string | null): string {
  const d = String(phone ?? '').replace(/\D/g, '');
  if (d.length < 6) return '—';
  return `+${d.slice(0, d.length - 10) || '91'} ${d.slice(-10, -8)}••••${d.slice(-4)}`;
}
