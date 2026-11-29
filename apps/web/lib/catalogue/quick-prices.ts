import { z } from 'zod';

/** The most a frame can be priced at in the quick editor (₹1,00,000), in paise. */
export const QUICK_PRICE_MAX = 10_000_000;

export const QuickPriceUpdateSchema = z
  .object({
    productId: z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/, 'Unknown product.'),
    variants: z
      .array(
        z
          .object({
            id: z.string().min(1).max(200).regex(/^[A-Za-z0-9_.-]+$/, 'Unknown size.'),
            /** Selling price (what the customer pays), paise. */
            price: z.number().int().min(100, 'A price must be at least ₹1.').max(QUICK_PRICE_MAX, 'That price is too large.'),
            /** Original price (MRP), paise. Equal to the price = no discount shown. */
            mrp: z.number().int().min(100).max(QUICK_PRICE_MAX),
          })
          .strict()
          .refine((v) => v.mrp >= v.price, { message: 'The original price (MRP) cannot be lower than the selling price.' })
      )
      .min(1)
      .max(60),
  })
  .strict();
export type QuickPriceUpdate = z.infer<typeof QuickPriceUpdateSchema>;

/** Percentage off shown to customers for a selling price and MRP (0 when there is no discount). */
export function discountPercent(price: number, mrp: number): number {
  return mrp > price && mrp > 0 ? Math.round(((mrp - price) / mrp) * 100) : 0;
}
