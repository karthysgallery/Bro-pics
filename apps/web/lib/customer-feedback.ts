import { z } from 'zod';

/**
 * WhatsApp customer feedback: screenshots of real customer messages that the owner uploads in Admin and chooses to
 * show on the home page and/or product pages. Nothing here is ever invented: every item is an uploaded screenshot,
 * and it stays hidden until a staff member approves it after confirming the customer's permission and hiding any
 * personal details. This file is shared by the browser and the server (no Firebase imports).
 */

export const FEEDBACK_CATEGORIES = [
  { id: 'product_quality', label: 'Product quality' },
  { id: 'packaging_delivery', label: 'Packaging & delivery' },
  { id: 'customer_experience', label: 'Customer experience' },
  { id: 'custom_frames', label: 'Customised photo frames' },
  { id: 'general', label: 'General feedback' },
] as const;
export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number]['id'];
const CATEGORY_IDS = FEEDBACK_CATEGORIES.map((c) => c.id) as [FeedbackCategory, ...FeedbackCategory[]];

export const FEEDBACK_PLACEMENTS = [
  { id: 'home', label: 'Home page' },
  { id: 'product', label: 'Product pages' },
  { id: 'both', label: 'Home page & product pages' },
] as const;
export type FeedbackPlacement = (typeof FEEDBACK_PLACEMENTS)[number]['id'];
const PLACEMENT_IDS = FEEDBACK_PLACEMENTS.map((p) => p.id) as [FeedbackPlacement, ...FeedbackPlacement[]];

export type FeedbackApproval = 'pending' | 'approved' | 'rejected';

export const FEEDBACK_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const FEEDBACK_MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
/** The stored screenshot's longer side: sharp enough to read on any phone, small enough to load fast. */
export const FEEDBACK_STORED_MAX_SIDE = 1600;
/** Most items one carousel shows. */
export const FEEDBACK_PUBLIC_LIMIT = 12;

/** What staff check before approving. Shown in Admin next to every screenshot. */
export const FEEDBACK_PRIVACY_CHECKLIST = [
  'Phone numbers (including the number or name at the top of the chat)',
  'Profile photos of the customer or anyone else',
  'Home or delivery addresses, PIN codes and email addresses',
  'Order numbers, payment details, UPI IDs and bank details',
  'Other people’s names or photos the customer did not mean to share',
] as const;

export interface FeedbackImage {
  /** Private Storage path (never under public/): only the server reads it. */
  path: string;
  width: number;
  height: number;
  /** Goes up when the picture is replaced, so caches fetch the new one. */
  version: number;
}

export interface CustomerFeedback {
  id: string;
  title: string;
  customerName: string;
  description: string;
  category: FeedbackCategory;
  productId: string | null;
  placement: FeedbackPlacement;
  /** Show on every product page (only for feedback not tied to one product). Off unless staff turn it on. */
  allProducts: boolean;
  sortOrder: number;
  isActive: boolean;
  approval: FeedbackApproval;
  /** Staff confirmed the customer agreed to their message being shown on the website. */
  consentConfirmed: boolean;
  /** Staff confirmed phone numbers, photos, addresses and other personal details are hidden. */
  privacyChecked: boolean;
  image: FeedbackImage;
  createdAt: string;
  updatedAt: string;
  createdBy: string | null;
  updatedBy: string | null;
  approvedAt: string | null;
  approvedBy: string | null;
}

/** All a shop page ever receives: no dates, staff ids, approval details or Storage paths. */
export interface PublicFeedback {
  id: string;
  imageUrl: string;
  width: number;
  height: number;
  customerName: string;
  alt: string;
}

const text = (max: number) => z.string().trim().max(max);

/** The editable fields (the picture is sent separately). */
export const FeedbackFieldsSchema = z
  .object({
    title: text(120).default(''),
    customerName: text(60).default(''),
    description: text(400).default(''),
    category: z.enum(CATEGORY_IDS).default('general'),
    productId: z.string().trim().max(128).nullable().default(null),
    placement: z.enum(PLACEMENT_IDS).default('both'),
    allProducts: z.boolean().default(false),
    sortOrder: z.number().int().min(0).max(9999).default(0),
    isActive: z.boolean().default(true),
    consentConfirmed: z.boolean().default(false),
    privacyChecked: z.boolean().default(false),
  })
  .strict();
export type FeedbackFields = z.infer<typeof FeedbackFieldsSchema>;

export const FeedbackUpdateSchema = FeedbackFieldsSchema.partial()
  .extend({ approval: z.enum(['pending', 'approved', 'rejected']).optional() })
  .strict();
export type FeedbackUpdate = z.infer<typeof FeedbackUpdateSchema>;

export const FeedbackReorderSchema = z.object({ orderedIds: z.array(z.string().min(1).max(128)).min(1).max(500) }).strict();

/** Approval needs both staff ticks; returns the reason it can't be approved, or null. */
export function approvalBlocker(item: Pick<CustomerFeedback, 'consentConfirmed' | 'privacyChecked'>): string | null {
  if (!item.consentConfirmed) return 'Tick “The customer agreed to this being shown on the website” before approving.';
  if (!item.privacyChecked) return 'Tick “Phone numbers, photos and other personal details are hidden” before approving.';
  return null;
}

/** Feedback for a product only makes sense on that product, so it can't also be "on every product page". */
export function normaliseFields<T extends Partial<FeedbackFields>>(fields: T): T {
  if (fields.productId) return { ...fields, allProducts: false };
  return fields;
}

export const isLive = (f: Pick<CustomerFeedback, 'approval' | 'isActive' | 'consentConfirmed' | 'privacyChecked'>) =>
  f.approval === 'approved' && f.isActive && f.consentConfirmed && f.privacyChecked;

const byOrder = (a: CustomerFeedback, b: CustomerFeedback) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt);

/** Home page: approved, active, marked for the home page (or both), in the staff's order. */
export function feedbackForHome(all: CustomerFeedback[]): CustomerFeedback[] {
  return all.filter((f) => isLive(f) && (f.placement === 'home' || f.placement === 'both')).sort(byOrder).slice(0, FEEDBACK_PUBLIC_LIMIT);
}

/**
 * A product page: approved, active, marked for product pages (or both), and either linked to THIS product or
 * general feedback the staff chose to show on every product page. Feedback about another product never shows.
 * This product's own feedback comes first.
 */
export function feedbackForProduct(all: CustomerFeedback[], productId: string): CustomerFeedback[] {
  const eligible = all.filter((f) => isLive(f) && (f.placement === 'product' || f.placement === 'both'));
  const own = eligible.filter((f) => f.productId === productId).sort(byOrder);
  const general = eligible.filter((f) => !f.productId && f.allProducts).sort(byOrder);
  return [...own, ...general].slice(0, FEEDBACK_PUBLIC_LIMIT);
}

export function feedbackImageUrl(f: Pick<CustomerFeedback, 'id' | 'image'>, width?: number): string {
  return `/api/feedback/${encodeURIComponent(f.id)}/image?v=${f.image.version}${width ? `&w=${width}` : ''}`;
}

export function toPublicFeedback(f: CustomerFeedback): PublicFeedback {
  const name = f.customerName.trim();
  return {
    id: f.id,
    imageUrl: feedbackImageUrl(f),
    width: f.image.width,
    height: f.image.height,
    customerName: name,
    alt: name ? `WhatsApp message from ${name}, a KarthysGallery customer` : 'WhatsApp message from a KarthysGallery customer',
  };
}

export const categoryLabel = (id: string) => FEEDBACK_CATEGORIES.find((c) => c.id === id)?.label ?? 'General feedback';
export const placementLabel = (id: string) => FEEDBACK_PLACEMENTS.find((p) => p.id === id)?.label ?? id;

/** Reads a stored date that may be a Firestore Timestamp, a Date or an ISO string. */
export function isoDate(v: unknown): string {
  if (typeof v === 'string') return v;
  if (v instanceof Date) return v.toISOString();
  if (v && typeof (v as { toDate?: unknown }).toDate === 'function') return (v as { toDate: () => Date }).toDate().toISOString();
  return new Date(0).toISOString();
}

/** A stored document as a CustomerFeedback, tolerating missing or older fields; null if it has no picture. */
export function readFeedback(id: string, raw: Record<string, unknown> | undefined): CustomerFeedback | null {
  if (!raw) return null;
  const image = raw.image as Partial<FeedbackImage> | undefined;
  if (!image || typeof image.path !== 'string' || !image.path || image.path.startsWith('public/')) return null;
  const fields = FeedbackFieldsSchema.safeParse({
    title: raw.title ?? '',
    customerName: raw.customerName ?? '',
    description: raw.description ?? '',
    category: raw.category ?? 'general',
    productId: raw.productId ?? null,
    placement: raw.placement ?? 'both',
    allProducts: raw.allProducts === true,
    sortOrder: typeof raw.sortOrder === 'number' ? raw.sortOrder : 0,
    isActive: raw.isActive === true,
    consentConfirmed: raw.consentConfirmed === true,
    privacyChecked: raw.privacyChecked === true,
  });
  if (!fields.success) return null;
  const approval: FeedbackApproval = raw.approval === 'approved' || raw.approval === 'rejected' ? raw.approval : 'pending';
  return {
    id,
    ...fields.data,
    approval,
    image: { path: image.path, width: Number(image.width) || 0, height: Number(image.height) || 0, version: Number(image.version) || 1 },
    createdAt: isoDate(raw.createdAt),
    updatedAt: isoDate(raw.updatedAt),
    createdBy: typeof raw.createdBy === 'string' ? raw.createdBy : null,
    updatedBy: typeof raw.updatedBy === 'string' ? raw.updatedBy : null,
    approvedAt: raw.approvedAt ? isoDate(raw.approvedAt) : null,
    approvedBy: typeof raw.approvedBy === 'string' ? raw.approvedBy : null,
  };
}
