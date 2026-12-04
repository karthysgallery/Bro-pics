import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));
import { parseOfferDeviceId, startDeviceWindow, startPersonalWindow } from './offer-windows';

const docs = new Map<string, Record<string, unknown>>();
const db = {
  collection: () => ({ doc: (id: string) => ({ id }) }),
  runTransaction: async <T>(fn: (tx: unknown) => Promise<T>) =>
    fn({
      get: async (ref: { id: string }) => ({ exists: docs.has(ref.id), data: () => docs.get(ref.id) }),
      set: (ref: { id: string }, data: Record<string, unknown>) => docs.set(ref.id, data),
    }),
} as unknown as FirebaseFirestore.Firestore;

const DEVICE = 'a1b2c3d4-e5f6-4789-abcd-0123456789ab';
const t = (min: number) => new Date(Date.UTC(2026, 11, 5, 10, min));

describe('offer windows', () => {
  beforeEach(() => docs.clear());

  it('trusts only a plain random browser id', () => {
    expect(parseOfferDeviceId(DEVICE)).toBe(DEVICE);
    expect(parseOfferDeviceId('../../x')).toBeNull();
    expect(parseOfferDeviceId('short')).toBeNull();
    expect(parseOfferDeviceId(42)).toBeNull();
  });

  it('a visitor’s window starts once and survives a refresh', async () => {
    expect(await startDeviceWindow(db, 'JUSTFORYOU', DEVICE, t(0))).toEqual(t(0));
    expect(await startDeviceWindow(db, 'JUSTFORYOU', DEVICE, t(5))).toEqual(t(0));
  });

  it('signing in carries the visitor’s earlier start over to the number (no fresh minutes)', async () => {
    await startDeviceWindow(db, 'JUSTFORYOU', DEVICE, t(0));
    expect(await startPersonalWindow(db, 'JUSTFORYOU', 'p919000012345', t(7), DEVICE)).toEqual(t(0));
    // Later, without the browser id (another phone), the number keeps that same start.
    expect(await startPersonalWindow(db, 'JUSTFORYOU', 'p919000012345', t(9))).toEqual(t(0));
  });

  it('a number that started earlier keeps its own start, even on a new browser', async () => {
    await startPersonalWindow(db, 'JUSTFORYOU', 'p919000012345', t(0));
    await startDeviceWindow(db, 'JUSTFORYOU', DEVICE, t(4));
    expect(await startPersonalWindow(db, 'JUSTFORYOU', 'p919000012345', t(6), DEVICE)).toEqual(t(0));
  });
});
