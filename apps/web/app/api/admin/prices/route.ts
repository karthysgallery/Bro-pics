import 'server-only';
import { NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import { catalogueGuard } from '../../../../lib/catalogue/guard';
import { adminApiError } from '../../../../lib/admin-api-error';
import { writeAuditLog } from '../../../../lib/audit-log';
import { QuickPriceUpdateSchema } from '../../../../lib/catalogue/quick-prices';
import { revalidateCategoryPage, revalidateHomepage, revalidateProductPage } from '../../../../lib/revalidate-catalogue';
import { logger, type Variant } from '@bro-pics/shared';

/**
 * The quick price editor: every product with its active sizes and their prices (GET), and saving one product's
 * size prices (PATCH). Only the price and the original price (MRP) change; everything else about the product and
 * its sizes stays as the product editor saved it. Orders already placed keep the price they were bought at (the
 * order stores its own price); carts are re-priced from these at checkout.
 */
export async function GET(request: Request): Promise<NextResponse> {
  const guard = await catalogueGuard(request, 'catalogue:read');
  if (!guard.ok) return guard.response;
  const { db } = guard;
  const products = await db.collection('products').where('status', 'in', ['published', 'draft']).get();
  const rows = await Promise.all(
    products.docs.map(async (p) => {
      const data = p.data() as { title?: string; status?: string; primaryImageUrl?: string; productType?: string };
      const variants = (await p.ref.collection('variants').get()).docs
        .map((d) => d.data() as Variant)
        .filter((v) => v.isActive)
        .map((v) => ({ id: v.id, sizeLabel: v.sizeLabel, frame: [v.frameColour, v.material].filter(Boolean).join(' · '), price: v.price, mrp: v.compareAtPrice ?? v.price }))
        .sort((a, b) => a.price - b.price);
      return { id: p.id, title: data.title ?? p.id, status: data.status ?? 'draft', image: data.primaryImageUrl ?? '', productType: data.productType ?? null, variants };
    })
  );
  rows.sort((a, b) => a.title.localeCompare(b.title));
  return NextResponse.json({ products: rows.filter((r) => r.variants.length > 0) }, { status: 200 });
}

export async function PATCH(request: Request): Promise<NextResponse> {
  const guard = await catalogueGuard(request, 'catalogue:write');
  if (!guard.ok) return guard.response;
  const { db, uid } = guard;
  const parsed = QuickPriceUpdateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return adminApiError(400, 'invalid_request', parsed.error.issues[0]?.message ?? 'Invalid prices', { issues: parsed.error.issues });
  const { productId, variants } = parsed.data;
  const ref = db.collection('products').doc(productId);
  type Change = { id: string; from: number; to: number; mrpFrom: number; mrpTo: number };
  let result: { error: { status: number; code: 'not_found' | 'invalid_request'; message: string } } | { changes: Change[]; slug: string | null; categoryId: string | null };
  try {
    // Read and write in one transaction: the sizes checked, the prices written and the product's from-price agree.
    result = await db.runTransaction(async (tx) => {
      const product = await tx.get(ref);
      if (!product.exists) return { error: { status: 404, code: 'not_found' as const, message: 'That product no longer exists.' } };
      const existing = new Map((await tx.get(ref.collection('variants'))).docs.map((d) => [d.id, d.data() as Variant]));
      for (const v of variants) if (!existing.has(v.id)) return { error: { status: 400, code: 'invalid_request' as const, message: 'A size was changed elsewhere. Reload the page and try again.' } };
      const changes: Change[] = [];
      for (const v of variants) {
        const cur = existing.get(v.id)!;
        const curMrp = cur.compareAtPrice ?? cur.price;
        if (cur.price === v.price && curMrp === v.mrp) continue;
        changes.push({ id: v.id, from: cur.price, to: v.price, mrpFrom: curMrp, mrpTo: v.mrp });
        tx.update(ref.collection('variants').doc(v.id), { price: v.price, compareAtPrice: v.mrp > v.price ? v.mrp : FieldValue.delete() });
      }
      const data = product.data() as { slug?: string; categoryId?: string };
      if (changes.length === 0) return { changes, slug: data.slug ?? null, categoryId: data.categoryId ?? null };
      // The product's "from" price (cards, search) follows its cheapest active size.
      const activePrices = [...existing.values()].filter((v) => v.isActive).map((v) => variants.find((x) => x.id === v.id)?.price ?? v.price);
      tx.update(ref, activePrices.length ? { basePrice: Math.min(...activePrices), updatedAt: new Date() } : { updatedAt: new Date() });
      return { changes, slug: data.slug ?? null, categoryId: data.categoryId ?? null };
    });
  } catch (error) {
    logger.error('Quick price save failed', { productId, error: String(error) });
    return adminApiError(500, 'internal', 'The prices could not be saved. Please try again.');
  }
  if ('error' in result) return adminApiError(result.error.status, result.error.code, result.error.message);
  const { changes } = result;
  if (changes.length === 0) return NextResponse.json({ saved: 0 }, { status: 200 });
  // The shop pages that show this price refresh now rather than at their next timed refresh.
  if (result.slug) revalidateProductPage(result.slug);
  if (result.categoryId) {
    const category = await db.collection('categories').doc(result.categoryId).get();
    if (category.exists) revalidateCategoryPage(String(category.get('slug')));
  }
  revalidateHomepage();
  await writeAuditLog(db, { actorUid: uid, action: 'product.prices_update', resource: 'product', resourceId: productId, details: { changes } }).catch((error) =>
    logger.error('Failed to write audit log', { productId, error: String(error) })
  );
  return NextResponse.json({ saved: changes.length }, { status: 200 });
}
