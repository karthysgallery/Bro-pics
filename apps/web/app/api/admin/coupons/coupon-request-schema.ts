import { z } from 'zod';

/** Frame-count pricing ("Buy more, save more"), same shape the checkout reads from the coupon. */
export const QtyTiersBodySchema = z
  .object({
    productIds: z.array(z.string().min(1)).min(1).max(50),
    singleMinPercent: z.number().int().min(0).max(100),
    singleMaxPercent: z.number().int().min(0).max(100),
    multiPercent: z.number().int().min(0).max(100),
    bundles: z
      .array(z.object({ variantIds: z.array(z.string().min(1)).min(1).max(100), qty: z.number().int().min(2).max(50), totalPaise: z.number().int().positive() }).strict())
      .max(10)
      .optional(),
  })
  .strict()
  .refine((t) => t.singleMinPercent <= t.singleMaxPercent, { message: 'The one-frame "from" percent must not be above the "to" percent.', path: ['singleMaxPercent'] });

/**
 * [ABE-21] `.strict()`, kept independent of `CouponSchema`'s own
 * evolution — same reasoning as every other admin write route this
 * session. `usedCount` is deliberately excluded from both schemas below:
 * it's incremented exactly once, atomically, inside
 * `functions/src/webhooks/razorpay.ts`'s `payment.captured` handler, and
 * must never be settable through this CRUD API or it would desync from
 * that increment. `code` is excluded from the update schema — it's the
 * Firestore doc id (normalized uppercase, same convention as
 * `lib/coupon-lookup.ts`), not a field that gets renamed in place.
 */
export const CreateCouponBodySchema = z
  .object({
    code: z.string().min(1),
    type: z.enum(['percent', 'flat', 'free_ship']),
    value: z.number().int().nonnegative(),
    minOrder: z.number().int().nonnegative().optional(),
    maxDiscountCap: z.number().int().nonnegative().optional(),
    startsAt: z.string().datetime(),
    endsAt: z.string().datetime(),
    usageLimit: z.number().int().nonnegative().optional(),
    perUserLimit: z.number().int().nonnegative().optional(),
    appliesTo: z.enum(['all', 'category', 'product']),
    categoryIds: z.array(z.string()).optional(),
    productIds: z.array(z.string()).optional(),
    isActive: z.boolean().default(true),
    // Offer engine
    name: z.string().trim().max(80).optional(),
    description: z.string().trim().max(300).optional(),
    segments: z.array(z.enum(['new_customer', 'returning', 'high_value', 'inactive', 'abandoned_cart'])).max(5).optional(),
    firstOrderOnly: z.boolean().optional(),
    autoApply: z.boolean().optional(),
    excludedProductIds: z.array(z.string()).max(500).optional(),
    personalWindowMinutes: z.number().int().min(1).max(10080).nullable().optional(),
    showOnProductPage: z.boolean().optional(),
    advertisedMaxPercent: z.number().int().min(1).max(100).nullable().optional(),
    qtyTiers: QtyTiersBodySchema.nullable().optional(),
  })
  .strict()
  .refine((c) => new Date(c.endsAt) > new Date(c.startsAt), { message: 'The offer must end after it starts.', path: ['endsAt'] });

export type CreateCouponBody = z.infer<typeof CreateCouponBodySchema>;

export const UpdateCouponBodySchema = CreateCouponBodySchema.innerType().omit({ code: true }).partial();

export type UpdateCouponBody = z.infer<typeof UpdateCouponBodySchema>;

export const AssignCouponBodySchema = z
  .object({
    userId: z.string().nullable(),
  })
  .strict();

export type AssignCouponBody = z.infer<typeof AssignCouponBodySchema>;
