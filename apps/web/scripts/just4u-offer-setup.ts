/**
 * Owner's offer of 2026-12-04: "JUST4U" for every new customer, 20% off, on the collage frames only (category
 * "cat_collage", so new collage products are covered too). Shown on the collage product pages with a Copy button.
 * One Last Vijay (with or without the calendar) and Your Photo Frame take NO coupon or offer at all: their
 * "no discount codes" switch (Admin > Product > Pricing, `couponsExcluded`) is turned on, which also blocks older
 * shop-wide codes such as NEW10. Safe to run again: an existing JUST4U is left as it is.
 *
 *  - First order only (checked at checkout against every account with the same WhatsApp number), one use per customer.
 *  - Not applied automatically: the customer types or pastes the code. Runs one year; change it in Admin > Coupons.
 *
 * Run (local emulators):
 *   cd apps/web && FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 ../../scripts/seed/node_modules/.bin/tsx scripts/just4u-offer-setup.ts
 * Live (only after the owner's go-ahead, signed in with gcloud): add  --live   (and --dry-run to only show what it would do)
 */
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { CouponSchema } from '@bro-pics/shared';

const live = process.argv.includes('--live');
const dryRun = process.argv.includes('--dry-run');
if (!live && !process.env.FIRESTORE_EMULATOR_HOST) throw new Error('Refusing to run: set FIRESTORE_EMULATOR_HOST, or pass --live for the real shop.');
if (live && process.env.FIRESTORE_EMULATOR_HOST) throw new Error('--live with FIRESTORE_EMULATOR_HOST set: unset it first.');

initializeApp({ projectId: live ? 'bropics-app' : 'demo-bropics' });

const CODE = 'JUST4U';
const COLLAGE_CATEGORY = 'cat_collage';
const NO_OFFER_PRODUCTS = ['iSJ2smF9IpXzCmQjxZZM' /* One Last Vijay */, 'rf7rEI7xA2dhZuIqxMo4' /* Your Photo Frame */];
const log = (...a: unknown[]) => console.log(dryRun ? '[dry run]' : '', ...a);

async function main() {
  const db = getFirestore();

  const category = await db.collection('categories').doc(COLLAGE_CATEGORY).get();
  if (!category.exists) throw new Error(`Category ${COLLAGE_CATEGORY} not found`);

  const ref = db.collection('coupons').doc(CODE);
  const existing = await ref.get();
  if (existing.exists) {
    log(`${CODE} already exists; left unchanged.`);
  } else {
    const now = new Date();
    const coupon = CouponSchema.parse({
      code: CODE,
      type: 'percent',
      value: 20,
      startsAt: now,
      endsAt: new Date(now.getTime() + 365 * 86_400_000),
      perUserLimit: 1,
      appliesTo: 'category',
      categoryIds: [COLLAGE_CATEGORY],
      excludedProductIds: NO_OFFER_PRODUCTS,
      usedCount: 0,
      isActive: true,
      assignedUserId: null,
      name: 'New customer offer',
      firstOrderOnly: true,
      autoApply: false,
      personalWindowMinutes: null,
      showOnProductPage: true,
    });
    if (!dryRun) await ref.set(coupon);
    log(`Created ${CODE}: 20% off the first order, collage frames only.`);
  }

  for (const id of NO_OFFER_PRODUCTS) {
    const p = await db.collection('products').doc(id).get();
    if (!p.exists) {
      log('product not found, skipped:', id);
      continue;
    }
    if (p.data()?.couponsExcluded === true) {
      log(`${p.data()?.title}: already takes no coupons.`);
      continue;
    }
    if (!dryRun) await p.ref.update({ couponsExcluded: true, updatedAt: new Date() });
    log(`${p.data()?.title}: coupons and offers switched off.`);
  }
  log(live ? 'Done on the LIVE shop.' : 'Done on the emulator.');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
