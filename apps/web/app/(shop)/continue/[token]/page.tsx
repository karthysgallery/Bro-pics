'use client';

import { use, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from '../../../../lib/auth-context';

interface Saved {
  items: Array<{ title: string; qty: number }>;
  moreItems: number;
  value: number;
  paymentFailed: boolean;
}

/** The token moves out of the address bar into this tab's storage, so no later page (sign-in, tracking) ever sees it. */
const TOKEN_KEY = 'kg_continue_token';
const SAVED_PATH = '/continue/saved';

const formatINR = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;

/**
 * Opened from a WhatsApp reminder. Shows what was saved; the customer signs in (as usual, with their WhatsApp number)
 * and the items go back into their own cart. The link never signs anyone in and shows no personal details.
 */
export default function ContinueOrderPage({ params }: { params: Promise<{ token: string }> }) {
  const { token: fromUrl } = use(params);
  const [token, setToken] = useState<string | null>(null);
  const { user, loading } = useAuth();
  const router = useRouter();
  const [saved, setSaved] = useState<Saved | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);

  useEffect(() => {
    if (fromUrl === 'saved') {
      let stored: string | null = null;
      try {
        stored = sessionStorage.getItem(TOKEN_KEY);
      } catch {
        /* storage blocked */
      }
      if (stored) setToken(stored);
      else setProblem('Please open the link from your WhatsApp message again.');
      return;
    }
    try {
      sessionStorage.setItem(TOKEN_KEY, fromUrl);
      // Through the router (a raw history.replaceState is undone by Next's own first render). The page then
      // re-renders as /continue/saved and reads the token back from storage.
      router.replace(SAVED_PATH, { scroll: false });
      return;
    } catch {
      /* storage blocked: after signing in, the customer opens the WhatsApp link again (still never in a tracked address) */
    }
    setToken(fromUrl);
  }, [fromUrl, router]);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    fetch(`/api/recovery/${encodeURIComponent(token)}`, { cache: 'no-store' })
      .then(async (res) => {
        const body = (await res.json().catch(() => ({}))) as Partial<Saved> & { ok?: boolean; message?: string };
        if (cancelled) return;
        if (!res.ok || !body.ok) {
          setProblem(body.message ?? 'This link is not valid.');
          try {
            sessionStorage.removeItem(TOKEN_KEY); // a dead link is not kept in the browser
          } catch {
            /* nothing to clean */
          }
        }
        else setSaved(body as Saved);
      })
      .catch(() => !cancelled && setProblem('Could not open this link. Check your connection and try again.'));
    return () => {
      cancelled = true;
    };
  }, [token]);

  const restore = async () => {
    if (!user || !token) return;
    setRestoring(true);
    setProblem(null);
    try {
      const idToken = await user.getIdToken();
      const res = await fetch(`/api/recovery/${encodeURIComponent(token)}`, { method: 'POST', headers: { Authorization: `Bearer ${idToken}` } });
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; goTo?: string; message?: string };
      if (!res.ok || !body.ok) throw new Error(body.message ?? 'Could not restore your order.');
      try {
        sessionStorage.removeItem(TOKEN_KEY);
      } catch {
        /* nothing to clean */
      }
      router.replace(body.goTo === '/checkout' ? '/checkout' : '/cart');
    } catch (err) {
      setProblem(err instanceof Error ? err.message : 'Could not restore your order.');
      setRestoring(false);
    }
  };

  // The sign-in page is tracked, so its address must not carry the token: it comes back to /continue/saved.
  const signInHref = `/signin?redirect=${encodeURIComponent(SAVED_PATH)}`;

  return (
    <main className="mx-auto max-w-lg px-4 py-10 md:py-16">
      <h1 className="font-display text-2xl font-bold text-ink">{saved?.paymentFailed ? 'Try your payment again' : 'Continue your order'}</h1>

      {problem && !saved && (
        <div className="mt-6 space-y-4">
          <p className="rounded-xl bg-tint px-4 py-3 text-sm text-ink">{problem}</p>
          <Link href="/" className="inline-flex h-11 items-center rounded-full bg-ink px-6 text-sm font-semibold text-paper">
            Go to the shop
          </Link>
        </div>
      )}

      {!problem && !saved && <div className="mt-6 h-32 animate-pulse rounded-2xl bg-field" />}

      {saved && (
        <div className="mt-6 space-y-5">
          <p className="text-sm text-ink/70">
            {saved.paymentFailed ? 'Your payment did not go through and no money was taken for this order. Your design is saved.' : 'Your photos and design are saved.'}
          </p>
          <ul className="divide-y divide-line rounded-2xl border border-line bg-paper">
            {saved.items.map((item, i) => (
              <li key={i} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                <span className="text-ink">{item.title}</span>
                <span className="shrink-0 text-ink/60">× {item.qty}</span>
              </li>
            ))}
            {saved.moreItems > 0 && <li className="px-4 py-3 text-sm text-ink/60">+ {saved.moreItems} more</li>}
          </ul>
          <p className="text-xs text-ink/55">Saved value {formatINR(saved.value)}. Prices and offers are checked again at checkout.</p>

          {problem && <p role="alert" className="text-sm text-alert">{problem}</p>}

          {loading ? null : user ? (
            <button type="button" onClick={restore} disabled={restoring} className="inline-flex h-12 w-full items-center justify-center rounded-full bg-gold text-sm font-semibold text-ink hover:bg-gold-deep disabled:opacity-50">
              {restoring ? 'Opening your cart…' : saved.paymentFailed ? 'Try payment again' : 'Continue to my cart'}
            </button>
          ) : (
            <div className="space-y-2">
              <Link href={signInHref} className="inline-flex h-12 w-full items-center justify-center rounded-full bg-gold text-sm font-semibold text-ink hover:bg-gold-deep">
                Sign in to continue
              </Link>
              <p className="text-center text-2xs text-ink/55">Sign in with the WhatsApp number this reminder came to.</p>
            </div>
          )}
        </div>
      )}
    </main>
  );
}
