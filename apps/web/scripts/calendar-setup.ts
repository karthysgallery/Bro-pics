/**
 * One-time setup for the 2027 daily calendar (owner's brief, 2026-12-02). Uses the shop's OWN admin code paths
 * (design versions, product setup), so the result is exactly what the Admin screens would make, and everything stays
 * editable in Admin afterwards. Safe to run again: each step checks first.
 *
 *  1. Uploads the calendar pad picture, the Vijay "with calendar" design and the Murugan pictures to the media library.
 *  2. Vijay ("One Last Vijay Photo Frame"): removes the movie-ticket space (owner's decision) by publishing a new
 *     design version without it; adds a "with calendar" design (centre space left for the pad); turns the
 *     calendar on at ₹99 with that design.
 *  3. "Your Photo Frame": turns the calendar on at ₹99; the pad is shown at the bottom centre of the customer's photo.
 *  4. Creates "Lord Murugan 2027 Calendar Frame" (calendar included) as a DRAFT: its print file must still be replaced
 *     with the owner's original design before it is published.
 *
 * Run (local emulators):
 *   cd apps/web && FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_STORAGE_EMULATOR_HOST=127.0.0.1:9199 \
 *     ../../scripts/seed/node_modules/.bin/tsx --require ./scripts/server-only-stub.cjs scripts/calendar-setup.ts
 * Live (only after the owner's go-ahead, signed in with gcloud): add  --live
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';

const live = process.argv.includes('--live');
const dryRun = process.argv.includes('--dry-run');
if (!live && !process.env.FIRESTORE_EMULATOR_HOST) throw new Error('Refusing to run: set FIRESTORE_EMULATOR_HOST, or pass --live for the real shop.');
if (live && process.env.FIRESTORE_EMULATOR_HOST) throw new Error('--live with FIRESTORE_EMULATOR_HOST set: unset it first.');

const PROJECT = live ? 'bropics-app' : 'demo-bropics';
const BUCKET = 'bropics-app.firebasestorage.app';
initializeApp({ projectId: PROJECT, storageBucket: BUCKET });

const VIJAY_ID = 'iSJ2smF9IpXzCmQjxZZM';
const VIJAY_TICKET_TEMPLATE = 'col-one-last-vijay-ticket';
const VIJAY_CALENDAR_TEMPLATE = 'col-one-last-vijay-calendar';
const YOUR_PHOTO_ID = 'rf7rEI7xA2dhZuIqxMo4';
const MURUGAN_SLUG = 'lord-murugan-2027-calendar-frame';
const ASSETS = path.join(__dirname, 'calendar-assets');

const PAD_BOX_VIJAY = { x: 0.299, y: 0.792, w: 0.332, h: 0.194 };
const PAD_BOX_YOUR_PHOTO = { x: 0.293, y: 0.742, w: 0.355, h: 0.258 };
const PAD_BOX_MURUGAN = { x: 0.233, y: 0.667, w: 0.586, h: 0.333 };

const log = (...a: unknown[]) => console.log(dryRun ? '[dry run]' : '', ...a);

async function uploadMedia(db: Firestore, file: string, tag: string, alt: string): Promise<{ id: string; url: string; width: number; height: number }> {
  const sharp = (await import('sharp')).default;
  const existing = await db.collection('media').where('tags', 'array-contains', `calendar-setup:${file}`).limit(1).get();
  if (!existing.empty) {
    const d = existing.docs[0].data() as { width: number; height: number };
    return { id: existing.docs[0].id, url: `/api/media/${existing.docs[0].id}/image?w=1600`, width: d.width, height: d.height };
  }
  const bytes = readFileSync(path.join(ASSETS, file));
  const meta = await sharp(bytes).metadata();
  const ext = file.endsWith('.png') ? 'png' : 'jpg';
  const ref = db.collection('media').doc();
  const storagePath = `public/media/${ref.id}.${ext}`;
  if (!dryRun) {
    await getStorage().bucket().file(storagePath).save(bytes, { contentType: ext === 'png' ? 'image/png' : 'image/jpeg', resumable: false, metadata: { cacheControl: 'public, max-age=31536000' } });
    const now = new Date();
    await ref.set({ id: ref.id, path: storagePath, type: 'image', width: meta.width, height: meta.height, sizeBytes: bytes.length, alt, tags: [tag, `calendar-setup:${file}`], usageRefs: [], isActive: true, createdAt: now, updatedAt: now });
  }
  log('uploaded', file, '→ media', ref.id);
  return { id: ref.id, url: `/api/media/${ref.id}/image?w=1600`, width: meta.width ?? 0, height: meta.height ?? 0 };
}

async function main() {
  const db = getFirestore();
  // The shop's own design-version code (server-only modules load through scripts/server-only-stub.cjs).
  const templates = await import('../lib/personalization-templates');
  const base = {
    enabled: true,
    included: false,
    price: 9900,
    label: '2027 Daily Calendar',
    heading: 'Make your frame more special: add a 2027 Daily Calendar!',
    description: 'A tear-off daily calendar fixed to your frame by our team, so your frame is also your calendar all year.',
    padImageUrl: '',
    padBox: null as null | { x: number; y: number; w: number; h: number },
    templateId: null as string | null,
  };

  const pad = await uploadMedia(db, 'calendar-pad-2027.png', 'calendar-pad', '2027 daily calendar pad');

  // ---- Vijay
  const vijayRef = db.collection('products').doc(VIJAY_ID);
  const vijay = (await vijayRef.get()).data();
  if (!vijay) throw new Error('Vijay product not found');
  const ticket = await templates.getLatestPublished(db, VIJAY_TICKET_TEMPLATE);
  if (!ticket) throw new Error('Vijay design not found');
  if (ticket.photoSlots.length > 0) {
    // Nothing left to fill: the design is the whole print, which the design rules call a ready-made design.
    const without = { ...ticket, type: 'ready_made' as const, photoSlots: [], layers: ticket.layers.filter((l) => l.kind !== 'photoSlot') };
    if (!dryRun) {
      const draft = await templates.createDraft(db, without);
      const { buildAssetExists } = await import('../lib/personalization-template-http');
      await templates.transitionStatus(db, draft.id, draft.version, 'review');
      await templates.transitionStatus(db, draft.id, draft.version, 'published', { validate: { assetExists: await buildAssetExists(db, draft) } });
      log('Vijay: ticket space removed (design version', draft.version, 'published)');
    }
  } else log('Vijay: ticket space already removed');

  const calArt = await uploadMedia(db, 'vijay-calendar-design.jpg', 'product-artwork', 'One Last Vijay Photo Frame with 2027 calendar');
  const haveCalTemplate = await templates.getLatestPublished(db, VIJAY_CALENDAR_TEMPLATE).catch(() => null);
  if (!haveCalTemplate && !dryRun) {
    const artLayer = ticket.layers.find((l) => l.kind === 'fixed');
    if (!artLayer || artLayer.kind !== 'fixed') throw new Error('Vijay design has no artwork layer');
    const calendarDesign = {
      ...ticket,
      id: VIJAY_CALENDAR_TEMPLATE,
      type: 'ready_made' as const,
      name: 'One Last Vijay Photo Frame — with 2027 calendar',
      photoSlots: [],
      layers: [{ ...artLayer, id: 'artwork', asset: { assetId: calArt.id, url: `/api/media/${calArt.id}/image?w=2400` } }],
    };
    const draft = await templates.createDraft(db, calendarDesign);
    // The supplied picture is only 1000 × 1500: soft when printed large. The owner must replace it with the original
    // file (Admin → Collage templates) before customers order the calendar version in 12x18 or 16x24.
    const { buildAssetExists } = await import('../lib/personalization-template-http');
    await templates.transitionStatus(db, draft.id, draft.version, 'review');
    await templates.transitionStatus(db, draft.id, draft.version, 'published', { validate: { assetExists: await buildAssetExists(db, draft) } });
    log('Vijay: calendar design published', draft.id);
  } else log('Vijay: calendar design already there');

  const vijayAddon = { ...base, enabled: true, included: false, price: 9900, label: '2027 Daily Calendar', heading: 'Make your frame more special: add a 2027 Daily Calendar!', padImageUrl: pad.url, padBox: PAD_BOX_VIJAY, templateId: VIJAY_CALENDAR_TEMPLATE };
  // The ticket is gone (owner's decision): the shop texts that offered it now offer the calendar, and the finished design
  // (no customer photo any more) is shown again, so the customer sees the calendar version before ordering.
  const swap = (list: unknown, replacement: string) =>
    Array.isArray(list) ? [...new Set(list.map((x) => (typeof x === 'string' && /ticket/i.test(x) ? replacement : x)))] : list;
  const faq = Array.isArray(vijay.faq)
    ? (vijay.faq as Array<{ question: string; answer: string }>).map((f) =>
        /ticket/i.test(f.question + f.answer)
          ? { question: 'Can I add a 2027 daily calendar?', answer: 'Yes. Choose "Photo Frame + 2027 Daily Calendar" on this page (₹99 extra). Our team fixes a tear-off daily calendar in the space below the poster.' }
          : f
      ).filter((f, i, all) => all.findIndex((g) => g.question === f.question) === i) // one calendar question, not two
    : vijay.faq;
  const texts = {
    badges: swap(vijay.badges, '2027 calendar option'),
    highlights: swap(vijay.highlights, 'Optional 2027 daily calendar fixed to the frame'),
    howItWorks: swap(vijay.howItWorks, 'Optional: add a 2027 daily calendar (₹99)'),
    faq,
    customerPreview: { hidden: false },
  };
  if (!dryRun) await vijayRef.update({ calendarAddon: vijayAddon, photoSlots: 0, ...texts, updatedAt: new Date() });
  log('Vijay: calendar on at ₹99');

  // ---- Your Photo Frame
  const yourRef = db.collection('products').doc(YOUR_PHOTO_ID);
  if ((await yourRef.get()).exists) {
    const addon = { ...base, enabled: true, included: false, price: 9900, label: '2027 Daily Calendar', heading: 'Give your memories a 2027 calendar touch!', padImageUrl: pad.url, padBox: PAD_BOX_YOUR_PHOTO, templateId: null };
    if (!dryRun) await yourRef.update({ calendarAddon: addon, updatedAt: new Date() });
    log('Your Photo Frame: calendar on at ₹99');
  } else log('Your Photo Frame: not found (skipped)');

  // ---- Lord Murugan (new, draft)
  const existing = await db.collection('products').where('slug', '==', MURUGAN_SLUG).limit(1).get();
  if (!existing.empty) {
    log('Murugan: already created', existing.docs[0].id);
    return;
  }
  const art = await uploadMedia(db, 'murugan-design-placeholder.jpg', 'product-artwork', 'Lord Murugan 2027 calendar frame design');
  const photo = await uploadMedia(db, 'murugan-reference-photo.jpg', 'product-photo', 'Lord Murugan 2027 calendar frame');
  const setup = await import('../lib/catalogue/product-setup');
  const { storageArtworkStore } = await import('../lib/catalogue/artwork-store');
  // Same sizes, frames and prices as the Vijay frame (owner's decision), read the way the editor reads them.
  const vijaySetup = await setup.loadProductSetup(db, VIJAY_ID);
  const frameModelIds = vijaySetup.product.frameModelIds;
  const rows = vijaySetup.rows
    .filter((r) => r.isActive)
    .map((r) => ({ widthIn: r.widthIn, heightIn: r.heightIn, frameModelId: r.frameModelId!, price: r.price, mrp: Math.max(r.price, r.mrp || r.price), cost: r.cost ?? 0, isActive: true }));
  const body = setup.ProductSetupBodySchema.parse({
    productType: 'ready_made',
    title: 'Lord Murugan 2027 Calendar Frame',
    slug: MURUGAN_SLUG,
    productCode: 'MURUGAN27',
    categoryId: vijay.categoryId,
    subject: 'Lord Murugan',
    shortDesc: 'Lord Murugan devotional frame with a 2027 daily calendar fixed below the picture.',
    descriptionHtml: '<p>Arumugam arulidum anudhinamum erumugam. Lord Murugan with his Vel, peacock and rooster, printed and framed by hand, with a 2027 tear-off daily calendar fixed to the frame by our team.</p>',
    highlights: ['2027 daily calendar included', 'Premium print, framed by hand', 'Ready to hang'],
    howItWorks: [],
    careText: '',
    faq: [],
    badges: [],
    occasionTags: [],
    status: 'draft',
    isFeatured: false,
    allowsTextPersonalization: false,
    dispatchDaysMin: 2,
    dispatchDaysMax: 4,
    seo: { title: 'Lord Murugan 2027 Calendar Photo Frame', description: 'Lord Murugan devotional photo frame with a 2027 daily calendar.', focusKeyword: 'lord murugan photo frame', keywords: [], imageAlt: 'Lord Murugan 2027 calendar frame', noindex: false },
    frameModelIds,
    rows,
    gallery: [{ mediaId: photo.id, alt: 'Lord Murugan 2027 calendar frame', auto: false }],
    autoPhotoKey: null,
    artworkMediaId: art.id,
    calendarAddon: { ...base, enabled: true, included: true, price: 0, label: '2027 Daily Calendar', heading: '', description: 'A 2027 tear-off daily calendar comes fixed to every frame.', padImageUrl: pad.url, padBox: PAD_BOX_MURUGAN, templateId: null },
  });
  if (dryRun) {
    log('Murugan: would create (draft)', body.rows.length, 'sizes');
    return;
  }
  const result = await setup.saveProductSetup(db, storageArtworkStore(), null, body);
  log('Murugan: created as DRAFT', result.productId, 'warnings:', result.warnings);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.stack ?? e.message : e);
  process.exit(1);
});
