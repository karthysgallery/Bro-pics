/** Review photos: where a customer's review pictures live, and the limits shared by the upload and the review routes. */
export const REVIEW_PHOTO_MAX_BYTES = 10 * 1024 * 1024;
export const REVIEW_PHOTO_MAX_COUNT = 5;

/** Each customer's own folder (public read, unguessable names); a review may only attach photos from it. */
export function reviewPhotoPrefix(userId: string): string {
  return `public/reviews/${userId.replace(/[^A-Za-z0-9_-]/g, '_')}/`;
}

/** The photos a review may carry: strings in the customer's own folder, unique, at most REVIEW_PHOTO_MAX_COUNT. Null when invalid. */
export function validReviewPhotos(media: unknown, userId: string): string[] | null {
  if (media === undefined || media === null) return [];
  if (!Array.isArray(media) || media.length > REVIEW_PHOTO_MAX_COUNT) return null;
  const prefix = reviewPhotoPrefix(userId);
  const out: string[] = [];
  for (const p of media) {
    if (typeof p !== 'string' || !p.startsWith(prefix) || !/^[A-Za-z0-9/_.-]+$/.test(p) || p.includes('..')) return null;
    if (!out.includes(p)) out.push(p);
  }
  return out;
}
