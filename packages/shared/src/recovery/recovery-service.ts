import { createHash, randomBytes } from 'node:crypto';
import type { DocumentReference, Firestore, Transaction } from 'firebase-admin/firestore';
import { FieldValue } from 'firebase-admin/firestore';
import { customerIdForPhone, normalizeIndianMobile } from '../billing/invoice-engine';
import { retryDelaySeconds } from '../whatsapp/order-notifications';

/**
 * Retry ONLY when WhatsApp clearly refused the message (rate limit / throttling). A timeout, network drop or 5xx is
 * left alone: the message may already have reached the customer, and a retry could send it twice.
 */
export function isDefiniteRejection(message: string): boolean {
  if (/HTTP 429\b/.test(message)) return true;
  const code = /\(code (\d+)\)/.exec(message)?.[1];
  return code !== undefined && ['4', '17', '32', '613', '80007', '130429', '131056'].includes(code);
}
import type { Customer } from '../schemas/billing';
import type { CartLine } from '../cart/merge-cart-items';
import { mergeCartItems } from '../cart/merge-cart-items';
import type { WhatsAppTransport } from '../whatsapp/service';
import { SUPPRESSIONS } from '../whatsapp/consent';
import {
  RECOVERIES,
  RECOVERY_SETTINGS_DOC,
  RECOVERY_TOKENS,
  cartValue,
  decidePreSend,
  isAbandoned,
  MAX_REMINDERS,
  expiresAtFor,
  itemCount,
  orderIsPaid,
  readRecoverySettings,
  recoveryMessageId,
  recoveryTemplateName,
  segmentForUnpaidOrder,
  stepDueAt,
  templateForStep,
  templateVariables,
  type CartRecovery,
  type OrderView,
  type PaymentProbe,
  type PreSendFacts,
  type RecoverySettings,
} from './recovery';

/**
 * Abandoned cart & payment recovery: Firestore side (server only, firebase-admin). Import by path.
 *
 * Writers: the cart trigger, the order trigger, the reminder sweep, Admin actions and the restore link. Every change to
 * a record happens in a transaction that re-reads it, so two triggers or two sweeps cannot double-schedule or double-send.
 */

const MAX_ITEMS = 50;

export async function loadRecoverySettings(db: Firestore): Promise<RecoverySettings> {
  const snap = await db.collection(RECOVERY_SETTINGS_DOC.collection).doc(RECOVERY_SETTINGS_DOC.id).get();
  return readRecoverySettings(snap.exists ? snap.data() : {});
}

function cleanLines(raw: unknown): CartLine[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((l): l is CartLine => !!l && typeof l === 'object' && typeof (l as CartLine).variantId === 'string' && typeof (l as CartLine).personalizationId === 'string')
    .slice(0, MAX_ITEMS);
}

async function activeRecordRef(tx: Transaction, db: Firestore, userId: string): Promise<{ ref: DocumentReference; data: CartRecovery } | null> {
  const q = db.collection(RECOVERIES).where('userId', '==', userId).where('active', '==', true).limit(1);
  const snap = await tx.get(q);
  const doc = snap.docs[0];
  return doc ? { ref: doc.ref, data: doc.data() as CartRecovery } : null;
}

const COOLDOWN_MS = 7 * 24 * 60 * 60_000;

/**
 * Reminders already used on this customer's recent records (last 7 days). A new record starts after them, so emptying
 * and refilling a cart never restarts the sequence; after "Stop reminders" or a STOP reply nothing more is sent.
 */
async function recentlyUsedSteps(tx: Transaction, db: Firestore, userId: string, now: Date): Promise<number> {
  // Scoped to the cooldown window and newest first, so older records can never crowd out a recent stop.
  const cutoff = new Date(now.getTime() - COOLDOWN_MS).toISOString();
  const snap = await tx.get(db.collection(RECOVERIES).where('userId', '==', userId).where('updatedAt', '>=', cutoff).orderBy('updatedAt', 'desc').limit(50));
  let used = 0;
  for (const d of snap.docs) {
    const r = d.data() as CartRecovery;
    if (r.active) continue;
    if (r.closedReason !== 'cart_emptied' && r.closedReason !== 'stopped_by_staff' && r.closedReason !== 'opted_out') continue;
    if (now.getTime() - Date.parse(r.updatedAt) > COOLDOWN_MS) continue;
    used = Math.max(used, r.closedReason === 'cart_emptied' ? r.remindersSent : MAX_REMINDERS);
  }
  return Math.min(used, MAX_REMINDERS);
}

function withCarriedSteps(record: CartRecovery, used: number, settings: RecoverySettings): CartRecovery {
  if (!used) return record;
  return { ...record, stepsDone: used, remindersSent: used, nextReminderAt: stepDueAt(record.lastActivityAt, used, settings) };
}

async function customerProfile(db: Firestore, userId: string): Promise<{ name: string | null; phone: string | null }> {
  const snap = await db.collection('users').doc(userId).get();
  const u = (snap.data() ?? {}) as { phone?: string; displayName?: string | null; firstName?: string; lastName?: string };
  let name = [u.firstName, u.lastName].filter(Boolean).join(' ').trim() || (u.displayName ?? '').trim() || null;
  // Most shoppers sign in with only their WhatsApp number: use the name they typed on an earlier order, if any.
  if (!name) name = await nameFromOrders(db, userId);
  let phone: string | null = null;
  try {
    phone = typeof u.phone === 'string' ? normalizeIndianMobile(u.phone) : null; // same +91XXXXXXXXXX as the opt-in uses
  } catch {
    phone = null;
  }
  return { name, phone };
}

/** The customer name typed on one of this account's orders (newest first), or null. */
async function nameFromOrders(db: Firestore, userId: string): Promise<string | null> {
  try {
    const snap = await db.collection('orders').where('userId', '==', userId).limit(10).get();
    const named = snap.docs
      .map((d) => d.data() as { customerName?: unknown; addressJson?: { recipientName?: unknown }; createdAt?: { toMillis?: () => number } | string })
      .map((o) => ({ name: [o.customerName, o.addressJson?.recipientName].find((n): n is string => typeof n === 'string' && n.trim() !== ''), at: millis(o.createdAt) }))
      .filter((o) => o.name)
      .sort((a, b) => b.at - a.at);
    return named.length ? named[0]!.name!.trim().slice(0, 80) : null;
  } catch {
    return null;
  }
}

function millis(v: { toMillis?: () => number } | string | undefined): number {
  if (!v) return 0;
  if (typeof v === 'string') return Date.parse(v) || 0;
  return typeof v.toMillis === 'function' ? v.toMillis() : 0;
}

function newRecord(id: string, userId: string, profile: { name: string | null; phone: string | null }, nowIso: string, settings: RecoverySettings): CartRecovery {
  return {
    id,
    userId,
    active: true,
    segment: 'abandoned_cart',
    customerName: profile.name,
    phone: profile.phone,
    items: [],
    itemCount: 0,
    value: 0,
    orderId: null,
    orderNo: null,
    razorpayOrderId: null,
    lastActivityAt: nowIso,
    createdAt: nowIso,
    updatedAt: nowIso,
    expiresAt: expiresAtFor(nowIso, settings),
    nextReminderAt: stepDueAt(nowIso, 0, settings),
    remindersSent: 0,
    stepsDone: 0,
    reminders: [],
    manualRequestedAt: null,
    recoveredAt: null,
    recoveredOrderId: null,
    recoveredValue: null,
    recoveredAfterReminder: false,
    closedReason: null,
    contacted: null,
    linkOpenedAt: null,
    restoredAt: null,
  };
}

/** While no reminder has gone out, new activity pushes the first reminder back; after that the sequence keeps its pace. */
function rescheduled(r: CartRecovery, lastActivityAt: string, settings: RecoverySettings): Pick<CartRecovery, 'lastActivityAt' | 'expiresAt' | 'nextReminderAt'> {
  const nextReminderAt = r.stepsDone === 0 ? stepDueAt(lastActivityAt, 0, settings) : r.nextReminderAt;
  return { lastActivityAt, expiresAt: expiresAtFor(lastActivityAt, settings), nextReminderAt };
}

/**
 * The customer's cart changed (carts/{uid}). Items present: start or refresh their active record. Cart emptied with no
 * order in progress: close it. A cart emptied by a successful payment is handled by the order change instead.
 */
export async function syncFromCart(db: Firestore, userId: string, rawItems: unknown, opts: { now?: Date; settings?: RecoverySettings } = {}): Promise<'created' | 'updated' | 'closed' | 'none'> {
  const now = opts.now ?? new Date();
  const nowIso = now.toISOString();
  const settings = opts.settings ?? (await loadRecoverySettings(db));
  const items = cleanLines(rawItems);
  const profile = items.length ? await customerProfile(db, userId) : { name: null, phone: null };
  return db.runTransaction(async (tx) => {
    const current = await activeRecordRef(tx, db, userId);
    if (!items.length) {
      if (!current || current.data.orderId) return 'none';
      tx.update(current.ref, { active: false, closedReason: 'cart_emptied', nextReminderAt: null, updatedAt: nowIso });
      return 'closed';
    }
    const fields = { items, itemCount: itemCount(items), updatedAt: nowIso };
    if (!current) {
      const used = await recentlyUsedSteps(tx, db, userId, now);
      const ref = db.collection(RECOVERIES).doc();
      const record = { ...withCarriedSteps(newRecord(ref.id, userId, profile, nowIso, settings), used, settings), ...fields, value: cartValue(items) };
      tx.create(ref, record);
      return 'created';
    }
    const r = current.data;
    tx.update(current.ref, {
      ...fields,
      // Once an order exists its total is the truth; until then the cart's own prices.
      ...(r.orderId ? {} : { value: cartValue(items) }),
      ...(profile.phone ? { phone: profile.phone } : {}),
      ...(profile.name ? { customerName: profile.name } : {}),
      ...rescheduled(r, nowIso, settings),
    });
    return 'updated';
  });
}

type OrderDoc = Partial<{ orderNo: string; userId: string; status: string; paymentStatus: string; total: number; razorpayOrderId: string; customerName: string; addressJson: Record<string, unknown> }>;

export function orderView(id: string, o: OrderDoc): OrderView {
  return {
    id,
    orderNo: String(o.orderNo ?? ''),
    userId: String(o.userId ?? ''),
    status: String(o.status ?? ''),
    paymentStatus: String(o.paymentStatus ?? ''),
    total: Number(o.total ?? 0),
    razorpayOrderId: typeof o.razorpayOrderId === 'string' ? o.razorpayOrderId : null,
  };
}

/**
 * An order changed. Paid → the customer's active record is recovered and every reminder stops. A new unpaid order →
 * abandoned checkout. The webhook marking it failed → failed payment. Only server-written order fields are read.
 */
export async function syncFromOrder(db: Firestore, orderId: string, before: OrderDoc | undefined, after: OrderDoc | undefined, opts: { now?: Date; settings?: RecoverySettings } = {}): Promise<string> {
  if (!after?.userId) return 'none';
  const now = opts.now ?? new Date();
  const nowIso = now.toISOString();
  const o = orderView(orderId, after);
  const wasPaid = before ? orderIsPaid(orderView(orderId, before)) : false;
  const paid = orderIsPaid(o);
  if (wasPaid) return 'none';
  const settings = opts.settings ?? (await loadRecoverySettings(db));
  const profile = await customerProfile(db, o.userId);

  return db.runTransaction(async (tx) => {
    const current = await activeRecordRef(tx, db, o.userId);
    if (paid) {
      if (!current) return 'none';
      if (!isAbandoned(current.data, settings, now)) {
        // Paid while still in the normal flow: an ordinary purchase, not a recovery.
        tx.update(current.ref, { active: false, closedReason: 'purchased', orderId: o.id, orderNo: o.orderNo, nextReminderAt: null, manualRequestedAt: null, updatedAt: nowIso });
        return 'purchased';
      }
      tx.update(current.ref, {
        active: false,
        segment: 'recovered',
        recoveredAt: nowIso,
        recoveredOrderId: o.id,
        recoveredValue: o.total,
        recoveredAfterReminder: current.data.remindersSent > 0,
        orderId: o.id,
        orderNo: o.orderNo,
        nextReminderAt: null,
        manualRequestedAt: null,
        updatedAt: nowIso,
      });
      return 'recovered';
    }
    const segment = segmentForUnpaidOrder(o);
    if (!segment) {
      // Cancelled (e.g. replaced by a newer attempt): the cart is what remains.
      if (current && current.data.orderId === o.id) tx.update(current.ref, { segment: 'abandoned_cart', orderId: null, orderNo: null, razorpayOrderId: null, updatedAt: nowIso });
      return current ? 'order_closed' : 'none';
    }
    const orderFields = { segment, orderId: o.id, orderNo: o.orderNo, razorpayOrderId: o.razorpayOrderId, value: o.total, updatedAt: nowIso };
    if (!current) {
      const used = await recentlyUsedSteps(tx, db, o.userId, now);
      const ref = db.collection(RECOVERIES).doc();
      tx.create(ref, { ...withCarriedSteps(newRecord(ref.id, o.userId, { name: after.customerName ?? profile.name, phone: profile.phone }, nowIso, settings), used, settings), ...orderFields });
      return 'created';
    }
    const isNewAttempt = current.data.orderId !== o.id || !before;
    tx.update(current.ref, { ...orderFields, ...(isNewAttempt ? rescheduled(current.data, nowIso, settings) : {}) });
    return 'updated';
  });
}

// ---------------------------------------------------------------------------
// Tokens: the link carries only a random token; Firestore keeps only its SHA-256.

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{40,64}$/;

export async function issueRecoveryToken(db: Firestore, record: Pick<CartRecovery, 'id' | 'userId' | 'expiresAt'>, nowIso: string): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await db.collection(RECOVERY_TOKENS).doc(hashToken(token)).create({ recoveryId: record.id, userId: record.userId, expiresAt: record.expiresAt, createdAt: nowIso, openedAt: null, restoredAt: null });
  return token;
}

export interface TokenLookup {
  recoveryId: string;
  userId: string;
  record: CartRecovery;
}

/** The record behind a token, or why it cannot be used. Never says whose it is. */
export async function lookupRecoveryToken(db: Firestore, token: string, now: Date = new Date()): Promise<{ ok: true; value: TokenLookup } | { ok: false; reason: 'invalid' | 'expired' | 'completed' }> {
  if (!TOKEN_SHAPE.test(token)) return { ok: false, reason: 'invalid' };
  const snap = await db.collection(RECOVERY_TOKENS).doc(hashToken(token)).get();
  if (!snap.exists) return { ok: false, reason: 'invalid' };
  const t = snap.data() as { recoveryId: string; userId: string; expiresAt: string };
  if (Date.parse(t.expiresAt) <= now.getTime()) return { ok: false, reason: 'expired' };
  const rec = await db.collection(RECOVERIES).doc(t.recoveryId).get();
  if (!rec.exists) return { ok: false, reason: 'invalid' };
  const record = rec.data() as CartRecovery;
  if (record.segment === 'recovered') return { ok: false, reason: 'completed' };
  if (!record.active || Date.parse(record.expiresAt) <= now.getTime()) return { ok: false, reason: 'expired' };
  return { ok: true, value: { recoveryId: t.recoveryId, userId: t.userId, record } };
}

export async function markTokenOpened(db: Firestore, token: string, nowIso: string): Promise<void> {
  const ref = db.collection(RECOVERY_TOKENS).doc(hashToken(token));
  const snap = await ref.get();
  if (!snap.exists) return;
  const { recoveryId, openedAt } = snap.data() as { recoveryId: string; openedAt: string | null };
  if (!openedAt) await ref.update({ openedAt: nowIso });
  await db.collection(RECOVERIES).doc(recoveryId).update({ linkOpenedAt: nowIso }).catch(() => undefined);
}

/**
 * Puts the saved items back into the signed-in customer's own cart (merged, never replacing what is there). Only the
 * account the record belongs to can restore it. Prices are not carried: checkout recalculates everything.
 */
export async function restoreFromToken(db: Firestore, token: string, signedInUid: string, now: Date = new Date()): Promise<{ ok: true; goTo: 'checkout' | 'cart'; added: number } | { ok: false; reason: 'invalid' | 'expired' | 'completed' | 'wrong_account' }> {
  const found = await lookupRecoveryToken(db, token, now);
  if (!found.ok) return found;
  if (found.value.userId !== signedInUid) return { ok: false, reason: 'wrong_account' };
  const nowIso = now.toISOString();
  const cartRef = db.collection('carts').doc(signedInUid);
  const recRef = db.collection(RECOVERIES).doc(found.value.recoveryId);
  const added = await db.runTransaction(async (tx) => {
    const [cartSnap, recSnap] = await Promise.all([tx.get(cartRef), tx.get(recRef)]);
    const record = recSnap.data() as CartRecovery;
    const existing = cleanLines(cartSnap.exists ? (cartSnap.data() as { items?: unknown }).items : []);
    const merged = mergeCartItems(existing, cleanLines(record.items)).slice(0, MAX_ITEMS);
    if (merged.length !== existing.length || !cartSnap.exists) tx.set(cartRef, { items: merged }, { merge: true });
    tx.update(recRef, { restoredAt: nowIso, linkOpenedAt: record.linkOpenedAt ?? nowIso });
    tx.update(db.collection(RECOVERY_TOKENS).doc(hashToken(token)), { restoredAt: nowIso });
    return merged.length - existing.length;
  });
  const goTo = found.value.record.orderId && found.value.record.segment !== 'abandoned_cart' ? 'checkout' : 'cart';
  return { ok: true, goTo, added };
}

// ---------------------------------------------------------------------------
// The reminder sweep

export interface SweepDeps {
  db: Firestore;
  transport: WhatsAppTransport;
  mode: 'off' | 'mock' | 'live';
  allowedPhones: string[];
  /** Asks Razorpay (server, read-only) about the payment attempts of an order. */
  probePayment: (razorpayOrderId: string) => Promise<PaymentProbe>;
  linkBase: string;
  language?: string;
  env?: Record<string, string | undefined>;
  now?: () => Date;
}

async function consentFor(db: Firestore, phone: string | null): Promise<PreSendFacts['consent']> {
  if (!phone || !/^\+\d{8,15}$/.test(phone)) return 'invalid_phone';
  const id = customerIdForPhone(phone);
  const [cust, sup] = await Promise.all([db.collection('customers').doc(id).get(), db.collection(SUPPRESSIONS).doc(id).get()]);
  const c = cust.data() as Customer | undefined;
  if (c?.consent?.marketing?.status === 'opted_out') return 'opted_out';
  // The customer switched cart reminders off in their account (other promotions may still be on).
  if (c?.consent?.topics?.cart_recovery?.status === 'opted_out') return 'opted_out';
  if (sup.exists) return 'suppressed';
  return c?.consent?.marketing?.status === 'opted_in' ? 'opted_in' : 'not_opted_in';
}

async function paidOrderSince(db: Firestore, userId: string, sinceIso: string): Promise<OrderView | null> {
  const snap = await db.collection('orders').where('userId', '==', userId).where('paymentStatus', '==', 'paid').limit(20).get();
  const since = Date.parse(sinceIso);
  for (const d of snap.docs) {
    const data = d.data() as OrderDoc & { placedAt?: { toDate?: () => Date } | string; paidAt?: unknown };
    const placed = typeof data.placedAt === 'string' ? Date.parse(data.placedAt) : data.placedAt?.toDate?.().getTime() ?? 0;
    if (placed >= since - 60_000) return orderView(d.id, data);
  }
  return null;
}

/** Gathers fresh facts for one record and returns the decision (exported for the Admin "why not sent" view and tests). */
export async function factsFor(deps: SweepDeps, record: CartRecovery, settings: RecoverySettings): Promise<PreSendFacts> {
  const { db } = deps;
  const now = (deps.now ?? (() => new Date()))();
  const [paidOrder, orderSnap, cartSnap, consent] = await Promise.all([
    paidOrderSince(db, record.userId, record.createdAt),
    record.orderId ? db.collection('orders').doc(record.orderId).get() : Promise.resolve(null),
    db.collection('carts').doc(record.userId).get(),
    consentFor(db, record.phone),
  ]);
  const order = orderSnap && orderSnap.exists ? orderView(orderSnap.id, orderSnap.data() as OrderDoc) : null;
  let payment: PaymentProbe = { kind: 'none' };
  if (order && order.status === 'pending_payment' && order.razorpayOrderId) {
    try {
      payment = await deps.probePayment(order.razorpayOrderId);
    } catch {
      payment = { kind: 'unknown' };
    }
  }
  const cartItems = cleanLines(cartSnap.exists ? (cartSnap.data() as { items?: unknown }).items : []);
  return { now, record, settings, paidOrder, order, cartItemCount: cartItems.length, payment, consent, mode: deps.mode, allowedPhones: deps.allowedPhones };
}

export interface SweepResult {
  checked: number;
  sent: number;
  skipped: number;
  failed: number;
  recovered: number;
  closed: number;
  waiting: number;
  expired: number;
}

/** One sweep: expire old records, then handle every record whose reminder time has come. Safe to run concurrently. */
export async function runRecoverySweep(deps: SweepDeps, limit = 100): Promise<SweepResult> {
  const { db } = deps;
  const now = (deps.now ?? (() => new Date()))();
  const nowIso = now.toISOString();
  const settings = await loadRecoverySettings(db);
  const result: SweepResult = { checked: 0, sent: 0, skipped: 0, failed: 0, recovered: 0, closed: 0, waiting: 0, expired: 0 };

  const expiring = await db.collection(RECOVERIES).where('active', '==', true).where('expiresAt', '<=', nowIso).limit(200).get();
  for (const d of expiring.docs) {
    const done = await db.runTransaction(async (tx) => {
      const s = await tx.get(d.ref);
      const r = s.data() as CartRecovery | undefined;
      if (!r?.active || r.expiresAt > nowIso) return false;
      tx.update(d.ref, { active: false, segment: 'expired', closedReason: 'expired', nextReminderAt: null, manualRequestedAt: null, updatedAt: nowIso });
      return true;
    });
    if (done) result.expired++;
  }

  const due = await db.collection(RECOVERIES).where('active', '==', true).where('nextReminderAt', '<=', nowIso).orderBy('nextReminderAt').limit(limit).get();
  for (const d of due.docs) {
    result.checked++;
    const outcome = await processRecord(deps, d.id, settings);
    if (outcome in result) result[outcome as keyof SweepResult]++;
  }

  await db
    .collection(RECOVERY_SETTINGS_DOC.collection)
    .doc(RECOVERY_SETTINGS_DOC.id)
    .set({ serverStatus: { mode: deps.mode, testNumbers: deps.allowedPhones.length, lastRunAt: nowIso, lastResult: result } }, { merge: true });
  return result;
}

type ProcessOutcome = 'sent' | 'skipped' | 'failed' | 'recovered' | 'closed' | 'waiting' | 'idle';

/** Handles one due record. Exported for tests and the Admin "send now" path. */
export async function processRecord(deps: SweepDeps, recoveryId: string, settings: RecoverySettings): Promise<ProcessOutcome> {
  const { db } = deps;
  const ref = db.collection(RECOVERIES).doc(recoveryId);
  const snap = await ref.get();
  const record = snap.data() as CartRecovery | undefined;
  if (!record?.active) return 'idle';
  // The due list may be stale (another sweep just sent a step and moved the time on): re-check on the fresh record.
  const nowCheck = (deps.now ?? (() => new Date()))().toISOString();
  if (!record.manualRequestedAt && (!record.nextReminderAt || record.nextReminderAt > nowCheck)) return 'idle';
  const facts = await factsFor(deps, record, settings);
  const decision = decidePreSend(facts);
  const nowIso = facts.now.toISOString();

  // Every write re-checks that nobody else moved the record meanwhile (same step, still active).
  const guarded = (apply: (tx: Transaction, r: CartRecovery) => void) =>
    db.runTransaction(async (tx) => {
      const s = await tx.get(ref);
      const r = s.data() as CartRecovery | undefined;
      if (!r?.active || r.stepsDone !== record.stepsDone) return false;
      apply(tx, r);
      return true;
    });

  switch (decision.action) {
    case 'recovered': {
      const o = decision.order;
      if (!isAbandoned(record, settings, facts.now)) {
        await guarded((tx) => tx.update(ref, { active: false, closedReason: 'purchased', orderId: o.id, orderNo: o.orderNo, nextReminderAt: null, manualRequestedAt: null, updatedAt: nowIso }));
        return 'closed';
      }
      await guarded((tx, r) =>
        tx.update(ref, { active: false, segment: 'recovered', recoveredAt: nowIso, recoveredOrderId: o.id, recoveredValue: o.total, recoveredAfterReminder: r.remindersSent > 0, orderId: o.id, orderNo: o.orderNo, nextReminderAt: null, manualRequestedAt: null, updatedAt: nowIso })
      );
      return 'recovered';
    }
    case 'close':
      await guarded((tx) => tx.update(ref, { active: false, closedReason: decision.reason, nextReminderAt: null, manualRequestedAt: null, updatedAt: nowIso }));
      return 'closed';
    case 'wait':
      await guarded((tx) => tx.update(ref, { nextReminderAt: decision.until, ...(decision.segment ? { segment: decision.segment } : {}), updatedAt: nowIso }));
      return 'waiting';
    case 'idle':
      // Nothing can be sent now (switched off / all done). Park it until the next step time so the sweep is not re-reading it every run.
      await guarded((tx, r) => {
        const next = r.stepsDone < settings.steps.length ? stepDueAt(r.lastActivityAt, r.stepsDone, settings) : null;
        const parked = next && next > nowIso ? next : r.stepsDone >= settings.steps.length ? null : new Date(facts.now.getTime() + 60 * 60_000).toISOString();
        tx.update(ref, { nextReminderAt: parked, manualRequestedAt: null, updatedAt: nowIso });
      });
      return 'idle';
    case 'skip_step': {
      const step = record.stepsDone + 1;
      await guarded((tx, r) =>
        tx.update(ref, {
          stepsDone: step,
          segment: decision.segment ?? r.segment,
          reminders: FieldValue.arrayUnion({ step, outcome: 'skipped', at: nowIso, template: null, messageId: null, reason: decision.reason, manual: Boolean(r.manualRequestedAt) }),
          nextReminderAt: stepDueAt(r.lastActivityAt, step, settings),
          manualRequestedAt: null,
          updatedAt: nowIso,
        })
      );
      return 'skipped';
    }
    case 'send':
      return sendStep(deps, record, decision.step, decision.segment, settings, nowIso);
  }
}

async function sendStep(deps: SweepDeps, record: CartRecovery, step: number, segment: CartRecovery['segment'], settings: RecoverySettings, nowIso: string): Promise<ProcessOutcome> {
  const { db, transport } = deps;
  const ref = db.collection(RECOVERIES).doc(record.id);
  const key = templateForStep(step, segment, settings.steps.length);
  const template = recoveryTemplateName(key, deps.env ?? {});
  const msgId = recoveryMessageId(record.id, step);
  const msgRef = db.collection('whatsappMessages').doc(msgId);
  const manual = Boolean(record.manualRequestedAt);

  // Claim this step once: the message doc id is unique per (record, step). A failed attempt that can succeed later
  // (network, WhatsApp throttling) may be claimed again, up to 3 attempts in all.
  const claimed = await db.runTransaction(async (tx) => {
    const [s, m] = await Promise.all([tx.get(ref), tx.get(msgRef)]);
    const r = s.data() as CartRecovery | undefined;
    if (!r?.active || r.stepsDone !== step - 1) return null;
    // Inside the transaction: still due (or asked for by staff). Stops a second sweep sending the next step at once.
    if (!r.manualRequestedAt && (!r.nextReminderAt || r.nextReminderAt > nowIso)) return null;
    if (m.exists) {
      const prev = m.data() as { status?: string; retryable?: boolean; attempts?: number };
      if (prev.status !== 'failed' || !prev.retryable || (prev.attempts ?? 1) >= 3) return null;
      tx.update(msgRef, { status: 'queued', updatedAt: nowIso, statusHistory: FieldValue.arrayUnion({ status: 'queued', at: nowIso }) });
      tx.update(ref, { stepsDone: step, segment, manualRequestedAt: null, nextReminderAt: stepDueAt(r.lastActivityAt, step, settings), updatedAt: nowIso });
      return { attempts: prev.attempts ?? 1 };
    }
    tx.create(msgRef, {
      id: msgId,
      category: 'marketing',
      template,
      to: r.phone,
      customerId: r.phone ? customerIdForPhone(r.phone) : null,
      related: { type: 'cart_recovery', id: r.id },
      status: 'queued',
      providerMessageId: null,
      error: null,
      provider: transport.mode === 'cloud' ? 'cloud' : 'mock',
      createdAt: nowIso,
      updatedAt: nowIso,
      statusHistory: [{ status: 'queued', at: nowIso }],
      attempts: 0,
      nextAttemptAt: null,
    });
    tx.update(ref, { stepsDone: step, segment, manualRequestedAt: null, nextReminderAt: stepDueAt(r.lastActivityAt, step, settings), updatedAt: nowIso });
    return { attempts: 0 };
  });
  if (!claimed) return 'idle';
  const attempts = claimed.attempts + 1;

  const log = (outcome: 'sent' | 'failed', reason: string | null) =>
    ref.update({ reminders: FieldValue.arrayUnion({ step, outcome, at: nowIso, template, messageId: msgId, reason, manual }), ...(outcome === 'sent' ? { remindersSent: FieldValue.increment(1) } : {}) });
  try {
    const token = await issueRecoveryToken(db, record, nowIso);
    const variables = templateVariables(key, record);
    const { providerMessageId } = await transport.sendTemplate({
      to: record.phone!,
      template,
      language: deps.language ?? 'en',
      components: [
        { type: 'body', parameters: variables.map((text) => ({ type: 'text', text })) },
        { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: token }] },
      ],
    });
    const at = new Date().toISOString();
    await msgRef.update({ status: 'sent', providerMessageId, error: null, retryable: false, attempts, updatedAt: at, statusHistory: FieldValue.arrayUnion({ status: 'sent', at }) });
    await log('sent', null);
    return 'sent';
  } catch (err) {
    const error = (err instanceof Error ? err.message : String(err)).replace(/Bearer\s+\S+/g, 'Bearer ***').slice(0, 300);
    const delay = attempts < 3 && isDefiniteRejection(error) ? retryDelaySeconds(attempts) : null;
    await msgRef.update({ status: 'failed', error, retryable: delay !== null, attempts, updatedAt: new Date().toISOString(), statusHistory: FieldValue.arrayUnion({ status: 'failed', at: new Date().toISOString() }) }).catch(() => undefined);
    if (delay !== null) {
      // Give the step back and try again later (the re-checks run again first: a payment or STOP meanwhile still wins).
      await db
        .runTransaction(async (tx) => {
          const s = await tx.get(ref);
          const r = s.data() as CartRecovery | undefined;
          if (!r?.active || r.stepsDone !== step) return;
          // Backoff from the sweep's own clock (the same `now` every other decision used).
          tx.update(ref, { stepsDone: step - 1, nextReminderAt: new Date(Date.parse(nowIso) + delay * 1000).toISOString(), updatedAt: nowIso });
        })
        .catch(() => undefined);
      return 'failed';
    }
    await log('failed', error);
    return 'failed';
  }
}

/** Razorpay order payments → what the sweep may assume. Pure, so the rule is tested without the network. */
export function probeFromPayments(payments: Array<{ status: string; created_at?: number }>): PaymentProbe {
  if (!payments.length) return { kind: 'none' };
  if (payments.some((p) => p.status === 'captured' || p.status === 'refunded')) return { kind: 'captured' };
  if (payments.some((p) => p.status === 'authorized' || p.status === 'created')) return { kind: 'in_progress' };
  return payments.every((p) => p.status === 'failed') ? { kind: 'failed_only' } : { kind: 'unknown' };
}

/** Read-only Razorpay lookup with key id + secret (server only). */
export function razorpayProbe(keyId: string, keySecret: string, fetchImpl: typeof fetch = fetch) {
  const auth = `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`;
  return async (razorpayOrderId: string): Promise<PaymentProbe> => {
    if (!keyId || !keySecret) return { kind: 'unknown' };
    const res = await fetchImpl(`https://api.razorpay.com/v1/orders/${encodeURIComponent(razorpayOrderId)}/payments`, { headers: { Authorization: auth } });
    if (!res.ok) return { kind: 'unknown' };
    const body = (await res.json()) as { items?: Array<{ status: string; created_at?: number }> };
    return probeFromPayments(body.items ?? []);
  };
}
