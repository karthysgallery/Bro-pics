import { z } from 'zod';

// hidden = was approved, taken off the shop by staff (kept, can be shown again); rejected = never shown.
export const ReviewStatusSchema = z.enum(['pending', 'approved', 'rejected', 'hidden']);

// [ABE-22] Only meaningful for an already-`approved` review — a featured
// review can additionally be surfaced on the homepage testimonials strip
// (`reviews_testimonials`), not just its own product page. `null`/absent
// on a featured review means "product page only" (the default anywhere a
// review already shows), same as every other CMS placement enum this
// session (banners, videos) uses null-for-default rather than a magic
// string.
export const ReviewPlacementSchema = z.enum(['product_page', 'homepage']);

export const ReviewSchema = z.object({
  id: z.string(),
  productId: z.string(),
  userId: z.string(),
  orderId: z.string().optional(),
  rating: z.number().int().min(1).max(5),
  /** Optional headline (older reviews always have one). */
  title: z.string(),
  body: z.string().min(1),
  /** The name the customer chose to show with their review (absent on older reviews). */
  authorName: z.string().max(40).optional(),
  // [ABE-22] Storage paths (e.g. `public/reviews/{id}/photo.jpg`), never
  // full URLs — same convention `MediaAssetSchema.path` and every upload-
  // url-minted path this codebase already uses, so a display consumer
  // resolves them the same way (`buildPublicMediaUrl`/signed read URL) as
  // every other stored asset reference. Unenforced by the schema itself
  // (a plain string array) since nothing writes to this field yet — no
  // review submission route wires media upload today — but the
  // convention is set here for whenever one does.
  media: z.array(z.string()),
  isVerified: z.boolean(),
  status: ReviewStatusSchema,
  createdAt: z.date(),
  // [ABE-22] All three optional, not defaulted, so every pre-existing
  // Review object literal in tests/seed data still typechecks unchanged.
  featured: z.boolean().optional(),
  placement: ReviewPlacementSchema.nullable().optional(),
  moderationNote: z.string().nullable().optional(),
  /** Customer videos (storage paths in the customer's own review folder), checked by file content on upload. */
  videos: z.array(z.string()).optional(),
  /** The shop's public reply. */
  reply: z.object({ text: z.string().max(1000), at: z.string() }).nullable().optional(),
  helpfulCount: z.number().int().nonnegative().optional(),
  /** How many customers reported the review (staff see it; never shown publicly). */
  reportCount: z.number().int().nonnegative().optional(),
  /** Set when the customer edited the review (it then waits for approval again). */
  editedAt: z.string().optional(),
});

/** What the shop shows publicly for a review: no account ids, order ids or staff notes. */
export type PublicReview = Pick<Review, 'id' | 'productId' | 'rating' | 'title' | 'body' | 'authorName' | 'media' | 'isVerified' | 'createdAt' | 'videos' | 'reply' | 'helpfulCount' | 'editedAt'>;

export function toPublicReview(review: Review): PublicReview {
  return {
    id: review.id,
    productId: review.productId,
    rating: review.rating,
    title: review.title,
    body: review.body,
    ...(review.authorName && { authorName: review.authorName }),
    media: review.media,
    isVerified: review.isVerified,
    createdAt: review.createdAt,
    ...(review.videos?.length && { videos: review.videos }),
    ...(review.reply && { reply: review.reply }),
    ...(review.helpfulCount && { helpfulCount: review.helpfulCount }),
    ...(review.editedAt && { editedAt: review.editedAt }),
  };
}

export type Review = z.infer<typeof ReviewSchema>;
export type ReviewStatus = z.infer<typeof ReviewStatusSchema>;
export type ReviewPlacement = z.infer<typeof ReviewPlacementSchema>;
