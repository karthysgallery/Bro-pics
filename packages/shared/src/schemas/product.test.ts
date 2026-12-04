import { describe, it, expect } from 'vitest';
import { ProductSchema, CalendarAddonSchema, calendarForSize, calendarPadBox, calendarTemplateIdFor } from './product';

const validProduct = {
  id: 'prod_1',
  title: 'Classic Wooden Frame',
  slug: 'classic-wooden-frame',
  categoryId: 'cat_frames',
  shortDesc: 'A classic wooden photo frame',
  descriptionHtml: '<p>Details</p>',
  highlights: ['Solid wood', 'Handcrafted'],
  howItWorks: ['Upload', 'Adjust', 'Order'],
  careText: 'Wipe with a dry cloth',
  basePrice: 99900,
  isActive: true,
  isFeatured: false,
  badges: ['best-seller'],
  dispatchDaysMin: 3,
  dispatchDaysMax: 5,
  photoSlots: 1,
  allowsTextPersonalization: false,
  seo: { title: 'Classic Wooden Frame', description: 'Buy now' },
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
  availableSizes: ['8x12 in', '12x18 in'],
  availableColours: ['Black', 'White'],
  availableMaterials: ['Wood'],
  minPrice: 79900,
  maxPrice: 129900,
  occasionTags: ['birthday', 'anniversary'],
  inStock: true,
  ratingAverage: 4.5,
  ratingCount: 12,
  titleLower: 'classic wooden frame',
  searchTokens: ['classic', 'wooden', 'frame'],
  faq: [{ question: 'Does this frame come pre-assembled?', answer: 'Yes, it arrives ready to hang or stand.' }],
  primaryImageUrl: '/placeholders/products/classic-wooden-frame-1.svg',
  hoverImageUrl: '/placeholders/products/classic-wooden-frame-2.svg',
};

describe('ProductSchema', () => {
  it('accepts a valid product', () => {
    expect(ProductSchema.parse(validProduct)).toEqual(validProduct);
  });

  it('rejects a non-integer basePrice', () => {
    const invalid = { ...validProduct, basePrice: 999.5 };
    expect(() => ProductSchema.parse(invalid)).toThrow();
  });

  it('rejects a negative photoSlots, and allows 0 for a ready-made frame (nothing for the customer to add)', () => {
    expect(() => ProductSchema.parse({ ...validProduct, photoSlots: -1 })).toThrow();
    expect(ProductSchema.parse({ ...validProduct, photoSlots: 0, productType: 'ready_made' }).photoSlots).toBe(0);
  });

  it('rejects a ratingAverage above 5', () => {
    const invalid = { ...validProduct, ratingAverage: 5.1 };
    expect(() => ProductSchema.parse(invalid)).toThrow();
  });

  it('rejects a non-integer minPrice', () => {
    const invalid = { ...validProduct, minPrice: 799.5 };
    expect(() => ProductSchema.parse(invalid)).toThrow();
  });

  it('defaults occasionTags to an empty array when omitted', () => {
    const { occasionTags, ...withoutOccasionTags } = validProduct;
    const parsed = ProductSchema.parse(withoutOccasionTags);
    expect(parsed.occasionTags).toEqual([]);
  });

  it('accepts a product with an empty faq array and null hoverImageUrl', () => {
    const noFaq = { ...validProduct, faq: [], hoverImageUrl: null };
    expect(ProductSchema.parse(noFaq)).toEqual(noFaq);
  });

  it('rejects a faq entry missing an answer', () => {
    const invalid = { ...validProduct, faq: [{ question: 'Only a question?' }] };
    expect(() => ProductSchema.parse(invalid)).toThrow();
  });

  it('accepts an empty primaryImageUrl (no card image yet)', () => {
    const noImage = { ...validProduct, primaryImageUrl: '' };
    expect(ProductSchema.parse(noImage)).toEqual(noImage);
  });
});

describe('daily calendar placement', () => {
  const base = CalendarAddonSchema.parse({ enabled: true, price: 0, label: '2027 Daily Calendar' });
  it('a 4 × 3.5 inch calendar keeps its size on every frame size', () => {
    const vijay = { ...base, padSizeIn: { w: 4, h: 3.5 }, padCenterX: 0.465, padCenterY: 0.889 };
    const b = calendarPadBox(vijay, { width: 12, height: 18 })!;
    expect(b.w * 12).toBeCloseTo(4);
    expect(b.h * 18).toBeCloseTo(3.5);
    expect(b.x + b.w / 2).toBeCloseTo(0.465);
    const single = { ...base, padSizeIn: { w: 4, h: 3.5 }, padBottomIn: 0.25 };
    const c = calendarPadBox(single, { width: 16, height: 24 })!;
    expect((1 - c.y - c.h) * 24).toBeCloseTo(0.25);
    expect(c.w * 16).toBeCloseTo(4);
  });
  it('offered only on the listed sizes; a design per size', () => {
    const offer = { ...base, sizes: ['12x18 in', '16x24 in'], templatesBySize: { '12x18 in': 'cal-12x18' }, templateId: 'cal-default' };
    expect(calendarForSize({ calendarAddon: offer }, '8x12 in')).toBeNull();
    expect(calendarForSize({ calendarAddon: offer }, '12x18 in')).not.toBeNull();
    expect(calendarTemplateIdFor(offer, '12x18 in')).toBe('cal-12x18');
    expect(calendarTemplateIdFor(offer, '16x24 in')).toBe('cal-default');
  });
});
