import { describe, it, expect, vi } from 'vitest';
import { makeOrientedProductPhotos, photoSizeGroups, type ProductPhoto, type ProductPhotoInput } from './product-photos';
import { photoKeyOf } from './photo-key';

const input = (sizes: Array<{ widthIn: number; heightIn: number }>) => ({ title: 'YPF', pictureUrl: 'x', frames: [], sizes }) as unknown as ProductPhotoInput;
const fake = vi.fn(async (inp: ProductPhotoInput): Promise<ProductPhoto[]> => [
  { key: 'framed', label: `Framed ${inp.sizes.map((s) => `${s.widthIn}x${s.heightIn}`).join(',')}`, alt: '', dataUrl: 'd' },
  { key: 'pose-1', label: 'Table', alt: '', dataUrl: 'd', role: 'listing' },
] as ProductPhoto[]);

describe('portrait and landscape photo sets', () => {
  it('splits sizes by shape only when both shapes are sold', () => {
    expect(photoSizeGroups([{ widthIn: 8, heightIn: 12 }, { widthIn: 12, heightIn: 8 }]).map((g) => g.orientation)).toEqual(['portrait', 'landscape']);
    expect(photoSizeGroups([{ widthIn: 8, heightIn: 12 }, { widthIn: 12, heightIn: 18 }])).toHaveLength(1);
  });

  it('makes a portrait set first, then a landscape set, each tagged and keeping its roles', async () => {
    fake.mockClear();
    const out = await makeOrientedProductPhotos(input([{ widthIn: 12, heightIn: 8 }, { widthIn: 8, heightIn: 12 }]), fake);
    expect(out.map((p) => [p.label, p.orientation, p.role ?? null])).toEqual([
      ['Framed 8x12', 'portrait', null],
      ['Table', 'portrait', 'listing'],
      ['Framed 12x8', 'landscape', null],
      ['Table', 'landscape', 'listing'],
    ]);
  });

  it('one-shape products are made exactly as before (no tags)', async () => {
    const out = await makeOrientedProductPhotos(input([{ widthIn: 8, heightIn: 12 }]), fake);
    expect(out.every((p) => p.orientation === undefined)).toBe(true);
  });

  it('only mixed-shape products get a new photo key', () => {
    const base = { productType: null, title: 't', pictureSource: null, models: [], glitterExtra: 0 };
    expect(photoKeyOf({ ...base, sizes: [{ widthIn: 8, heightIn: 12 }] })).not.toContain('"o"');
    expect(photoKeyOf({ ...base, sizes: [{ widthIn: 8, heightIn: 12 }, { widthIn: 12, heightIn: 8 }] })).toContain('"o":2');
  });
});
