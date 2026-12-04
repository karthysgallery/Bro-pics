import { z } from 'zod';

export const UpdateAnnouncementBarBodySchema = z
  .object({
    text: z.string().max(400),
    link: z.string().max(500).nullable().default(null),
    isActive: z.boolean().default(true),
    /** 'flash': the deep burgundy offer bar with gold text. */
    tone: z.enum(['standard', 'flash']).default('standard'),
    /**
     * When the offer the bar announces really ends (ISO). The bar counts down to it and, once it has passed, the
     * message is no longer shown (the always-true default line comes back). Null: no end, no countdown.
     */
    endsAt: z.string().datetime({ offset: true }).nullable().default(null),
  })
  .strict();

export type UpdateAnnouncementBarBody = z.infer<typeof UpdateAnnouncementBarBodySchema>;
