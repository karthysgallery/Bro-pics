import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

/**
 * Creates the owner's three reference combos (from the Instagram posts) as DRAFTS, built from one existing frame
 * product's own sizes. Nothing is published: the owner checks each draft in Admin → Combos, adds pictures and
 * publishes.
 *
 * Prices come from the posts. No crossed-out price is set (mrp = price), because ₹2,500 / ₹2,000 were not
 * confirmed as real earlier selling prices (owner's decision, 2026-12-02).
 *
 * Dry run by default; prints what it would create and which sizes the product is missing.
 *
 *   # local emulator
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 GCLOUD_PROJECT=demo-bropics \
 *     scripts/seed/node_modules/.bin/tsx scripts/seed/src/reference-combo-drafts.ts --product <productId> [--write]
 *   # live shop (owner, signed in with gcloud): GCLOUD_PROJECT=bropics-app ... same command
 */

interface Reference {
  slug: string;
  name: string;
  price: number; // paise
  sizes: Array<{ size: string; quantity: number }>;
}

export const REFERENCE_COMBOS: Reference[] = [
  { slug: 'combo-a-8-frames', name: 'Combo A: 8 photo frames', price: 1499_00, sizes: [{ size: '12x8', quantity: 3 }, { size: '6x4', quantity: 5 }] },
  { slug: 'combo-b-11-frames', name: 'Combo B: 11 photo frames', price: 999_00, sizes: [{ size: '8x6', quantity: 1 }, { size: '6x4', quantity: 4 }, { size: '4x3', quantity: 6 }] },
  { slug: 'combo-c-11-frames', name: 'Combo C: 11 photo frames', price: 1799_00, sizes: [{ size: '12x8', quantity: 1 }, { size: '8x6', quantity: 4 }, { size: '6x4', quantity: 6 }] },
];

/** "12x8", "8 x 12", "8×12 in" all mean the same frame size here (orientation-free). */
export function sizeKey(label: string): string | null {
  const m = label.toLowerCase().match(/(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)/);
  if (!m) return null;
  const [a, b] = [Number(m[1]), Number(m[2])].sort((x, y) => y - x);
  return `${a}x${b}`;
}

async function main() {
  const args = process.argv.slice(2);
  const productId = args[args.indexOf('--product') + 1];
  const write = args.includes('--write');
  if (!args.includes('--product') || !productId) {
    console.error('Usage: reference-combo-drafts.ts --product <productId> [--write]');
    process.exit(1);
  }
  initializeApp({ projectId: process.env.GCLOUD_PROJECT });
  const db = getFirestore();
  const product = await db.collection('products').doc(productId).get();
  if (!product.exists) throw new Error(`No product ${productId}`);
  const variants = await db.collection('products').doc(productId).collection('variants').get();
  const bySize = new Map<string, { id: string; label: string }>();
  for (const v of variants.docs) {
    const d = v.data() as { id?: string; sizeLabel?: string; isActive?: boolean };
    const key = d.sizeLabel ? sizeKey(d.sizeLabel) : null;
    if (key && d.isActive !== false && !bySize.has(key)) bySize.set(key, { id: d.id ?? v.id, label: d.sizeLabel! });
  }
  console.log(`Product: ${(product.data() as { title?: string }).title} — sizes: ${[...bySize.values()].map((v) => v.label).join(', ') || 'none'}`);

  const now = new Date().toISOString();
  for (const ref of REFERENCE_COMBOS) {
    const missing = ref.sizes.filter((s) => !bySize.has(sizeKey(s.size)!));
    if (missing.length > 0) {
      console.log(`SKIP ${ref.name}: the product has no ${missing.map((m) => m.size).join(', ')} size. Add it to the product first.`);
      continue;
    }
    const existing = await db.collection('combos').where('slug', '==', ref.slug).limit(1).get();
    if (!existing.empty) {
      console.log(`SKIP ${ref.name}: a combo with this address already exists (${existing.docs[0].id}).`);
      continue;
    }
    const combo = {
      slug: ref.slug,
      name: ref.name,
      description: `${ref.sizes.map((s) => `${s.quantity} × ${s.size} inch`).join(', ')}. Design every frame with your own photos.`,
      status: 'draft',
      coverImageUrl: '',
      price: ref.price,
      mrp: ref.price, // no crossed-out price
      items: ref.sizes.map((s) => ({ id: `s${sizeKey(s.size)!.replace('x', '_')}`, productId, variantId: bySize.get(sizeKey(s.size)!)!.id, quantity: s.quantity, label: `${s.size} inch frame` })),
      version: 1,
      couponsAllowed: false,
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
    };
    if (!write) {
      console.log(`WOULD CREATE draft ${ref.name} at ₹${ref.price / 100}: ${combo.description}`);
      continue;
    }
    const doc = db.collection('combos').doc();
    await doc.set({ ...combo, id: doc.id });
    console.log(`CREATED draft ${ref.name} (${doc.id}). Open Admin → Combos to add pictures and publish.`);
  }
}

if (process.argv[1]?.endsWith('reference-combo-drafts.ts')) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
