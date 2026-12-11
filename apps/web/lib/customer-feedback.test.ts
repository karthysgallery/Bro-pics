import { describe, it, expect } from 'vitest';
import {
  FeedbackFieldsSchema,
  approvalBlocker,
  feedbackForHome,
  feedbackForProduct,
  isLive,
  normaliseFields,
  readFeedback,
  toPublicFeedback,
  type CustomerFeedback,
} from './customer-feedback';

let n = 0;
const item = (over: Partial<CustomerFeedback> = {}): CustomerFeedback => ({
  id: `f${++n}`,
  title: 'Admin note',
  customerName: 'Priya',
  description: 'internal',
  category: 'general',
  productId: null,
  placement: 'both',
  allProducts: false,
  sortOrder: 0,
  isActive: true,
  approval: 'approved',
  consentConfirmed: true,
  privacyChecked: true,
  image: { path: 'private/customer-feedback/x-v1.webp', width: 900, height: 1600, version: 1 },
  createdAt: '2026-12-10T10:00:00.000Z',
  updatedAt: '2026-12-10T10:00:00.000Z',
  createdBy: 'staff_1',
  updatedBy: 'staff_1',
  approvedAt: '2026-12-10T10:00:00.000Z',
  approvedBy: 'staff_1',
  ...over,
});

describe('which feedback reaches the shop', () => {
  it('needs approved + active + both staff ticks', () => {
    expect(isLive(item())).toBe(true);
    expect(isLive(item({ approval: 'pending' }))).toBe(false);
    expect(isLive(item({ approval: 'rejected' }))).toBe(false);
    expect(isLive(item({ isActive: false }))).toBe(false);
    expect(isLive(item({ consentConfirmed: false }))).toBe(false);
    expect(isLive(item({ privacyChecked: false }))).toBe(false);
  });

  it('home page: home or both, in display order, nothing marked product-only', () => {
    const a = item({ sortOrder: 2 });
    const b = item({ sortOrder: 1, placement: 'home' });
    const c = item({ sortOrder: 0, placement: 'product' });
    const d = item({ sortOrder: 0, approval: 'pending' });
    expect(feedbackForHome([a, b, c, d]).map((f) => f.id)).toEqual([b.id, a.id]);
  });

  it('product page: only this product’s feedback, plus general feedback the staff put on every product page', () => {
    const mine = item({ productId: 'p1', sortOrder: 5 });
    const other = item({ productId: 'p2' });
    const generalEverywhere = item({ allProducts: true, sortOrder: 0 });
    const generalHomeOnly = item({ allProducts: false });
    const homeOnlyMine = item({ productId: 'p1', placement: 'home' });
    expect(feedbackForProduct([other, generalEverywhere, generalHomeOnly, homeOnlyMine, mine], 'p1').map((f) => f.id)).toEqual([mine.id, generalEverywhere.id]);
    expect(feedbackForProduct([mine], 'p2')).toEqual([]);
  });

  it('the public version carries no staff data, dates or storage path', () => {
    const pub = toPublicFeedback(item({ id: 'abc', customerName: ' Mani ' }));
    expect(pub).toEqual({
      id: 'abc',
      imageUrl: '/api/feedback/abc/image?v=1',
      width: 900,
      height: 1600,
      customerName: 'Mani',
      alt: 'WhatsApp message from Mani, a KarthysGallery customer',
    });
    expect(JSON.stringify(pub)).not.toMatch(/private\/|staff_1|internal|Admin note|2026/);
  });
});

describe('rules for saving', () => {
  it('cannot be approved without both ticks', () => {
    expect(approvalBlocker({ consentConfirmed: false, privacyChecked: true })).toMatch(/customer agreed/);
    expect(approvalBlocker({ consentConfirmed: true, privacyChecked: false })).toMatch(/personal details/);
    expect(approvalBlocker({ consentConfirmed: true, privacyChecked: true })).toBeNull();
  });

  it('feedback for one product is never also put on every product page', () => {
    expect(normaliseFields({ productId: 'p1', allProducts: true }).allProducts).toBe(false);
    expect(normaliseFields({ productId: null, allProducts: true }).allProducts).toBe(true);
  });

  it('rejects unknown fields and bad values', () => {
    expect(FeedbackFieldsSchema.safeParse({ approval: 'approved' }).success).toBe(false);
    expect(FeedbackFieldsSchema.safeParse({ category: 'made_up' }).success).toBe(false);
    expect(FeedbackFieldsSchema.safeParse({ placement: 'everywhere' }).success).toBe(false);
    expect(FeedbackFieldsSchema.parse({}).placement).toBe('both');
  });

  it('never reads a stored item whose picture is in the public folder, and reads Timestamp dates', () => {
    expect(readFeedback('x', { image: { path: 'public/media/a.jpg', width: 1, height: 1, version: 1 } })).toBeNull();
    const f = readFeedback('x', {
      image: { path: 'private/customer-feedback/x-v1.webp', width: 10, height: 20, version: 1 },
      approval: 'approved',
      isActive: true,
      createdAt: { toDate: () => new Date('2026-12-01T00:00:00.000Z') },
    });
    expect(f?.createdAt).toBe('2026-12-01T00:00:00.000Z');
    expect(f?.consentConfirmed).toBe(false);
    expect(f && isLive(f)).toBe(false);
  });
});
