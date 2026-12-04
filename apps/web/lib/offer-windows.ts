import 'server-only';
import type { Firestore } from 'firebase-admin/firestore';

const windowRef = (db: Firestore, code: string, customerKey: string) =>
  db.collection('offerWindows').doc(`${code}_${customerKey}`.replace(/[^A-Za-z0-9_-]/g, '_'));

/**
 * When this customer's personal window for a coupon started: created once, in a transaction, the first time the
 * offer is worked out or shown to them, so a refresh, a new session or another device never restarts it.
 */
export async function startPersonalWindow(db: Firestore, code: string, customerKey: string, now: Date): Promise<Date> {
  const ref = windowRef(db, code, customerKey);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const started = snap.exists ? (snap.data() as { startedAt?: string }).startedAt : undefined;
    if (started && !Number.isNaN(Date.parse(started))) return new Date(started);
    tx.set(ref, { code, customerKey, startedAt: now.toISOString() });
    return now;
  });
}
