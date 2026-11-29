import { describe, it, expect } from 'vitest';
import { reviewPhotoPrefix, validReviewPhotos } from './review-photos';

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
