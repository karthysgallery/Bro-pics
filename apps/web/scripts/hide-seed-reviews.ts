/**
 * Hides the sample reviews the shop was first set up with (customer "user_seed_…", order "order_seed_…"): they are not
 * real customers, yet show "Verified purchase". Sets status "hidden" (nothing is deleted; Admin → Reviews → Hidden can
 * show one again) and records the change in each review's history. Dry run unless --apply.
 *
 *   cd apps/web && ../../scripts/seed/node_modules/.bin/tsx scripts/hide-seed-reviews.ts [--live] [--apply]
 * (without --live it needs FIRESTORE_EMULATOR_HOST)
 */
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const live = process.argv.includes('--live');
const apply = process.argv.includes('--apply');
if (!live && !process.env.FIRESTORE_EMULATOR_HOST) throw new Error('Refusing to run: set FIRESTORE_EMULATOR_HOST, or pass --live.');
if (live && process.env.FIRESTORE_EMULATOR_HOST) throw new Error('--live with FIRESTORE_EMULATOR_HOST set: unset it first.');
initializeApp({ projectId: live ? 'bropics-app' : 'demo-bropics' });

(async () => {
  const db = getFirestore();
  const snap = await db.collection('reviews').get();
  const seed = snap.docs.filter((d) => {
    const r = d.data() as { userId?: string; orderId?: string; status?: string };
    return (String(r.userId ?? '').startsWith('user_seed_') || String(r.orderId ?? '').startsWith('order_seed_')) && r.status !== 'hidden';
  });
  console.log(`${seed.length} sample reviews to hide${apply ? '' : ' (dry run; add --apply)'}`);
  for (const d of seed) {
    console.log(' ', d.id, (d.data() as { status?: string }).status);
    if (!apply) continue;
    const now = new Date().toISOString();
    await d.ref.update({ status: 'hidden', moderationNote: 'Sample review from the shop setup (not a real customer): hidden.' });
    await d.ref.collection('history').add({ action: 'hide', from: (d.data() as { status?: string }).status ?? null, to: 'hidden', by: 'setup-script', at: now, note: 'sample review' });
  }
})().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
