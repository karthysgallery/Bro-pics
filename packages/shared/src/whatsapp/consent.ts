import type { Firestore, Transaction } from 'firebase-admin/firestore';
import { FieldValue } from 'firebase-admin/firestore';
import { customerIdForPhone } from '../billing/invoice-engine';
import type { Customer } from '../schemas/billing';
import { SIGN_IN_WHATSAPP_NOTICE } from './sign-in-notice';

/**
 * The ONE place that decides who may be sent what.
 *
 *  - Transactional (order and invoice messages): allowed unless the customer opted out of them.
 *  - Marketing (offers, campaigns): allowed only with a recorded opt-in, and never to an opted-out or suppressed number.
 *
 * Consent for one is never consent for the other. Server-only (firebase-admin) for the suppression helpers; the two
 * `*Eligibility` functions are pure.
 */

export type MarketingBlock = 'not_opted_in' | 'opted_out' | 'suppressed' | 'invalid_phone';

export function marketingEligibility(c: Pick<Customer, 'phone' | 'consent'>, opts: { suppressed: boolean }): { eligible: true } | { eligible: false; reason: MarketingBlock } {
  if (!/^\+\d{8,15}$/.test(c.phone)) return { eligible: false, reason: 'invalid_phone' };
  if (c.consent.marketing.status === 'opted_out') return { eligible: false, reason: 'opted_out' };
  if (opts.suppressed) return { eligible: false, reason: 'suppressed' };
  if (c.consent.marketing.status !== 'opted_in') return { eligible: false, reason: 'not_opted_in' };
  return { eligible: true };
}

/** Kinds of promotional message a customer can switch on or off separately (all need the marketing permission). */
export const MARKETING_TOPICS = ['offers', 'recommendations', 'cart_recovery'] as const;
export type MarketingTopic = (typeof MARKETING_TOPICS)[number];

export const MARKETING_TOPIC_LABELS: Record<MarketingTopic, string> = {
  offers: 'Offers and discounts',
  recommendations: 'New frames and suggestions for you',
  cart_recovery: 'Reminders about items left in your cart',
};

/** Marketing permission AND this topic not switched off by the customer. */
export function topicEligibility(
  c: Pick<Customer, 'phone' | 'consent'>,
  topic: MarketingTopic,
  opts: { suppressed: boolean }
): { eligible: true } | { eligible: false; reason: MarketingBlock } {
  const base = marketingEligibility(c, opts);
  if (!base.eligible) return base;
  if (c.consent.topics?.[topic]?.status === 'opted_out') return { eligible: false, reason: 'opted_out' };
  return { eligible: true };
}

const allTopics = (status: 'opted_in' | 'opted_out', at: string, source: string, evidence?: string) =>
  Object.fromEntries(MARKETING_TOPICS.map((t) => [t, { status, at, source, ...(evidence && { evidence }) }]));

export function transactionalEligibility(c: Pick<Customer, 'phone' | 'consent'> | null): boolean {
  if (!c) return true;
  return /^\+\d{8,15}$/.test(c.phone) && c.consent.transactional.status !== 'opted_out';
}

export const SUPPRESSIONS = 'whatsappSuppressions';

/** Every suppressed customer id (a short list: only people who opted out). */
export async function loadSuppressedIds(db: Firestore): Promise<Set<string>> {
  const snap = await db.collection(SUPPRESSIONS).select().get();
  return new Set(snap.docs.map((d) => d.id));
}

export async function isSuppressed(db: Firestore, customerId: string): Promise<boolean> {
  return (await db.collection(SUPPRESSIONS).doc(customerId).get()).exists;
}

/**
 * An opt-out, from any source (a STOP reply, staff recording a phone call, an import). Updates the customer and adds the
 * number to the suppression list in one batch, so no later import or edit can quietly bring it back.
 */
export async function recordMarketingOptOut(db: Firestore, input: { phone: string; source: string; nowIso: string; createWithName?: string }): Promise<void> {
  const id = customerIdForPhone(input.phone);
  const ref = db.collection('customers').doc(id);
  const snap = await ref.get();
  const marketing = { status: 'opted_out' as const, at: input.nowIso, source: input.source };
  const batch = db.batch();
  const topics = allTopics('opted_out', input.nowIso, input.source);
  if (snap.exists) batch.update(ref, { 'consent.marketing': marketing, 'consent.topics': topics, updatedAt: input.nowIso });
  else {
    batch.set(ref, {
      id,
      phone: input.phone,
      name: input.createWithName ?? 'WhatsApp contact',
      email: null,
      userId: null,
      source: 'admin',
      stats: { onlineOrders: 0, posPurchases: 0, totalSpent: 0, lastPurchaseAt: null },
      consent: { transactional: { status: 'unknown', at: null, source: null }, marketing, topics },
      createdAt: input.nowIso,
      updatedAt: input.nowIso,
    });
  }
  batch.set(db.collection(SUPPRESSIONS).doc(id), { customerId: id, source: input.source, at: input.nowIso, createdAt: FieldValue.serverTimestamp() }, { merge: true });
  await batch.commit();
}

/**
 * An opt-in the customer made themselves (for example replying START). The reply itself is the evidence. Lifts the
 * suppression, because the person who asked to stop is the person asking to start again.
 */
export async function recordCustomerOptIn(
  db: Firestore,
  input: { phone: string; source: string; evidence: string; nowIso: string; /** Topics this opt-in covers (default: all). */ topics?: readonly MarketingTopic[] }
): Promise<void> {
  await db.runTransaction(async (tx) => {
    await optInInTransaction(db, tx, input);
  });
}

const newCustomer = (id: string, phone: string, nowIso: string, consent: Record<string, unknown>) => ({
  id,
  phone,
  name: 'WhatsApp contact',
  email: null,
  userId: null,
  source: 'admin',
  stats: { onlineOrders: 0, posPurchases: 0, totalSpent: 0, lastPurchaseAt: null },
  consent: { transactional: { status: 'unknown', at: null, source: null }, ...consent },
  createdAt: nowIso,
  updatedAt: nowIso,
});

/**
 * The opt-in itself, read and written in ONE transaction, so a topic the customer switches off at the same moment
 * can never be overwritten by a stale read. Returns what the customer had before (for recordTopicChoice).
 */
async function optInInTransaction(
  db: Firestore,
  tx: Transaction,
  input: { phone: string; source: string; evidence: string; nowIso: string; topics?: readonly MarketingTopic[] },
  extra: (before: Pick<Customer, 'consent'> | undefined) => Record<string, unknown> = () => ({})
): Promise<void> {
  const id = customerIdForPhone(input.phone);
  const ref = db.collection('customers').doc(id);
  const snap = await tx.get(ref);
  const before = snap.data() as Pick<Customer, 'consent'> | undefined;
  const marketing = { status: 'opted_in' as const, at: input.nowIso, source: input.source, evidence: input.evidence };
  // A general yes (checkout box, START) never overrides a topic the customer switched off themselves in their account;
  // topics switched off by a full opt-out (STOP, unticking) come back on. Named topics (recordTopicChoice) are set.
  const existingTopics = before?.consent?.topics ?? {};
  const covered = input.topics ?? MARKETING_TOPICS.filter((t) => !(existingTopics[t]?.status === 'opted_out' && existingTopics[t]?.source === 'account'));
  const entry = { status: 'opted_in', at: input.nowIso, source: input.source, evidence: input.evidence };
  const more = extra(before);
  if (snap.exists) {
    tx.update(ref, { 'consent.marketing': marketing, ...Object.fromEntries(covered.map((t) => [`consent.topics.${t}`, entry])), ...more, updatedAt: input.nowIso });
  } else {
    const topics: Record<string, unknown> = Object.fromEntries(covered.map((t) => [t, entry]));
    for (const [k, v] of Object.entries(more)) if (k.startsWith('consent.topics.')) topics[k.slice('consent.topics.'.length)] = v;
    tx.set(ref, newCustomer(id, input.phone, input.nowIso, { marketing, topics }));
  }
  tx.delete(db.collection(SUPPRESSIONS).doc(id));
}

/**
 * The customer switches ONE topic off (or back on) from their account. Switching a topic off never touches the other
 * topics or order updates, and is stored even before the shop has a customer record for the number (so no later yes
 * can quietly switch it on). Switching one on records the marketing permission too (the customer's own action is the
 * evidence) and leaves every topic they did not choose off. Each runs as one transaction.
 */
export async function recordTopicChoice(
  db: Firestore,
  input: { phone: string; topic: MarketingTopic; optIn: boolean; source: string; evidence: string; nowIso: string }
): Promise<{ ok: true }> {
  const id = customerIdForPhone(input.phone);
  const ref = db.collection('customers').doc(id);
  if (!input.optIn) {
    const entry = { status: 'opted_out' as const, at: input.nowIso, source: input.source };
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (snap.exists) tx.update(ref, { [`consent.topics.${input.topic}`]: entry, updatedAt: input.nowIso });
      else tx.set(ref, newCustomer(id, input.phone, input.nowIso, { marketing: { status: 'unknown', at: null, source: null }, topics: { [input.topic]: entry } }));
    });
    return { ok: true };
  }
  // The signed-in customer's own choice (verified WhatsApp number) is as clear a request as replying START, so it
  // lifts an earlier opt-out for this one topic; topics they never chose stay off.
  await db.runTransaction(async (tx) => {
    await optInInTransaction(db, tx, { phone: input.phone, source: input.source, evidence: input.evidence, nowIso: input.nowIso, topics: [input.topic] }, (before) => {
      if (before?.consent?.marketing?.status === 'opted_in') return {};
      const others = MARKETING_TOPICS.filter((t) => t !== input.topic && !before?.consent?.topics?.[t]);
      return Object.fromEntries(others.map((t) => [`consent.topics.${t}`, { status: 'opted_out', at: input.nowIso, source: 'not_chosen' }]));
    });
  });
  return { ok: true };
}

/**
 * The customer verified their WhatsApp number on a page showing SIGN_IN_WHATSAPP_NOTICE: cart reminders ONLY (the
 * notice names nothing else). Offers and suggestions stay off unless the customer already allowed them. Never undoes
 * a STOP, an account switch-off or the do-not-message list, and never repeats an earlier choice for cart reminders.
 * Returns whether anything changed.
 */
export async function recordSignInNotice(db: Firestore, input: { phone: string; nowIso: string }): Promise<boolean> {
  const id = customerIdForPhone(input.phone);
  const ref = db.collection('customers').doc(id);
  return db.runTransaction(async (tx) => {
    const [snap, sup] = await Promise.all([tx.get(ref), tx.get(db.collection(SUPPRESSIONS).doc(id))]);
    const before = snap.data() as Pick<Customer, 'consent'> | undefined;
    if (sup.exists) return false;
    if (before?.consent?.marketing?.status === 'opted_out') return false;
    if (before?.consent?.topics?.cart_recovery) return false; // already chosen (on or off): leave it
    const evidence = `Verified WhatsApp number at sign-in with the notice: "${SIGN_IN_WHATSAPP_NOTICE}"`;
    await optInInTransaction(db, tx, { phone: input.phone, source: 'whatsapp_signin', evidence, nowIso: input.nowIso, topics: ['cart_recovery'] }, (b) => {
      if (b?.consent?.marketing?.status === 'opted_in') return {};
      const others = MARKETING_TOPICS.filter((t) => t !== 'cart_recovery' && !b?.consent?.topics?.[t]);
      return Object.fromEntries(others.map((t) => [`consent.topics.${t}`, { status: 'opted_out', at: input.nowIso, source: 'not_chosen' }]));
    });
    return true;
  });
}
