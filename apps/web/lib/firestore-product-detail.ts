import { getFirestore } from 'firebase-admin/firestore';
import { getAdminApp } from './firebase-admin';
import { serializeDoc } from './serialize-doc';
import { calendarOffer, toPublicReview, type Product, type Variant, type ProductMedia, type Review, type PublicReview, type Category, type FrameTemplate, type PersonalizationTemplate } from '@bro-pics/shared';
import { getLatestPublished } from './personalization-templates';
import { getDefaultSamplePhotos } from './catalogue/default-sample-photos';

export interface ProductDetail {
  product: Product;
  variants: Variant[];
  media: ProductMedia[];
  /** Approved reviews only, without account ids, order ids or staff notes. */
  reviews: PublicReview[];
}


export async function getProductBySlug(slug: string): Promise<ProductDetail | null> {
  const db = getFirestore(getAdminApp());

  const productSnapshot = await db
    .collection('products')
    .where('slug', '==', slug)
    .where('isActive', '==', true)
    .limit(1)
    .get();
  if (productSnapshot.empty) return null;

  const productDoc = productSnapshot.docs[0];
  const product = serializeDoc(productDoc.data() as Product);
  const productId = productDoc.id;
  // A photo or collage frame with no sample photos of its own shows the shop's sample photos in its empty photo spaces.
  if (product.photoSlots > 0 && !product.samplePhotos?.length) product.samplePhotos = await getDefaultSamplePhotos(db);

  const [variantsSnapshot, mediaSnapshot, reviewsSnapshot] = await Promise.all([
    db.collection('products').doc(productId).collection('variants').where('isActive', '==', true).get(),
    db.collection('products').doc(productId).collection('media').orderBy('sortOrder', 'asc').get(),
    db
      .collection('reviews')
      .where('productId', '==', productId)
      .where('status', '==', 'approved')
      .orderBy('createdAt', 'desc')
      .get(),
  ]);

  const variants = variantsSnapshot.docs.map((doc) => serializeDoc(doc.data() as Variant));
  const media = mediaSnapshot.docs.map((doc) => serializeDoc(doc.data() as ProductMedia));
  const reviews = reviewsSnapshot.docs.map((doc) => serializeDoc(toPublicReview(doc.data() as Review)));

  return { product, variants, media, reviews };
}

/**
 * If `slug` is an OLD address of a product that was renamed, the product's current slug (else null).
 * Lets the storefront answer the old address with a permanent redirect rather than a 404.
 */
export async function findCurrentSlugForOldSlug(slug: string): Promise<string | null> {
  const db = getFirestore(getAdminApp());
  const snapshot = await db.collection('products').where('slugHistory', 'array-contains', slug).where('isActive', '==', true).limit(1).get();
  if (snapshot.empty) return null;
  return (snapshot.docs[0].data() as Product).slug;
}

export async function getRelatedProducts(
  categoryId: string,
  excludeProductId: string,
  limit: number
): Promise<Product[]> {
  const db = getFirestore(getAdminApp());
  const snapshot = await db
    .collection('products')
    .where('isActive', '==', true)
    .where('categoryId', '==', categoryId)
    .limit(limit + 1)
    .get();
  return snapshot.docs
    .map((doc) => serializeDoc(doc.data() as Product))
    .filter((p) => p.id !== excludeProductId)
    .slice(0, limit);
}

// [FE-32] Product.frequentlyBoughtTogetherIds (ABE-04) is an admin-curated
// list — sidesteps the collectionGroup-query-over-every-order's-items
// problem lib/recommendations.ts's own doc comment already logged as a
// real backend gap (no collectionGroup index for `items` exists, and this
// environment can't deploy one). A curated list needs no such query: just
// fetch each referenced product by id. Ignores an id that no longer
// resolves to an active product (deleted/archived since it was curated)
// rather than erroring the whole page over it.
export async function getFrequentlyBoughtTogether(product: Product): Promise<Product[]> {
  const ids = product.frequentlyBoughtTogetherIds ?? [];
  if (ids.length === 0) return [];
  const db = getFirestore(getAdminApp());
  const docs = await Promise.all(ids.map((id) => db.collection('products').doc(id).get()));
  return docs
    .filter((d) => d.exists && (d.data() as Product).isActive)
    .map((d) => serializeDoc(d.data() as Product));
}

export async function getAllActiveProductSlugs(): Promise<string[]> {
  const db = getFirestore(getAdminApp());
  const snapshot = await db.collection('products').where('isActive', '==', true).get();
  return snapshot.docs.map((doc) => (doc.data() as Product).slug);
}

export interface SitemapProduct {
  slug: string;
  updatedAt?: Date;
  image?: string;
}

/** Live products for the sitemap: address, last change and main photo; products hidden from search are left out. */
export async function getSitemapProducts(): Promise<SitemapProduct[]> {
  const db = getFirestore(getAdminApp());
  const snapshot = await db.collection('products').where('isActive', '==', true).get();
  return snapshot.docs
    .map((doc) => doc.data() as Product & { updatedAt?: { toDate?: () => Date } | Date })
    .filter((p) => !p.seo?.noindex)
    .map((p) => {
      const raw = p.updatedAt as { toDate?: () => Date } | Date | undefined;
      const updatedAt = raw instanceof Date ? raw : typeof raw?.toDate === 'function' ? raw.toDate() : undefined;
      return { slug: p.slug, ...(updatedAt && { updatedAt }), ...(p.primaryImageUrl && { image: p.primaryImageUrl }) };
    });
}

export async function getCategoryById(categoryId: string): Promise<Category | null> {
  const db = getFirestore(getAdminApp());
  const doc = await db.collection('categories').doc(categoryId).get();
  if (!doc.exists) return null;
  return serializeDoc(doc.data() as Category);
}

/**
 * All variants' current FrameTemplate, in one shot — the product page
 * already knows its own productId server-side, so this is a single query
 * against `products/{productId}/frameTemplates` rather than the N
 * collection-group queries (one per variant) the client used to make on
 * mount. That client-side fetch was the cause of the product page briefly
 * rendering the plain Gallery before swapping to the personalization editor
 * once its `useEffect` resolved — fetching here and passing the result down
 * as an initial prop means the editor is present on the very first paint.
 * Keyed by variantId, resolving to whichever doc is `isCurrent` (or the
 * highest `version` if none is marked current) — same precedence as
 * /api/frame-templates/[variantId].
 */
export async function getFrameTemplatesByProductId(productId: string): Promise<Record<string, FrameTemplate>> {
  const db = getFirestore(getAdminApp());
  const snapshot = await db.collection('products').doc(productId).collection('frameTemplates').get();
  const templates = snapshot.docs
    .map((doc) => doc.data() as FrameTemplate)
    .filter((t) => Array.isArray(t.printableRects) && t.printableRects.length > 0);

  const byVariant = new Map<string, FrameTemplate>();
  for (const template of templates) {
    const existing = byVariant.get(template.variantId);
    if (!existing) {
      byVariant.set(template.variantId, template);
      continue;
    }
    const templateWins = template.isCurrent !== existing.isCurrent ? template.isCurrent : template.version > existing.version;
    if (templateWins) byVariant.set(template.variantId, template);
  }

  return Object.fromEntries(Array.from(byVariant.entries()).map(([variantId, template]) => [variantId, serializeDoc(template)]));
}

/**
 * The published v2 personalization template each variant uses: the variant's
 * own personalizationTemplateId, else the product's. A variant whose template
 * has no published version yet is left out (it keeps the classic editor).
 */
export async function getPersonalizationTemplatesByVariant(
  product: Product,
  variants: Variant[]
): Promise<Record<string, PersonalizationTemplate>> {
  const idByVariant = new Map(variants.map((v) => [v.id, v.personalizationTemplateId ?? product.personalizationTemplateId ?? null]));
  const ids = [...new Set([...idByVariant.values()].filter((id): id is string => Boolean(id)))];
  if (ids.length === 0) return {};
  const db = getFirestore(getAdminApp());
  const published = new Map(
    await Promise.all(ids.map(async (id) => [id, await getLatestPublished(db, id).catch(() => null)] as const))
  );
  const byVariant: Record<string, PersonalizationTemplate> = {};
  for (const [variantId, id] of idByVariant) {
    const template = id ? published.get(id) : null;
    if (template) byVariant[variantId] = JSON.parse(JSON.stringify(template)) as PersonalizationTemplate;
  }
  return byVariant;
}

/** The designs printed when the customer adds the product's daily calendar (default and per size), by design id. */
export async function getCalendarTemplates(product: Product): Promise<Record<string, PersonalizationTemplate>> {
  const offer = calendarOffer(product as never);
  if (!offer) return {};
  const ids = [...new Set([offer.templateId, ...Object.values(offer.templatesBySize)].filter((x): x is string => Boolean(x)))];
  const db = getFirestore(getAdminApp());
  const out: Record<string, PersonalizationTemplate> = {};
  for (const id of ids) {
    const template = await getLatestPublished(db, id).catch(() => null);
    if (template) out[id] = JSON.parse(JSON.stringify(template)) as PersonalizationTemplate;
  }
  return out;
}
