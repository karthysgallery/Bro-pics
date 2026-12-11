import sharp from 'sharp';
import { revalidatePath } from 'next/cache';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { getAdminApp } from './firebase-admin';
import {
  FEEDBACK_IMAGE_TYPES,
  FEEDBACK_MAX_UPLOAD_BYTES,
  FEEDBACK_STORED_MAX_SIDE,
  feedbackForHome,
  feedbackForProduct,
  readFeedback,
  toPublicFeedback,
  type CustomerFeedback,
  type PublicFeedback,
} from './customer-feedback';

export const FEEDBACK_COLLECTION = 'customerFeedback';
/** Not under public/: Storage rules deny it to browsers, so only an approved item's picture is ever served. */
export const FEEDBACK_STORAGE_PREFIX = 'private/customer-feedback/';
/** Upper bound on documents read for a shop page; the shop keeps a few dozen at most. */
const READ_LIMIT = 300;

export async function listFeedback(db: Firestore): Promise<CustomerFeedback[]> {
  const snap = await db.collection(FEEDBACK_COLLECTION).limit(READ_LIMIT).get();
  return snap.docs
    .map((d) => readFeedback(d.id, d.data()))
    .filter((f): f is CustomerFeedback => f !== null)
    .sort((a, b) => a.sortOrder - b.sortOrder || b.createdAt.localeCompare(a.createdAt));
}

/**
 * Only approved items are read (one equality filter, so no composite index is needed in production), then the
 * active / placement / product rules run in memory.
 */
async function approvedFeedback(): Promise<CustomerFeedback[]> {
  const snap = await getFirestore(getAdminApp()).collection(FEEDBACK_COLLECTION).where('approval', '==', 'approved').limit(READ_LIMIT).get();
  return snap.docs.map((d) => readFeedback(d.id, d.data())).filter((f): f is CustomerFeedback => f !== null);
}

export async function getHomeFeedback(): Promise<PublicFeedback[]> {
  return feedbackForHome(await approvedFeedback()).map(toPublicFeedback);
}

export async function getProductFeedback(productId: string): Promise<PublicFeedback[]> {
  return feedbackForProduct(await approvedFeedback(), productId).map(toPublicFeedback);
}

export type PreparedImage = { ok: true; bytes: Buffer; width: number; height: number } | { ok: false; message: string };

/**
 * Checks an uploaded screenshot and stores a clean copy: turned the right way up, at most 1600 px on its longer
 * side, re-encoded as WebP. Re-encoding drops all metadata (EXIF, GPS, camera and phone details).
 */
export async function prepareFeedbackImage(file: unknown): Promise<PreparedImage> {
  if (!(file instanceof File)) return { ok: false, message: 'Choose a WhatsApp screenshot to upload.' };
  if (!(FEEDBACK_IMAGE_TYPES as readonly string[]).includes(file.type)) return { ok: false, message: 'Upload a JPG, PNG or WebP picture.' };
  if (file.size > FEEDBACK_MAX_UPLOAD_BYTES) return { ok: false, message: 'This picture is over 10 MB. Take the screenshot again or save it smaller.' };
  try {
    const input = Buffer.from(await file.arrayBuffer());
    const { data, info } = await sharp(input, { limitInputPixels: 100_000_000 })
      .rotate()
      .resize({ width: FEEDBACK_STORED_MAX_SIDE, height: FEEDBACK_STORED_MAX_SIDE, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .webp({ quality: 86 })
      .toBuffer({ resolveWithObject: true });
    if (!info.width || !info.height) throw new Error('no size');
    return { ok: true, bytes: data, width: info.width, height: info.height };
  } catch {
    return { ok: false, message: 'This file could not be read as a picture.' };
  }
}

export function feedbackImagePath(id: string, version: number): string {
  return `${FEEDBACK_STORAGE_PREFIX}${id}-v${version}.webp`;
}

export async function saveFeedbackImage(path: string, bytes: Buffer): Promise<void> {
  await getStorage(getAdminApp()).bucket().file(path).save(bytes, { contentType: 'image/webp', resumable: false, metadata: { cacheControl: 'private, no-store' } });
}

export async function deleteFeedbackImage(path: string): Promise<void> {
  if (!path.startsWith(FEEDBACK_STORAGE_PREFIX)) return;
  await getStorage(getAdminApp()).bucket().file(path).delete({ ignoreNotFound: true });
}

/** The home page and every product page show feedback: refresh them after any change. */
export function refreshFeedbackPages(): void {
  try {
    revalidatePath('/');
    revalidatePath('/product/[slug]', 'page');
  } catch {
    // Outside a request (tests): the pages refresh on their own within a minute.
  }
}
