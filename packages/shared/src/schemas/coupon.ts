import { z } from 'zod';

export const CouponSchema = z.object({
  code: z.string().min(1),
  type: z.enum(['percent', 'flat', 'free_ship']),
  value: z.number().int().nonnegative(),
  minOrder: z.number().int().nonnegative().optional(),
  maxDiscountCap: z.number().int().nonnegative().optional(),
  startsAt: z.date(),
  endsAt: z.date(),
  usageLimit: z.number().int().nonnegative().optional(),
  perUserLimit: z.number().int().nonnegative().optional(),
  appliesTo: z.enum(['all', 'category', 'product']),
  // [BE-24] Only meaningful (and only ever read) when appliesTo is
  // 'category' or 'product' respectively — absent/empty for an 'all'
  // coupon. See eligibleSubtotalForCoupon: a category/product coupon
  // with no ids configured matches nothing, not everything.
  categoryIds: z.array(z.string()).optional(),
  productIds: z.array(z.string()).optional(),
  usedCount: z.number().int().nonnegative(),
  // [ABE-21] Both optional (not defaulted) so every pre-existing Coupon
  // object literal in tests/seed data still typechecks unchanged. Absent
  // `isActive` means active (existing behavior, unaffected); absent
  // `assignedUserId` means public (anyone can use it, existing behavior).
  isActive: z.boolean().optional(),
  assignedUserId: z.string().nullable().optional(),
  // Offer engine (all optional: older coupons keep working unchanged).
  /** Name and description customers see for an automatic offer. */
  name: z.string().max(80).optional(),
  description: z.string().max(300).optional(),
  /** Only customers in at least one of these groups can use it. Empty/absent = everyone. */
  segments: z.array(z.enum(['new_customer', 'returning', 'high_value', 'inactive', 'abandoned_cart'])).optional(),
  /** Only for a customer whose WhatsApp number has no paid order yet (on any account). */
  firstOrderOnly: z.boolean().optional(),
  /** Applied at checkout without typing a code, when the customer qualifies (the best one wins). */
  autoApply: z.boolean().optional(),
  /** Products this coupon never discounts. */
  excludedProductIds: z.array(z.string()).optional(),
  /**
   * A personal time limit: each customer gets this many minutes from the moment the offer is first shown to them
   * (saved on the server, keyed to their WhatsApp number, so refreshing or another device never restarts it). Never
   * beyond the offer's own end time.
   */
  personalWindowMinutes: z.number().int().min(1).max(10080).nullable().optional(),
  /** Advertised on the product pages it applies to (the offer card with the code and a Copy button). */
  showOnProductPage: z.boolean().optional(),
  /**
   * The most the product-page headline may advertise ("UP TO 15% OFF"). It can only lower the figure worked out from
   * the coupon's own rules, never raise it. Absent = the worked-out figure.
   */
  advertisedMaxPercent: z.number().int().min(1).max(100).nullable().optional(),
  /**
   * Frame-count pricing for named products (they are reached only through this, even when they opt out of codes or
   * sit outside appliesTo): one frame gets a percent fixed per customer between singleMinPercent and singleMaxPercent,
   * two or more get multiPercent, and each full group of a bundle's sizes is charged the bundle's total instead.
   */
  qtyTiers: z
    .object({
      productIds: z.array(z.string()).min(1),
      singleMinPercent: z.number().int().min(0).max(100),
      singleMaxPercent: z.number().int().min(0).max(100),
      multiPercent: z.number().int().min(0).max(100),
      bundles: z
        .array(z.object({ variantIds: z.array(z.string()).min(1), qty: z.number().int().min(2), totalPaise: z.number().int().positive() }))
        .optional(),
    })
    .optional(),
});

export type Coupon = z.infer<typeof CouponSchema>;
