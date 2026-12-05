import { describe, it, expect } from 'vitest';
import type { ProductMedia } from '@bro-pics/shared';
import { mediaForShape, selectGalleryMedia } from './gallery-media';

const img = (id: string, sortOrder: number, extra: Partial<ProductMedia> = {}): ProductMedia =>
  ({ id, type: 'image', url: `https://x/${id}.jpg`, alt: id, variantId: null, sortOrder, ...extra }) as ProductMedia;

describe('photos by the chosen size shape', () => {
  const media = [
    img('p-framed', 0, { auto: true, orientation: 'portrait' }),
    img('p-sizes', 1, { auto: true, orientation: 'portrait' }),
    img('l-framed', 2, { auto: true, orientation: 'landscape' }),
    img('l-sizes', 3, { auto: true, orientation: 'landscape' }),
    img('owner-photo', 4),
  ];
  const ids = (m: ProductMedia[]) => m.map((x) => x.id);

  it('portrait sizes see only the portrait set plus untagged photos', () => {
    expect(ids(selectGalleryMedia(media, null, 'portrait'))).toEqual(['p-framed', 'p-sizes', 'owner-photo']);
  });
  it('landscape sizes see only the landscape set plus untagged photos', () => {
    expect(ids(selectGalleryMedia(media, null, 'landscape'))).toEqual(['l-framed', 'l-sizes', 'owner-photo']);
  });
  it('square sizes use the portrait set', () => {
    expect(ids(mediaForShape(media, 'square'))).toEqual(['p-framed', 'p-sizes', 'owner-photo']);
  });
  it('untagged products are shown exactly as before', () => {
    const old = [img('a', 0, { auto: true }), img('b', 1)];
    expect(ids(mediaForShape(old, 'landscape'))).toEqual(['a', 'b']);
    expect(ids(selectGalleryMedia(old, null, 'portrait'))).toEqual(['a', 'b']);
  });
  it('a product with only one tagged set shows it for both shapes', () => {
    const onlyLandscape = [img('l', 0, { auto: true, orientation: 'landscape' })];
    expect(ids(mediaForShape(onlyLandscape, 'portrait'))).toEqual(['l']);
  });
});
