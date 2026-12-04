/**
 * A random id this browser keeps for offer countdowns. A visitor's countdown is saved on the server against it, so a
 * refresh or another page never restarts it, and checkout honours it after they sign in. It identifies nobody: it is
 * random, never linked to an account by itself, and holds no personal data.
 */
export const OFFER_DEVICE_HEADER = 'x-kg-offer-device';
const STORAGE_KEY = 'kg_offer_device';

/** This browser's id, made on first use. Null where storage is blocked (then no visitor countdown is shown). */
export function getOfferDeviceId(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    let id = window.localStorage.getItem(STORAGE_KEY);
    if (!id || !/^[A-Za-z0-9-]{16,64}$/.test(id)) {
      id = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`;
      window.localStorage.setItem(STORAGE_KEY, id);
    }
    return id;
  } catch {
    return null;
  }
}

/** The header to send with checkout requests, when there is an id. */
export function offerDeviceHeaders(): Record<string, string> {
  const id = getOfferDeviceId();
  return id ? { [OFFER_DEVICE_HEADER]: id } : {};
}
