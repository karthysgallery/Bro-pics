/**
 * Creates the WELCOME10 new-customer offer (owner's product-page brief, 2026-12-04): 10% off a customer's FIRST order,
 * shown on product pages with a Copy button. Uses the shop's own coupon shape, so it stays editable in Admin > Coupons.
 * Safe to run again: an existing WELCOME10 is left exactly as it is.
 *
 *  - First order only: checked at checkout against every account with the same WhatsApp number.
 *  - One use per customer. Not applied automatically (the customer types or pastes the code).
 *  - No personal countdown by default. To give each customer, say, 10 minutes from first seeing it, set
 *    "Personal time limit" in Admin > Coupons (then the product page shows that real countdown).
 *  - Runs for one year from today; change the end date in Admin.
 *
 * Run (local emulators):
 *   cd apps/web && FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 ../../scripts/seed/node_modules/.bin/tsx scripts/welcome-offer-setup.ts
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

const CODE = 'WELCOME10';

async function main() {
  const db = getFirestore();
  const ref = db.collection('coupons').doc(CODE);
  const existing = await ref.get();
  if (existing.exists) {
    console.log(`${CODE} already exists; left unchanged.`, JSON.stringify({ showOnProductPage: existing.data()?.showOnProductPage ?? false, isActive: existing.data()?.isActive ?? true }));
    return;
  }
  const now = new Date();
  const coupon = CouponSchema.parse({
    code: CODE,
    type: 'percent',
    value: 10,
    startsAt: now,
    endsAt: new Date(now.getTime() + 365 * 86_400_000),
    perUserLimit: 1,
    appliesTo: 'all',
    usedCount: 0,
    isActive: true,
    assignedUserId: null,
    name: 'New customer offer',
    firstOrderOnly: true,
    autoApply: false,
    personalWindowMinutes: null,
    showOnProductPage: true,
  });
  if (dryRun) {
    console.log('[dry run] would create', JSON.stringify(coupon));
    return;
  }
  await ref.set(coupon);
  console.log(`Created ${CODE} on ${live ? 'the LIVE shop' : 'the emulator'}.`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
