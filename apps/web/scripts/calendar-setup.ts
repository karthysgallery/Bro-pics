/**
 * One-time setup for the 2027 daily calendar (owner's briefs of 2026-12-02 and 2026-12-04). Uses the shop's OWN admin
 * code paths (design versions, product setup), so the result is what the Admin screens would make, and everything stays
 * editable in Admin. Safe to run again: each step checks first.
 *
 *  1. Vijay ("One Last Vijay Photo Frame"): removes the movie-ticket space (owner's decision); adds the "with calendar"
 *     design (centre space left for the calendar); calendar FREE, 4" x 3.5", on 12x18 and 16x24.
 *  2. "Your Photo Frame": A3 (12x18 and 18x12) Rs 555; new A4 (8x12 and 12x8) Rs 444; A2 and 16x20 unchanged. Calendar
 *     (no extra charge) on the portrait sizes, below the customer's photo: each size gets a design whose photo space
 *     stops above a 4" strip, so preview and print match. Delivery Rs 60 anywhere (a delivery rule for this product).
 *  3. Lord Murugan: removed from the catalogue (archived, never deleted, so any order keeps its record).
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
const ASSETS = path.join(__dirname, 'calendar-assets');

// The calendar is 4" wide and 3.5" high (owner). On Vijay it sits centred in the poster's white space (whose centre is
// at 46.5% across and 88.9% down); on Your Photo Frame it sits centred 0.25" above the bottom, under the photo.
const PAD_SIZE_IN = { w: 4, h: 3.5 };
const STRIP_IN = 4; // the photo stops this far above the bottom edge: 3.5" calendar + 0.25" above and below
const VIJAY_CAL_SIZES = ['12x18 in', '16x24 in'];
const YOUR_PHOTO_CAL_SIZES = ['8x12 in', '12x18 in', '16x20 in', '16x24 in'];
const A3_PRICE = 55500;
const A4_PRICE = 44400;
const DELIVERY_RULE_ID = 'your-photo-frame-60';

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
    price: 0,
    label: '2027 Daily Calendar',
    heading: 'Add a 2027 Daily Calendar to your frame',
    description: 'A tear-off daily calendar fixed to your frame by our team, so your frame is also your calendar all year.',
    padImageUrl: '',
    padBox: null as null | { x: number; y: number; w: number; h: number },
    templateId: null as string | null,
    padSizeIn: PAD_SIZE_IN,
    padCenterX: 0.5,
    padCenterY: null as number | null,
    padBottomIn: null as number | null,
    sizes: [] as string[],
    templatesBySize: {} as Record<string, string>,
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
  } else log(haveCalTemplate ? 'Vijay: calendar design already there' : 'Vijay: would publish the calendar design');

  const vijayAddon = { ...base, heading: 'Add a 2027 Daily Calendar to your frame', padImageUrl: pad.url, padCenterX: 0.465, padCenterY: 0.889, templateId: VIJAY_CALENDAR_TEMPLATE, sizes: VIJAY_CAL_SIZES };
  // The ticket is gone (owner's decision): the shop texts that offered it now offer the (free) calendar, and the
  // finished design (no customer photo any more) is shown again, so the customer sees the calendar version.
  const swap = (list: unknown, replacement: string) =>
    Array.isArray(list) ? [...new Set(list.map((x) => (typeof x === 'string' && /ticket|calendar/i.test(x) ? replacement : x)))] : list;
  const calendarFaq = { question: 'Can I add a 2027 daily calendar?', answer: 'Yes, free. Choose "Photo Frame + 2027 Daily Calendar" on this page (12x18 and 16x24). Our team fixes a 4" x 3.5" tear-off daily calendar in the white space of the poster. The price stays the same.' };
  const faq = Array.isArray(vijay.faq)
    ? (vijay.faq as Array<{ question: string; answer: string }>)
        .map((f) => (/ticket|calendar/i.test(f.question + f.answer) ? calendarFaq : f))
        .filter((f, i, all) => all.findIndex((g) => g.question === f.question) === i) // one calendar question, not two
    : vijay.faq;
  const texts = {
    badges: swap(vijay.badges, 'Free 2027 calendar option'),
    highlights: swap(vijay.highlights, 'Optional free 2027 daily calendar fixed to the frame'),
    howItWorks: swap(vijay.howItWorks, 'Optional: add a free 2027 daily calendar'),
    faq,
    customerPreview: { hidden: false },
  };
  if (!dryRun) await vijayRef.update({ calendarAddon: vijayAddon, photoSlots: 0, ...texts, updatedAt: new Date() });
  log('Vijay: calendar on, free, sizes', VIJAY_CAL_SIZES.join(', '));

  // ---- Your Photo Frame: prices and the new A4 size, through the editor's own save
  const setup = await import('../lib/catalogue/product-setup');
  const { storageArtworkStore } = await import('../lib/catalogue/artwork-store');
  const yourRef = db.collection('products').doc(YOUR_PHOTO_ID);
  if (!(await yourRef.get()).exists) throw new Error('Your Photo Frame not found');
  const loaded = await setup.loadProductSetup(db, YOUR_PHOTO_ID);
  const rows = loaded.rows.map((r) => {
    const { key: _k, legacyFinish: _l, ...row } = r as typeof r & { key?: string; legacyFinish?: unknown };
    void _k;
    void _l;
    const a3 = (row.widthIn === 12 && row.heightIn === 18) || (row.widthIn === 18 && row.heightIn === 12);
    return a3 ? { ...row, price: A3_PRICE, mrp: Math.max(row.mrp || 0, A3_PRICE) } : row;
  });
  const model = rows.find((r) => r.isActive)?.frameModelId;
  for (const [w, h] of [[8, 12], [12, 8]] as const) {
    if (!rows.some((r) => r.widthIn === w && r.heightIn === h && r.frameModelId === model)) {
      rows.push({ widthIn: w, heightIn: h, frameModelId: model!, price: A4_PRICE, mrp: A4_PRICE, cost: 0, isActive: true } as (typeof rows)[number]);
    }
  }
  // The editor's save accepts exactly the fields of its form: unwrap the checks to read them.
  let inner: unknown = setup.ProductSetupBodySchema;
  while (inner && !(inner as { shape?: unknown }).shape && (inner as { _def?: { schema?: unknown } })._def?.schema) inner = (inner as { _def: { schema: unknown } })._def.schema;
  const keys = Object.keys((inner as { shape?: Record<string, unknown> }).shape ?? {});
  const fromProduct = Object.fromEntries(Object.entries(loaded.product).filter(([k]) => keys.includes(k)));
  const body = setup.ProductSetupBodySchema.parse({
    ...fromProduct,
    rows,
    gallery: loaded.gallery.filter((g) => g.mediaId).map((g) => ({ mediaId: g.mediaId!, alt: g.alt, auto: Boolean(g.auto), ...(g.role && { role: g.role }) })),
    artworkMediaId: null,
    collageTemplateId: null,
    calendarAddon: loaded.product.calendarAddon ?? null,
  });
  if (!dryRun) {
    const result = await setup.saveProductSetup(db, storageArtworkStore(), YOUR_PHOTO_ID, body);
    log('Your Photo Frame: A3 Rs 555, A4 Rs 444 saved', result.warnings.length ? result.warnings : '');
  } else log('Your Photo Frame: would save', rows.length, 'rows');

  // ---- Your Photo Frame: a calendar design per portrait size (photo stops above a 4" strip)
  const { buildAssetExists } = await import('../lib/personalization-template-http');
  const variants = (await yourRef.collection('variants').where('isActive', '==', true).get()).docs.map((d) => d.data() as { sizeLabel: string; heightIn: number; widthIn: number; personalizationTemplateId?: string });
  const templatesBySize: Record<string, string> = {};
  for (const label of YOUR_PHOTO_CAL_SIZES) {
    const v = variants.find((x) => x.sizeLabel === label);
    if (!v) {
      log('Your Photo Frame: no', label, 'size', dryRun ? '(created by the real run, design made then)' : '(skipped)');
      continue;
    }
    const baseId = v.personalizationTemplateId ?? loaded.product.collageTemplateId;
    const baseT = baseId ? await templates.getLatestPublished(db, baseId) : null;
    if (!baseT) throw new Error(`No design for ${label}`);
    const keep = 1 - STRIP_IN / v.heightIn;
    const id = `${YOUR_PHOTO_ID}-cal-${v.widthIn}x${v.heightIn}`;
    templatesBySize[label] = id;
    if (await templates.getLatestPublished(db, id).catch(() => null)) continue;
    const design = {
      ...baseT,
      id,
      name: `Your Photo Frame ${label} with 2027 calendar`,
      photoSlots: baseT.photoSlots.map((p) => ({ ...p, y: p.y * keep, height: p.height * keep })),
      textSlots: baseT.textSlots.map((t) => ({ ...t, y: t.y * keep, height: t.height * keep })),
    };
    if (dryRun) continue;
    const draft = await templates.createDraft(db, design);
    await templates.transitionStatus(db, draft.id, draft.version, 'review');
    await templates.transitionStatus(db, draft.id, draft.version, 'published', { validate: { assetExists: await buildAssetExists(db, draft) } });
    log('Your Photo Frame: calendar design', id, 'published');
  }
  const yourAddon = { ...base, heading: 'Add a 2027 Daily Calendar to your photo frame', padImageUrl: pad.url, padCenterX: 0.5, padBottomIn: 0.25, sizes: Object.keys(templatesBySize), templatesBySize };
  if (!dryRun) await yourRef.update({ calendarAddon: yourAddon, updatedAt: new Date() });
  log('Your Photo Frame: calendar on (no extra charge), sizes', Object.keys(templatesBySize).join(', '));

  // ---- Your Photo Frame: Rs 60 delivery anywhere (owner), a delivery rule only for this product
  const rule = { name: 'Your Photo Frame: Rs 60 anywhere', enabled: true, priority: 10, productIds: [YOUR_PHOTO_ID], categoryIds: [], comboIds: [], pincodes: [], pincodeRanges: [], states: [], minOrderValue: null, maxOrderValue: null, charge: 6000, blocked: false };
  if (!dryRun) {
    await db.collection('shippingRules').doc(DELIVERY_RULE_ID).set({ ...rule, updatedAt: new Date().toISOString(), updatedBy: 'calendar-setup' }, { merge: true });
    const cfg = db.collection('shippingRuleConfig').doc('settings');
    const current = (await cfg.get()).data() as { enabled?: boolean; mode?: string } | undefined;
    if (!current?.enabled) await cfg.set({ enabled: true, mode: current?.mode === 'sum' ? 'sum' : 'highest', updatedAt: new Date().toISOString(), updatedBy: 'calendar-setup' });
  }
  log('Your Photo Frame: delivery Rs 60 anywhere (rule', DELIVERY_RULE_ID + ')');

  // ---- Lord Murugan: removed (archived, so any order that has it keeps its record)
  const murugan = await db.collection('products').where('slug', '==', 'lord-murugan-2027-calendar-frame').get();
  for (const doc of murugan.docs) {
    if (!dryRun) {
      await doc.ref.update({ status: 'archived', isActive: false, isFeatured: false, updatedAt: new Date() });
      const vs = await doc.ref.collection('variants').get();
      for (const v of vs.docs) await v.ref.update({ isActive: false });
    }
    log('Lord Murugan: archived', doc.id);
  }
  if (murugan.empty) log('Lord Murugan: not in this database (nothing to remove)');
}

main().catch((e) => {
  console.error(e instanceof Error ? e.stack ?? e.message : e);
  process.exit(1);
});
