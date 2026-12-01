import { describe, it, expect } from 'vitest';
import { reviewPhotoPrefix, validReviewPhotos, sniffVideo, validReviewVideos } from './review-photos';

describe('review photos', () => {
  const mine = reviewPhotoPrefix('user_1');
  it('accepts only the customer’s own uploaded photos, up to five, without duplicates', () => {
    expect(validReviewPhotos(undefined, 'user_1')).toEqual([]);
    expect(validReviewPhotos([`${mine}a.jpg`, `${mine}a.jpg`], 'user_1')).toEqual([`${mine}a.jpg`]);
    expect(validReviewPhotos([`${reviewPhotoPrefix('user_2')}a.jpg`], 'user_1')).toBeNull();
    expect(validReviewPhotos([`${mine}../x.jpg`], 'user_1')).toBeNull();
    expect(validReviewPhotos(Array.from({ length: 6 }, (_, i) => `${mine}${i}.jpg`), 'user_1')).toBeNull();
    expect(validReviewPhotos('nope', 'user_1')).toBeNull();
  });
});

describe('review videos', () => {
  const bytes = (...b: number[]) => new Uint8Array([...b, ...new Array(16).fill(0)]);
  const ftyp = (brand: string) => bytes(0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, ...[...brand].map((c) => c.charCodeAt(0)));
  it('reads the real type from the first bytes, never the name', () => {
    expect(sniffVideo(ftyp('isom'))).toEqual({ contentType: 'video/mp4', ext: 'mp4' });
    expect(sniffVideo(ftyp('qt  '))).toEqual({ contentType: 'video/quicktime', ext: 'mov' });
    expect(sniffVideo(bytes(0x1a, 0x45, 0xdf, 0xa3))).toEqual({ contentType: 'video/webm', ext: 'webm' });
    expect(sniffVideo(bytes(0xff, 0xd8, 0xff))).toBeNull(); // a JPEG renamed .mp4
    expect(sniffVideo(new TextEncoder().encode('<html><script>'))).toBeNull();
  });
  it('a review may only attach videos from the customer’s own folder', () => {
    expect(validReviewVideos(['public/reviews/u1/videos/a.mp4'], 'u1')).toEqual(['public/reviews/u1/videos/a.mp4']);
    expect(validReviewVideos(['public/reviews/u2/videos/a.mp4'], 'u1')).toBeNull();
    expect(validReviewVideos(['public/reviews/u1/videos/a.exe'], 'u1')).toBeNull();
    expect(validReviewVideos(['public/reviews/u1/videos/a.mp4', 'public/reviews/u1/videos/b.mp4', 'public/reviews/u1/videos/c.mp4'], 'u1')).toBeNull();
  });
});
