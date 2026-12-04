/**
 * Owner's popup brief (2026-12-04): the welcome popup advertises the code JUSTFORYOU. It is created with exactly the
 * rules of the live JUST4U (read from it, not retyped): new customers' first order, one use, 20% off collage frames,
 * frame-count pricing on One Last Vijay and Your Photo Frame, same end date. JUST4U keeps working for anyone who
 * already copied it; only JUSTFORYOU is advertised on product pages from now on. Only one code applies per order and
 * both are first-order only, so they can never be combined. Safe to run again: an existing JUSTFORYOU is left as it is.
 *
 * Emulator: cd apps/web && FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 ../../scripts/seed/node_modules/.bin/tsx scripts/justforyou-offer-setup.ts
 * Live (only after the owner's go-ahead): add --live   (and --dry-run to only show what it would do)
 */
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { CouponSchema } from '@bro-pics/shared';

const live = process.argv.includes('--live');
const dryRun = process.argv.includes('--dry-run');
if (!live && !process.env.FIRESTORE_EMULATOR_HOST) throw new Error('Refusing to run: set FIRESTORE_EMULATOR_HOST, or pass --live for the real shop.');
if (live && process.env.FIRESTORE_EMULATOR_HOST) throw new Error('--live with FIRESTORE_EMULATOR_HOST set: unset it first.');
initializeApp({ projectId: live ? 'bropics-app' : 'demo-bropics' });

const SOURCE = 'JUST4U';
const CODE = 'JUSTFORYOU';
const log = (...a: unknown[]) => console.log(dryRun ? '[dry run]' : '', ...a);

async function main() {
  const db = getFirestore();
  const src = await db.collection('coupons').doc(SOURCE).get();
  if (!src.exists) throw new Error(`${SOURCE} not found: run just4u-offer-setup.ts first.`);
  const s = src.data() as Record<string, unknown> & { endsAt: { toDate(): Date } };

  const ref = db.collection('coupons').doc(CODE);
  if ((await ref.get()).exists) {
    log(`${CODE} already exists; left unchanged.`);
  } else {
    const coupon = CouponSchema.parse({
      code: CODE,
      type: s.type,
      value: s.value,
      startsAt: new Date(),
      endsAt: s.endsAt.toDate(),
      perUserLimit: s.perUserLimit,
      appliesTo: s.appliesTo,
      categoryIds: s.categoryIds,
      productIds: s.productIds,
      excludedProductIds: s.excludedProductIds,
      qtyTiers: s.qtyTiers,
      usedCount: 0,
      isActive: true,
      assignedUserId: null,
      name: 'New customer offer',
      firstOrderOnly: s.firstOrderOnly,
      autoApply: false,
      personalWindowMinutes: null,
      showOnProductPage: true,
    });
    if (!dryRun) await ref.set(stripUndefined(coupon));
    log(`Created ${CODE} with ${SOURCE}'s rules (ends ${coupon.endsAt.toISOString().slice(0, 10)}).`);
  }

  if (s.showOnProductPage === true) {
    if (!dryRun) await src.ref.update({ showOnProductPage: false });
    log(`${SOURCE}: still works at checkout, no longer advertised on product pages (${CODE} is).`);
  } else {
    log(`${SOURCE}: already not advertised on product pages.`);
  }
  log(live ? 'Done on the LIVE shop.' : 'Done on the emulator.');
}

function stripUndefined<T extends Record<string, unknown>>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
