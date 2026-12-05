import type { ProductMedia } from '@bro-pics/shared';

/**
 * Gallery fallback rule (PDP design spec §2.3): show media belonging to the
 * selected variant if any exists; otherwise show variant-agnostic media,
 * sorted by sortOrder.
 *
 * Kept in its own module (no Admin SDK / `server-only` imports) so client
 * components like ProductDetailClient can import it directly without pulling
 * `firebase-admin` into the client bundle — `server-only` throws a hard
 * webpack build error on any import chain into client code, so tree-shaking
 * alone does not save us if this lived in firestore-product-detail.ts.
 */
export function selectGalleryMedia(
  media: ProductMedia[],
  selectedVariantId: string | null,
  /** The chosen size's shape: photos made for the other shape are left out (square sizes use the portrait ones). */
  shape: 'portrait' | 'landscape' | 'square' | null = null
): ProductMedia[] {
  if (selectedVariantId !== null) {
    const variantMedia = media.filter((m) => m.variantId === selectedVariantId);
    if (variantMedia.length > 0) {
      return [...variantMedia].sort((a, b) => a.sortOrder - b.sortOrder);
    }
  }
  return mediaForShape(media.filter((m) => m.variantId === null).sort((a, b) => a.sortOrder - b.sortOrder), shape);
}

/**
 * Leaves out the automatic photos made for the other shape (portrait sizes see the portrait set, landscape sizes the
 * landscape set; square sizes use the portrait one). Untagged media always stay. Only filters when a set for the
 * chosen shape exists, so products with one set look exactly as before.
 */
export function mediaForShape<T extends { orientation?: 'portrait' | 'landscape' }>(media: T[], shape: 'portrait' | 'landscape' | 'square' | null): T[] {
  const want = shape === 'landscape' ? 'landscape' : 'portrait';
  if (!media.some((m) => m.orientation === want)) return media;
  return media.filter((m) => !m.orientation || m.orientation === want);
}
