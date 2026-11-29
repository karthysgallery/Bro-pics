'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '../../../lib/auth-context';
import { useToast } from '../../../components/ui/Toast';
import { discountPercent, QUICK_PRICE_MAX } from '../../../lib/catalogue/quick-prices';

interface SizeRow {
  id: string;
  sizeLabel: string;
  frame: string;
  price: number;
  mrp: number;
}
interface ProductRow {
  id: string;
  title: string;
  status: string;
  image: string;
  variants: SizeRow[];
}
/** What the admin is typing, in rupees (strings so a half-typed number is fine). */
type Draft = Record<string, { price: string; mrp: string }>;

const rupees = (paise: number) => String(paise / 100);
const toPaise = (value: string) => Math.round((Number(value.replace(/[^\d.]/g, '')) || 0) * 100);
const formatINR = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

/**
 * Prices, the simple way: every product with its sizes; type the selling price and the original price (MRP) and
 * press Save. "Show a discount" off makes the MRP equal to the price (no strike-through, no % off). Changes reach the
 * shop within a minute; orders already placed keep their own price.
 */
export default function AdminPricesPage() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [products, setProducts] = useState<ProductRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>({});
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const token = await user.getIdToken();
      const res = await fetch('/api/admin/prices', { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) throw new Error();
      setProducts(((await res.json()) as { products: ProductRow[] }).products);
    } catch {
      showToast('Could not load the prices. Reload the page.', 'error');
    } finally {
      setLoading(false);
    }
  }, [user, showToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? products.filter((p) => p.title.toLowerCase().includes(q)) : products;
  }, [products, search]);

  const startEdit = (p: ProductRow) => {
    setEditing(p.id);
    setDraft(Object.fromEntries(p.variants.map((v) => [v.id, { price: rupees(v.price), mrp: rupees(v.mrp) }])));
  };

  const problems = (p: ProductRow): string[] => {
    const out: string[] = [];
    for (const v of p.variants) {
      const d = draft[v.id];
      if (!d) continue;
      const price = toPaise(d.price);
      const mrp = toPaise(d.mrp);
      if (price < 100) out.push(`${v.sizeLabel}: enter a selling price.`);
      else if (price > QUICK_PRICE_MAX || mrp > QUICK_PRICE_MAX) out.push(`${v.sizeLabel}: that price is too large.`);
      else if (mrp < price) out.push(`${v.sizeLabel}: the original price (MRP) cannot be lower than the selling price.`);
    }
    return out;
  };

  const save = async (p: ProductRow) => {
    if (!user || saving) return;
    const issues = problems(p);
    if (issues.length) {
      showToast(issues[0], 'error');
      return;
    }
    setSaving(true);
    try {
      const token = await user.getIdToken();
      const variants = p.variants.map((v) => ({ id: v.id, price: toPaise(draft[v.id].price), mrp: toPaise(draft[v.id].mrp) }));
      const res = await fetch('/api/admin/prices', {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId: p.id, variants }),
      });
      const body = (await res.json().catch(() => ({}))) as { saved?: number; error?: { message?: string } | string };
      if (!res.ok) throw new Error(typeof body.error === 'string' ? body.error : body.error?.message ?? 'Could not save the prices.');
      setProducts((list) => list.map((x) => (x.id === p.id ? { ...x, variants: x.variants.map((v) => ({ ...v, ...variants.find((n) => n.id === v.id)! })) } : x)));
      setEditing(null);
      showToast(body.saved ? `Prices saved for ${p.title}. The shop shows them within a minute.` : 'No prices changed.', 'success');
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Could not save the prices.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const field = 'w-24 rounded-lg border border-line bg-paper px-2 py-1.5 text-right text-sm text-ink focus:border-ink focus:outline-none';

  return (
    <div className="mx-auto max-w-5xl space-y-5 p-6 md:p-8">
      <div className="flex flex-col gap-3 border-b border-line pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-xl font-bold text-ink md:text-2xl">Prices</h1>
          <p className="text-xs text-ink/60">
            Change any product&apos;s size prices here and press Save. The original price (MRP) shows crossed out with the % off; make it the same as the selling price for no discount. Orders already placed keep their price. Combo prices are set in{' '}
            <Link href="/admin/combos" className="underline">
              Combo offers
            </Link>
            .
          </p>
        </div>
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search products…" className="w-full rounded-xl border border-line bg-paper px-3 py-2 text-sm sm:w-64" />
      </div>

      {loading ? (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-24 animate-pulse rounded-2xl bg-field" />
          ))}
        </div>
      ) : shown.length === 0 ? (
        <p className="rounded-2xl border border-line p-8 text-center text-sm text-ink/60">No products found.</p>
      ) : (
        <ul className="space-y-3">
          {shown.map((p) => {
            const isEditing = editing === p.id;
            const issues = isEditing ? problems(p) : [];
            return (
              <li key={p.id} className="rounded-2xl border border-line bg-paper p-4">
                <div className="flex items-center gap-3">
                  {p.image ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={p.image} alt="" className="h-12 w-12 shrink-0 rounded-lg object-cover" />
                  ) : (
                    <span className="h-12 w-12 shrink-0 rounded-lg bg-tint" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-ink">{p.title}</p>
                    <p className="text-2xs text-ink/50">{p.status === 'published' ? 'On the shop' : 'Draft (not on the shop)'}</p>
                  </div>
                  {!isEditing ? (
                    <button type="button" onClick={() => startEdit(p)} disabled={editing !== null} className="rounded-full border border-ink px-4 py-1.5 text-xs font-semibold text-ink hover:bg-ink hover:text-paper disabled:opacity-40">
                      Edit prices
                    </button>
                  ) : (
                    <span className="flex gap-2">
                      <button type="button" onClick={() => setEditing(null)} disabled={saving} className="rounded-full px-3 py-1.5 text-xs font-semibold text-ink/60 hover:text-ink">
                        Cancel
                      </button>
                      <button type="button" onClick={() => save(p)} disabled={saving || issues.length > 0} className="rounded-full bg-ink px-4 py-1.5 text-xs font-semibold text-paper disabled:opacity-40">
                        {saving ? 'Saving…' : 'Save'}
                      </button>
                    </span>
                  )}
                </div>

                <table className="mt-3 w-full text-left text-sm">
                  <thead className="text-2xs text-ink/50">
                    <tr>
                      <th className="py-1 font-semibold">Size</th>
                      <th className="py-1 text-right font-semibold">Original price (MRP)</th>
                      <th className="py-1 text-right font-semibold">Selling price</th>
                      <th className="py-1 text-right font-semibold">Customer sees</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {p.variants.map((v) => {
                      const d = draft[v.id];
                      const price = isEditing && d ? toPaise(d.price) : v.price;
                      const mrp = isEditing && d ? toPaise(d.mrp) : v.mrp;
                      const off = discountPercent(price, mrp);
                      return (
                        <tr key={v.id}>
                          <td className="py-2">
                            <span className="font-medium text-ink">{v.sizeLabel}</span>
                            {v.frame && <span className="block text-2xs text-ink/50">{v.frame}</span>}
                          </td>
                          <td className="py-2 text-right">
                            {isEditing && d ? (
                              <span className="inline-flex items-center gap-1">
                                ₹<input aria-label={`${v.sizeLabel} original price`} inputMode="decimal" className={field} value={d.mrp} onChange={(e) => setDraft((x) => ({ ...x, [v.id]: { ...x[v.id], mrp: e.target.value } }))} />
                              </span>
                            ) : (
                              <span className="text-ink/70">{formatINR(v.mrp)}</span>
                            )}
                          </td>
                          <td className="py-2 text-right">
                            {isEditing && d ? (
                              <span className="inline-flex items-center gap-1">
                                ₹<input aria-label={`${v.sizeLabel} selling price`} inputMode="decimal" className={field} value={d.price} onChange={(e) => setDraft((x) => ({ ...x, [v.id]: { ...x[v.id], price: e.target.value } }))} />
                              </span>
                            ) : (
                              <span className="font-semibold text-ink">{formatINR(v.price)}</span>
                            )}
                          </td>
                          <td className="py-2 text-right text-xs">
                            <span className="font-semibold text-ink">{formatINR(price)}</span>
                            {off > 0 ? (
                              <>
                                {' '}
                                <s className="text-ink/45">{formatINR(mrp)}</s> <span className="font-semibold text-emerald-700">{off}% off</span>
                              </>
                            ) : (
                              <span className="text-ink/45"> (no discount)</span>
                            )}
                            {isEditing && d && (
                              <label className="mt-1 flex items-center justify-end gap-1 text-2xs text-ink/60">
                                <input
                                  type="checkbox"
                                  checked={toPaise(d.mrp) > toPaise(d.price)}
                                  onChange={(e) =>
                                    setDraft((x) => ({ ...x, [v.id]: { ...x[v.id], mrp: e.target.checked ? rupees(Math.round((toPaise(x[v.id].price) * 1.6) / 100) * 100) : x[v.id].price } }))
                                  }
                                />
                                Show a discount
                              </label>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {issues.length > 0 && <p role="alert" className="mt-2 text-xs text-alert">{issues[0]}</p>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
