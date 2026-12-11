// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
vi.mock('server-only', () => ({}));

const mockRequirePermission = vi.fn();
vi.mock('../../../../lib/require-permission', () => ({ requirePermission: (...a: unknown[]) => mockRequirePermission(...a) }));
vi.mock('../../../../lib/audit-log', () => ({ writeAuditLog: vi.fn().mockResolvedValue(undefined) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

const docs = new Map<string, Record<string, unknown>>();
const saved: string[] = [];
const deleted: string[] = [];
const mockDb = {
  collection: vi.fn((name: string) => ({
    doc: vi.fn((id?: string) => {
      const key = id ?? 'new_1';
      return {
        id: key,
        get: vi.fn(async () => (name === 'products' ? { exists: key === 'p1' } : { exists: docs.has(key), data: () => docs.get(key) })),
        set: vi.fn(async (d: Record<string, unknown>) => void docs.set(key, d)),
        update: vi.fn(async (d: Record<string, unknown>) => void docs.set(key, { ...docs.get(key), ...d })),
        delete: vi.fn(async () => void docs.delete(key)),
      };
    }),
    limit: vi.fn(() => ({ get: vi.fn(async () => ({ docs: [...docs].map(([id, d]) => ({ id, data: () => d })) })) })),
  })),
};
vi.mock('firebase-admin/firestore', () => ({ getFirestore: () => mockDb }));
vi.mock('../../../../lib/firebase-admin', () => ({ getAdminApp: vi.fn(() => ({})) }));
vi.mock('firebase-admin/storage', () => ({
  getStorage: () => ({
    bucket: () => ({
      file: (path: string) => ({
        save: vi.fn(async () => void saved.push(path)),
        delete: vi.fn(async () => void deleted.push(path)),
        download: vi.fn(async () => [Buffer.alloc(0)]),
      }),
    }),
  }),
}));

import sharp from 'sharp';
import { GET, POST } from './route';
import { PATCH, DELETE } from './[id]/route';
import { GET as PUBLIC_IMAGE } from '../../feedback/[id]/image/route';
import { resetRateLimitState } from '../../../../lib/rate-limit';

const png = async () => new File([new Uint8Array(await sharp({ create: { width: 60, height: 100, channels: 3, background: '#fff' } }).png().toBuffer())], 's.png', { type: 'image/png' });
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const req = (url: string, init: RequestInit = {}, token = 'Bearer t') => new Request(`https://example.com${url}`, { ...init, headers: { Authorization: token, ...(init.headers ?? {}) } });

async function create(fields: Record<string, unknown> = {}) {
  const body = new FormData();
  body.append('file', await png());
  body.append('fields', JSON.stringify({ customerName: 'Priya', productId: 'p1', ...fields }));
  return POST(req('/api/admin/customer-feedback', { method: 'POST', body }));
}
const patch = (id: string, body: unknown) => PATCH(req(`/api/admin/customer-feedback/${id}`, { method: 'PATCH', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }), params(id));

describe('customer feedback admin API', () => {
  beforeEach(() => {
    resetRateLimitState();
    docs.clear();
    saved.length = 0;
    deleted.length = 0;
    mockRequirePermission.mockReset();
    mockRequirePermission.mockResolvedValue({ ok: true, uid: 'staff_1' });
  });

  it('refuses signed-out visitors (401) and customers without the content permission (403)', async () => {
    mockRequirePermission.mockResolvedValueOnce({ ok: false, status: 401 });
    expect((await GET(req('/api/admin/customer-feedback', {}, ''))).status).toBe(401);
    mockRequirePermission.mockResolvedValueOnce({ ok: false, status: 403 });
    expect((await create()).status).toBe(403);
    mockRequirePermission.mockResolvedValueOnce({ ok: false, status: 403 });
    expect((await DELETE(req('/api/admin/customer-feedback/x', { method: 'DELETE' }), params('x'))).status).toBe(403);
    expect(saved).toEqual([]);
  });

  it('stores a new screenshot privately, always Pending, even if the form says approved', async () => {
    const res = await create({ consentConfirmed: true, privacyChecked: true });
    expect(res.status).toBe(201);
    const stored = docs.get('new_1')!;
    expect(stored.approval).toBe('pending');
    expect(saved).toEqual(['private/customer-feedback/new_1-v1.webp']);
    expect(String((stored.image as { path: string }).path).startsWith('public/')).toBe(false);
  });

  it('rejects a non-image file and an unknown product', async () => {
    const body = new FormData();
    body.append('file', new File(['hi'], 'a.txt', { type: 'text/plain' }));
    body.append('fields', '{}');
    expect((await POST(req('/x', { method: 'POST', body }))).status).toBe(400);
    expect((await create({ productId: 'nope' })).status).toBe(400);
  });

  it('approves only with both ticks, and unticking takes it off the website', async () => {
    await create();
    expect((await patch('new_1', { approval: 'approved' })).status).toBe(400);
    expect((await patch('new_1', { approval: 'approved', consentConfirmed: true, privacyChecked: true })).status).toBe(200);
    expect(docs.get('new_1')!.approval).toBe('approved');
    expect((await patch('new_1', { privacyChecked: false })).status).toBe(200);
    expect(docs.get('new_1')!.approval).toBe('pending');
  });

  it('serves the public picture only while approved and active', async () => {
    await create();
    const image = () => PUBLIC_IMAGE(new Request('https://example.com/api/feedback/new_1/image?v=1'), params('new_1'));
    expect((await image()).status).toBe(404); // pending
    await patch('new_1', { approval: 'approved', consentConfirmed: true, privacyChecked: true, isActive: false });
    expect((await image()).status).toBe(404); // inactive
    expect((await PUBLIC_IMAGE(new Request('https://example.com/api/feedback/new_1/image?v=9'), params('new_1'))).status).toBe(404); // old/unknown version
  });

  it('delete removes the record and its picture', async () => {
    await create();
    expect((await DELETE(req('/api/admin/customer-feedback/new_1', { method: 'DELETE' }), params('new_1'))).status).toBe(200);
    expect(docs.has('new_1')).toBe(false);
    expect(deleted).toEqual(['private/customer-feedback/new_1-v1.webp']);
  });
});
