import { NextResponse } from 'next/server';
import { getFirestore } from 'firebase-admin/firestore';
import { getAdminApp } from '../../../../../../lib/firebase-admin';
import { requirePermission } from '../../../../../../lib/require-permission';
import { checkRateLimit } from '../../../../../../lib/rate-limit';
import { adminApiError } from '../../../../../../lib/admin-api-error';
import { writeAuditLog } from '../../../../../../lib/audit-log';
import { logger } from '@bro-pics/shared';
import { revalidateCategoryPage, revalidateHomepage } from '../../../../../../lib/revalidate-catalogue';

/**
 * Moves every product of one category into another, so a category can be archived safely. Products, orders and
 * prices are not changed otherwise; old orders keep what they were.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const rateLimit = checkRateLimit(request, 'staff');
  if (!rateLimit.allowed) return NextResponse.json({ error: 'Too many requests, please try again shortly' }, { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfterSeconds) } });
  const permission = await requirePermission(request, 'catalogue:write');
  if (!permission.ok) return adminApiError(permission.status, permission.status === 401 ? 'unauthenticated' : 'forbidden', 'Catalogue write access required');

  const { id } = await params;
  const body = (await request.json().catch(() => null)) as { toCategoryId?: unknown } | null;
  const to = typeof body?.toCategoryId === 'string' ? body.toCategoryId : '';
  if (!to || to === id) return adminApiError(400, 'invalid_request', 'Choose a different category to move the products to.');

  const db = getFirestore(getAdminApp());
  const [fromSnap, toSnap] = await Promise.all([db.collection('categories').doc(id).get(), db.collection('categories').doc(to).get()]);
  if (!fromSnap.exists || !toSnap.exists) return adminApiError(404, 'not_found', 'One of these categories no longer exists.');
  if ((toSnap.data() as { isActive?: boolean }).isActive === false) return adminApiError(400, 'invalid_request', 'Move products to a category that is on sale, not an archived one.');

  const products = await db.collection('products').where('categoryId', '==', id).get();
  const now = new Date().toISOString();
  for (let i = 0; i < products.docs.length; i += 400) {
    const batch = db.batch();
    for (const doc of products.docs.slice(i, i + 400)) batch.update(doc.ref, { categoryId: to, updatedAt: now });
    await batch.commit();
  }
  // Bounded details (count + first 200 ids); a failed audit write is logged, never reported as a failed move.
  await writeAuditLog(db, {
    actorUid: permission.uid,
    action: 'category.move_products',
    resource: 'category',
    resourceId: id,
    details: { toCategoryId: to, count: products.size, productIds: products.docs.slice(0, 200).map((d) => d.id) },
  }).catch((error) => logger.error('Failed to write audit log', { categoryId: id, error: String(error) }));
  revalidateHomepage();
  for (const snap of [fromSnap, toSnap]) {
    const slug = (snap.data() as { slug?: string }).slug;
    if (slug) revalidateCategoryPage(slug);
  }
  return NextResponse.json({ moved: products.size });
}
