import Link from 'next/link';

/** Shipping used to be set here as "free above an amount + a flat rate". It is now set per state in Settings. */
export default function ShippingRatesPage() {
  return (
    <div className="p-6 md:p-8 max-w-3xl mx-auto space-y-4">
      <h1 className="text-xl md:text-2xl font-display font-bold text-ink">Shipping rates have moved</h1>
      <p className="text-sm text-ink/70">
        Shipping is priced state by state in Settings (free inside Tamil Nadu, a charge you set for every other state). Charges for particular products, categories, combos, PIN codes or order values are set in Delivery rules.
      </p>
      <div className="flex flex-wrap gap-3">
        <Link href="/admin/settings" className="inline-block px-4 py-2 bg-gold hover:bg-gold-deep text-ink text-xs font-bold rounded-xl transition-colors">
          Open Settings &gt; Shipping
        </Link>
        <Link href="/admin/delivery/rules" className="inline-block px-4 py-2 border border-line text-ink text-xs font-bold rounded-xl">
          Open Delivery rules
        </Link>
      </div>
    </div>
  );
}
