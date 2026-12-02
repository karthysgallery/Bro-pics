import { describe, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';

vi.mock('./meta-purchase', () => ({ metaCapiToken: { value: () => '' } }));
import { processMirrorEvent } from './meta-mirror';

function fakeDb(seed: Record<string, Record<string, unknown>>) {
  const store = new Map<string, Record<string, unknown>>(Object.entries(seed));
  const ref = (path: string) => ({
    get: async () => ({ exists: store.has(path), data: () => store.get(path) }),
    update: async (v: Record<string, unknown>) => {
      const cur = { ...(store.get(path) ?? {}) } as Record<string, unknown>;
      for (const [k, val] of Object.entries(v)) {
        const parts = k.split('.');
        let obj = cur;
        for (const p of parts.slice(0, -1)) obj = (obj[p] = { ...((obj[p] as Record<string, unknown>) ?? {}) }) as Record<string, unknown>;
        const isDelete = val && typeof val === 'object' && (val as { constructor?: { name?: string } }).constructor?.name?.includes('Delete');
        if (isDelete) delete obj[parts.at(-1)!];
        else obj[parts.at(-1)!] = val;
      }
      store.set(path, cur);
    },
  });
  return { db: { collection: (c: string) => ({ doc: (id: string) => ref(`${c}/${id}`) }) } as unknown as Firestore, store };
}

const TOKEN = 'EAAG'.padEnd(40, 'x');
const ID = 'atc_123e4567-e89b-42d3-a456-426614174000';
const queued = (): Record<string, Record<string, unknown>> => ({
  'settings/marketing': { metaEnabled: true, metaPixelId: '123456789012345' },
  [`metaEvents/${ID}`]: { kind: 'mirror', eventName: 'AddToCart', status: 'queued', eventTimeS: 1_800_000_000, input: { sourceUrl: 'https://karthysgallery.in/p', contentIds: ['p1'], contents: [{ id: 'p1', quantity: 1, itemPricePaise: 59900 }], valuePaise: 59900, numItems: 1, clientIp: '203.0.113.9', userAgent: 'UA' } },
});

describe('Meta browser-event copy (Conversions API)', () => {
  it('sends with the Pixel event id, then forgets the IP and browser name', async () => {
    const { db, store } = fakeDb(queued());
    const send = vi.fn(async () => ({ events_received: 1 }));
    expect(await processMirrorEvent(db, ID, { token: TOKEN, send, nowS: 1_800_000_100 })).toBe('sent');
    const [[arg]] = send.mock.calls as unknown as [[{ events: Array<{ event_id: string; user_data: Record<string, unknown> }> }]];
    expect(arg.events[0].event_id).toBe(ID);
    expect(arg.events[0].user_data.client_ip_address).toBe('203.0.113.9');
    const doc = store.get(`metaEvents/${ID}`) as { status: string; input: Record<string, unknown> };
    expect(doc.status).toBe('sent');
    expect(doc.input.clientIp).toBeUndefined();
    expect(doc.input.userAgent).toBeUndefined();
  });

  it('Meta switched off: nothing sent, details forgotten', async () => {
    const seed = queued();
    seed['settings/marketing'] = { metaEnabled: false };
    const { db, store } = fakeDb(seed);
    const send = vi.fn();
    expect(await processMirrorEvent(db, ID, { token: TOKEN, send })).toBe('disabled');
    expect(send).not.toHaveBeenCalled();
    expect((store.get(`metaEvents/${ID}`) as { input: Record<string, unknown> }).input.clientIp).toBeUndefined();
  });

  it('a failure is recorded once, without the token', async () => {
    const { db, store } = fakeDb(queued());
    const send = vi.fn(async () => {
      throw new Error('Meta CAPI 400: bad access_token=EAAGsecret');
    });
    expect(await processMirrorEvent(db, ID, { token: TOKEN, send, nowS: 1_800_000_100 })).toBe('failed');
    const doc = store.get(`metaEvents/${ID}`) as { status: string; lastError: string };
    expect(doc.status).toBe('failed_permanent');
    expect(doc.lastError).not.toContain('EAAGsecret');
  });

  it('Purchase documents and already-handled events are left alone', async () => {
    const seed = queued();
    (seed[`metaEvents/${ID}`] as Record<string, unknown>).status = 'sent';
    const { db } = fakeDb(seed);
    const send = vi.fn();
    expect(await processMirrorEvent(db, ID, { token: TOKEN, send })).toBe('skipped');
    expect(send).not.toHaveBeenCalled();
  });
});
