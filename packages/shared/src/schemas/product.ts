import { z } from 'zod';

/**
 * A physical tear-off daily calendar (for example "2027") the workshop fixes to the frame. Set by the owner in the
 * product editor; the browser never decides the price.
 * - `included`: every frame of this product comes with it (no choice, no extra charge).
 * - `padImageUrl` / `padBox`: a picture of the pad, laid over the design at this place (fractions of the design) in the
 *   customer's preview, so they see the frame as it will arrive. It is never printed.
 * - `templateId`: a different design printed when the calendar is chosen (for example one with a space left for it).
 */
export const CalendarAddonSchema = z.object({
  enabled: z.boolean(),
  included: z.boolean().default(false),
  /** Paise added per frame when chosen (ignored when included). */
  price: z.number().int().nonnegative(),
  /** e.g. "2027 Daily Calendar". */
  label: z.string().trim().min(1).max(60),
  heading: z.string().trim().max(100).default(''),
  description: z.string().trim().max(300).default(''),
  padImageUrl: z.string().max(2048).default(''),
  padBox: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), w: z.number().min(0.02).max(1), h: z.number().min(0.02).max(1) }).nullable().default(null),
  templateId: z.string().max(200).nullable().default(null),
  /** The calendar's real size in inches (e.g. 4 × 3.5). When set, its place on each frame size is worked out from it. */
  padSizeIn: z.object({ w: z.number().min(0.5).max(40), h: z.number().min(0.5).max(40) }).nullable().default(null),
  /** Where its centre sits across the design (0 = left edge, 1 = right edge). */
  padCenterX: z.number().min(0).max(1).default(0.5),
  /** Where its centre sits down the design (fraction), or… */
  padCenterY: z.number().min(0).max(1).nullable().default(null),
  /** …how far its bottom edge sits above the bottom of the print, in inches. */
  padBottomIn: z.number().min(0).max(40).nullable().default(null),
  /** Frame sizes that offer the calendar (variant size labels, e.g. "12x18 in"); empty = every size. */
  sizes: z.array(z.string().min(1).max(40)).max(40).default([]),
  /** A design per frame size, printed when the calendar is chosen (falls back to `templateId`). */
  templatesBySize: z.record(z.string().min(1).max(40), z.string().min(1).max(200)).default({}),
});
export type CalendarAddon = z.infer<typeof CalendarAddonSchema>;

/** The calendar a product offers right now, or null. */
export function calendarOffer(product: { calendarAddon?: Partial<CalendarAddon> | null }): CalendarAddon | null {
  const c = CalendarAddonSchema.safeParse(product.calendarAddon ?? null);
  return c.success && c.data.enabled ? c.data : null;
}

/** The calendar this frame size offers (null when the product has none, or not for this size). */
export function calendarForSize(product: { calendarAddon?: Partial<CalendarAddon> | null }, sizeLabel: string | null | undefined): CalendarAddon | null {
  const offer = calendarOffer(product);
  if (!offer) return null;
  if (offer.sizes.length > 0 && (!sizeLabel || !offer.sizes.includes(sizeLabel))) return null;
  return offer;
}

/** The design printed with the calendar for this size, if the product sets one. */
export function calendarTemplateIdFor(offer: CalendarAddon, sizeLabel: string | null | undefined): string | null {
  return (sizeLabel && offer.templatesBySize[sizeLabel]) || offer.templateId || null;
}

/**
 * Where the calendar picture sits on the design for a print of this size (fractions of the design). With a real size
 * in inches it keeps that size on every frame size; otherwise the fixed `padBox` is used.
 */
export function calendarPadBox(offer: CalendarAddon, printIn: { width: number; height: number } | null): { x: number; y: number; w: number; h: number } | null {
  if (!offer.padSizeIn || !printIn || printIn.width <= 0 || printIn.height <= 0) return offer.padBox;
  const w = Math.min(1, offer.padSizeIn.w / printIn.width);
  const h = Math.min(1, offer.padSizeIn.h / printIn.height);
  const y = offer.padBottomIn !== null ? 1 - offer.padBottomIn / printIn.height - h : (offer.padCenterY ?? 0.5) - h / 2;
  const clamp = (v: number, size: number) => Math.min(Math.max(v, 0), 1 - size);
  return { x: clamp(offer.padCenterX - w / 2, w), y: clamp(y, h), w, h };
}

export const ProductSchema = z.object({
  id: z.string(),
  title: z.string().min(1),
  slug: z.string().min(1),
  categoryId: z.string(),
  shortDesc: z.string(),
  descriptionHtml: z.string(),
  highlights: z.array(z.string()),
  howItWorks: z.array(z.string()),
  careText: z.string(),
  basePrice: z.number().int().nonnegative(),
  isActive: z.boolean(),
  isFeatured: z.boolean(),
  badges: z.array(z.string()),
  dispatchDaysMin: z.number().int().nonnegative(),
  dispatchDaysMax: z.number().int().nonnegative(),
  // 0 for a ready-made frame (nothing for the customer to add).
  photoSlots: z.number().int().nonnegative(),
  allowsTextPersonalization: z.boolean(),
  // Discount codes do not apply to this product (an offer product already sold at its offer price). A coupon made
  // for this exact product (appliesTo 'product' listing it) still applies. Absent = coupons apply as usual.
  couponsExcluded: z.boolean().optional(),
  // [BE-22] GST invoices need each line item's HSN code — optional and
  // unset for now, since which HSN code(s) apply to printed photo frames
  // is a real compliance/classification decision the client hasn't made
  // yet (logged, same client-pending bucket as shipping rules). Schema
  // readiness only: once a real code exists, an admin can fill it in and
  // it's ready to flow through to OrderItem/the invoice with no further
  // schema change.
  hsnCode: z.string().optional(),
  seo: z.object({
    title: z.string().optional(),
    description: z.string().optional(),
    // The search phrase this product page is written to rank for (e.g. "vijay photo frame").
    focusKeyword: z.string().optional(),
    // Other phrases people search for this product (also used by the shop's own search).
    keywords: z.array(z.string()).optional(),
    // Describes the main product photo for Google Images and screen readers.
    imageAlt: z.string().optional(),
    // Keep this page out of search engines (e.g. a temporary or duplicate product).
    noindex: z.boolean().optional(),
  }),
  createdAt: z.date(),
  updatedAt: z.date(),

  // Denormalized filter fields — kept in sync by a Cloud Function trigger
  // on variant writes (see functions/src/products/denormalize.ts).
  availableSizes: z.array(z.string()),
  availableColours: z.array(z.string()),
  availableMaterials: z.array(z.string()),
  minPrice: z.number().int().nonnegative(),
  maxPrice: z.number().int().nonnegative(),
  occasionTags: z.array(z.string()).default([]),
  inStock: z.boolean(),

  // Denormalized rating — kept in sync when a review is approved.
  ratingAverage: z.number().min(0).max(5),
  ratingCount: z.number().int().nonnegative(),

  // [BE-25] Total units ever sold (paid orders only), incremented by
  // razorpayWebhook's payment_confirmed step — for a future trending/
  // best-sellers sort. Optional so a product seeded before this field
  // existed still parses; treated as 0 wherever it's read.
  salesCount: z.number().int().nonnegative().optional(),

  // Interim Firestore-only search fields (see packages/shared/src/search).
  titleLower: z.string(),
  searchTokens: z.array(z.string()),

  // Product FAQ, admin-managed the same way as highlights/howItWorks.
  faq: z.array(z.object({ question: z.string().min(1), answer: z.string().min(1) })).default([]),

  // Denormalized card images — kept in sync by a Cloud Function trigger on
  // media writes (see functions/src/products/denormalize-media.ts). Both
  // sourced from variant-agnostic (variantId === null) image media only.
  primaryImageUrl: z.string(),
  hoverImageUrl: z.string().nullable(),
  /** The shop card's picture: the frame posed in a real setting (made with the automatic photos). Falls back to primaryImageUrl. */
  listingImageUrl: z.string().nullable().optional(),
  /** Shown when the shop card is hovered: the same frame in another setting. Falls back to hoverImageUrl. */
  listingHoverImageUrl: z.string().nullable().optional(),

  // [ABE-04] Editorial workflow status, additive to `isActive` — NOT a
  // replacement for it. `isActive` stays the single field every storefront
  // query filters on (firestore.indexes.json's composite indexes are all
  // built on `isActive + …`, and this environment can't deploy new ones);
  // `status` is derived-from-and-kept-in-sync-with by the admin write path
  // (`isActive = status === 'published'`), never independently settable
  // through the API. Optional (not `.default()`, same pattern as
  // `salesCount` above) so every pre-existing product — seeded data, and
  // every test fixture across the app that builds a `Product` object
  // literal without this field — still typechecks and parses; callers
  // treat an absent `status` as `'published'`, matching those docs'
  // actual `isActive: true` state.
  status: z.enum(['draft', 'published', 'archived']).optional(),

  // [ABE-04] Admin-curated cross-sell lists, max 8 each per the task spec.
  // Distinct from the storefront's own runtime recommendation logic
  // (lib/recommendations.ts's getNewArrivals/getTrendingProducts) — those
  // are computed, these are hand-picked by an admin. Optional, same
  // reasoning as `status` above.
  relatedProductIds: z.array(z.string()).max(8).optional(),
  frequentlyBoughtTogetherIds: z.array(z.string()).max(8).optional(),

  // v2 personalization template (personalizationTemplates/{id}) used by every
  // size of this product unless a variant names its own. The storefront shows
  // the template editor only once that template has a PUBLISHED version;
  // until then (or when unset/null) the product keeps the classic editor.
  personalizationTemplateId: z.string().min(1).nullable().optional(),

  // What kind of frame this is (catalogue/product-designs.ts). Absent on products made before
  // the guided editor: treated as single_photo (1 slot) or collage (more).
  productType: z.enum(['ready_made', 'single_photo', 'collage']).optional(),
  // Which return rule this product follows when the owner overrides what the product's own data implies
  // (see returns/eligibility.ts). Unset = derived from the product; changes are audited with the product.
  returnPolicy: z.enum(['personalized', 'ready_made']).nullable().optional(),
  // Short product code used in SKUs, e.g. "MURUGAN".
  productCode: z.string().optional(),
  // What the picture shows ("Lord Murugan", "Rajinikanth") — the main search phrase for ready-made frames.
  subject: z.string().optional(),
  // Frame models offered; the first is the default the product page opens with.
  frameModelIds: z.array(z.string()).optional(),
  // Ready-made: the shop's high-resolution artwork (media library), printed for each order.
  artwork: z.object({ mediaId: z.string(), url: z.string(), widthPx: z.number().int().positive(), heightPx: z.number().int().positive() }).nullable().optional(),
  // What the five automatic shop photos were made from; the editor remakes them when it changes.
  autoPhotoKey: z.string().nullable().optional(),

  // Glitter-finish printing: an optional extra the customer can choose on the product page.
  // `extraPrice` (paise) is added to the size's price per frame; set by the owner, never by the browser.
  glitter: z.object({ enabled: z.boolean(), extraPrice: z.number().int().nonnegative() }).optional(),
  /** Photo and collage frames: example pictures shown in the empty photo spaces of the customer's preview until they add their own (one per space; they repeat when fewer). Never printed. */
  samplePhotos: z.array(z.string().min(1).max(500)).max(40).optional(),
  /**
   * The customer does NOT see their finished design before ordering: they add photos (and text), and the team shares
   * the design on WhatsApp after the order. The design picture is still made, for the team only (Admin order page).
   * `notice` is the message shown by the photo upload and the order buttons.
   */
  customerPreview: z.object({ hidden: z.boolean(), notice: z.string().max(300).optional() }).optional(),
  /** Standard delivery is free to every state for this product (an order where every frame has this ships free). */
  freeShipping: z.boolean().optional(),
  /** A physical daily calendar pad fixed to the frame by the workshop (an optional extra, or part of the product). */
  calendarAddon: CalendarAddonSchema.nullable().optional(),
});

export type Product = z.infer<typeof ProductSchema>;
