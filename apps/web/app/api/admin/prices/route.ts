import 'server-only';
import { NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import { catalogueGuard } from '../../../../lib/catalogue/guard';
import { adminApiError } from '../../../../lib/admin-api-error';
import { writeAuditLog } from '../../../../lib/audit-log';
import { QuickPriceUpdateSchema } from '../../../../lib/catalogue/quick-prices';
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
  const product = await ref.get();
  if (!product.exists) return adminApiError(404, 'not_found', 'That product no longer exists.');
  const existing = new Map((await ref.collection('variants').get()).docs.map((d) => [d.id, d.data() as Variant]));
  for (const v of variants) if (!existing.has(v.id)) return adminApiError(400, 'invalid_request', 'A size was changed elsewhere. Reload the page and try again.');

  const batch = db.batch();
  const changes: Array<{ id: string; from: number; to: number; mrpFrom: number; mrpTo: number }> = [];
  for (const v of variants) {
    const cur = existing.get(v.id)!;
    const curMrp = cur.compareAtPrice ?? cur.price;
    if (cur.price === v.price && curMrp === v.mrp) continue;
    changes.push({ id: v.id, from: cur.price, to: v.price, mrpFrom: curMrp, mrpTo: v.mrp });
    batch.update(ref.collection('variants').doc(v.id), { price: v.price, compareAtPrice: v.mrp > v.price ? v.mrp : FieldValue.delete() });
  }
  if (changes.length === 0) return NextResponse.json({ saved: 0 }, { status: 200 });
  // The product's "from" price (cards, search) follows its cheapest active size.
  const activePrices = [...existing.values()].filter((v) => v.isActive).map((v) => variants.find((x) => x.id === v.id)?.price ?? v.price);
  batch.update(ref, { basePrice: Math.min(...activePrices), updatedAt: new Date() });
  await batch.commit();
  await writeAuditLog(db, { actorUid: uid, action: 'product.prices_update', resource: 'product', resourceId: productId, details: { changes } }).catch((error) =>
    logger.error('Failed to write audit log', { productId, error: String(error) })
  );
  return NextResponse.json({ saved: changes.length }, { status: 200 });
}
