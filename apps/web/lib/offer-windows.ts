import 'server-only';
import type { Firestore } from 'firebase-admin/firestore';

const windowRef = (db: Firestore, code: string, customerKey: string) =>
  db.collection('offerWindows').doc(`${code}_${customerKey}`.replace(/[^A-Za-z0-9_-]/g, '_'));

export { OFFER_DEVICE_HEADER } from './offer-device';

/** A browser's own key: a random id the browser keeps (lib/offer-device.ts), never a customer's number. */
const deviceKey = (deviceId: string) => `d_${deviceId}`;

/** A browser id as sent by the shop: a random UUID-like string, nothing else is trusted as a key. */
export function parseOfferDeviceId(raw: unknown): string | null {
  return typeof raw === 'string' && /^[A-Za-z0-9-]{16,64}$/.test(raw) ? raw : null;
}

const startedOf = (snap: FirebaseFirestore.DocumentSnapshot): Date | null => {
  const started = snap.exists ? (snap.data() as { startedAt?: string }).startedAt : undefined;
  return started && !Number.isNaN(Date.parse(started)) ? new Date(started) : null;
};

/**
 * When this customer's personal window for a coupon started: created once, in a transaction, the first time the
 * offer is worked out or shown to them, so a refresh, a new session or another device never restarts it.
 *
 * With the browser's id, a window that browser started before signing in (the countdown a visitor already saw) counts
 * too: the customer's window is the EARLIER of the two, so signing in never hands out fresh minutes and a visitor whose
 * countdown ran out cannot use the code at checkout either.
 */
export async function startPersonalWindow(db: Firestore, code: string, customerKey: string, now: Date, deviceId?: string | null): Promise<Date> {
  const ref = windowRef(db, code, customerKey);
  const devRef = deviceId ? windowRef(db, code, deviceKey(deviceId)) : null;
  return db.runTransaction(async (tx) => {
    const [snap, devSnap] = await Promise.all([tx.get(ref), devRef ? tx.get(devRef) : Promise.resolve(null)]);
    const own = startedOf(snap);
    const dev = devSnap ? startedOf(devSnap) : null;
    const earliest = [own, dev].filter((d): d is Date => d !== null).sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
    if (earliest && own && earliest.getTime() === own.getTime()) return own;
    const startedAt = earliest ?? now;
    tx.set(ref, { code, customerKey, startedAt: startedAt.toISOString() });
    return startedAt;
  });
}

/**
 * A visitor's window (not signed in), kept for their browser: started the first time the offer card is shown to it
 * and saved on the server, so a refresh or another page never restarts it. Checkout honours it once they sign in
 * (startPersonalWindow above).
 */
export async function startDeviceWindow(db: Firestore, code: string, deviceId: string, now: Date): Promise<Date> {
  const key = deviceKey(deviceId);
  const ref = windowRef(db, code, key);
  return db.runTransaction(async (tx) => {
    const started = startedOf(await tx.get(ref));
    if (started) return started;
    tx.set(ref, { code, customerKey: key, startedAt: now.toISOString() });
    return now;
  });
}
