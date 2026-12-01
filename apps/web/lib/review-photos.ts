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

/** Review videos: the same customer folder, a sub-folder of its own. */
export const REVIEW_VIDEO_MAX_BYTES = 25 * 1024 * 1024;
export const REVIEW_VIDEO_MAX_COUNT = 2;

export function reviewVideoPrefix(userId: string): string {
  return `${reviewPhotoPrefix(userId)}videos/`;
}

/**
 * What a file really is, from its first bytes (never from its name or the type the browser claims):
 * MP4/MOV have an "ftyp" box at byte 4; WebM starts with the EBML signature. Anything else is refused.
 */
export function sniffVideo(head: Uint8Array): { contentType: 'video/mp4' | 'video/quicktime' | 'video/webm'; ext: 'mp4' | 'mov' | 'webm' } | null {
  if (head.length >= 12 && head[4] === 0x66 && head[5] === 0x74 && head[6] === 0x79 && head[7] === 0x70) {
    const brand = String.fromCharCode(head[8], head[9], head[10], head[11]);
    return brand === 'qt  ' ? { contentType: 'video/quicktime', ext: 'mov' } : { contentType: 'video/mp4', ext: 'mp4' };
  }
  if (head.length >= 4 && head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return { contentType: 'video/webm', ext: 'webm' };
  return null;
}

/** The videos a review may carry: in the customer's own video folder, unique, at most REVIEW_VIDEO_MAX_COUNT. Null when invalid. */
export function validReviewVideos(videos: unknown, userId: string): string[] | null {
  if (videos === undefined || videos === null) return [];
  if (!Array.isArray(videos) || videos.length > REVIEW_VIDEO_MAX_COUNT) return null;
  const prefix = reviewVideoPrefix(userId);
  const out: string[] = [];
  for (const p of videos) {
    if (typeof p !== 'string' || !p.startsWith(prefix) || !/^[A-Za-z0-9/_.-]+\.(mp4|mov|webm)$/.test(p) || p.includes('..')) return null;
    if (!out.includes(p)) out.push(p);
  }
  return out;
}
