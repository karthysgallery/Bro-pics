'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useOptionalAuth } from '../../lib/auth-context';
import { trackMeta } from '../../lib/meta-pixel';
import type { OfferPopupResponse } from '../../app/api/offers/popup/route';

type Popup = NonNullable<OfferPopupResponse['popup']>;

/** Remembered per browser: when the popup was last seen, for which code (a new code shows again). */
const SEEN_KEY = 'kg_offer_popup_seen';
/** The code the visitor copied, so checkout can fill it in for them. */
export const OFFER_CODE_KEY = 'kg_offer_code';

/** Pages where an interruption would get in the way of finishing something. */
const SKIP = [/^\/checkout/, /^\/cart/, /^\/orders/, /^\/account/, /^\/continue/];

function seenRecently(code: string, hours: number): boolean {
  try {
    const raw = window.localStorage.getItem(SEEN_KEY);
    if (!raw) return false;
    const seen = JSON.parse(raw) as { code?: string; at?: number };
    return seen.code === code && typeof seen.at === 'number' && Date.now() - seen.at < hours * 3_600_000;
  } catch {
    return false;
  }
}

/** Copy for browsers that refuse the clipboard API (older phones, in-app browsers such as Instagram's). */
function legacyCopy(text: string): boolean {
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

function markSeen(code: string) {
  try {
    window.localStorage.setItem(SEEN_KEY, JSON.stringify({ code, at: Date.now() }));
  } catch {
    // Private mode: the popup may show again, nothing breaks.
  }
}

/**
 * The welcome offer, shown once on whichever page a visitor lands (an ad's product link, a search result, the home
 * page). The server decides whether there is one and for whom: its coupon must really work, and a customer who
 * cannot use it is never shown it. Closing or copying counts as seen; it comes back only after the admin's hours.
 */
export function OfferPopup() {
  const pathname = usePathname() ?? '/';
  const auth = useOptionalAuth();
  const user = auth?.user ?? null;
  const authLoading = auth ? auth.loading : false;
  const [popup, setPopup] = useState<Popup | null>(null);
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);
  const asked = useRef(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const onProductPage = pathname.startsWith('/product/');

  useEffect(() => {
    if (asked.current || authLoading || SKIP.some((re) => re.test(pathname))) return;
    asked.current = true;
    let timer: number | undefined;
    let cancelled = false;
    void (async () => {
      try {
        const token = user ? await user.getIdToken() : null;
        const res = await fetch('/api/offers/popup', { method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {}, cache: 'no-store' });
        if (!res.ok) return;
        const body = (await res.json()) as OfferPopupResponse;
        const p = body.popup;
        if (cancelled || !p || seenRecently(p.code, p.frequencyHours)) return;
        setPopup(p);
        timer = window.setTimeout(() => {
          setOpen(true);
          markSeen(p.code);
          trackMeta('OfferPopupView', { coupon: p.code, page: pathname });
        }, p.delaySeconds * 1000);
      } catch {
        // The popup is optional.
      }
    })();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [pathname, user, authLoading]);

  useEffect(() => {
    if (!open) return;
    dialogRef.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close('escape');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!popup || !open) return null;

  function close(how: string) {
    setOpen(false);
    trackMeta('OfferPopupDismiss', { coupon: popup!.code, how });
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(popup.code);
      setCopied('yes');
    } catch {
      setCopied(legacyCopy(popup.code) ? 'yes' : 'no');
    }
    try {
      window.localStorage.setItem(OFFER_CODE_KEY, popup.code);
    } catch {
      // ignore
    }
    trackMeta('OfferCouponCopied', { coupon: popup.code, page: pathname });
  };

  const cta = () => {
    trackMeta('OfferPopupCTA', { coupon: popup.code, page: pathname });
    setOpen(false);
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-ink/55 p-3 sm:items-center" onClick={() => close('backdrop')} data-testid="offer-popup">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="offer-popup-title"
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-[420px] overflow-hidden rounded-3xl border border-gold/60 bg-paper shadow-2xl"
      >
        <button
          type="button"
          onClick={() => close('button')}
          aria-label="Close offer"
          className="absolute right-3 top-3 z-10 flex h-9 w-9 items-center justify-center rounded-full bg-white/15 text-white transition-colors hover:bg-white/25"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
        <div className="bg-burgundy px-6 pb-5 pt-6 text-center text-white">
          <p id="offer-popup-title" className="font-display text-[26px] font-bold leading-tight">{popup.headline}</p>
          <p className="mt-2 font-display text-[30px] font-extrabold leading-none tracking-tight text-gold sm:text-[34px]" data-testid="offer-popup-headline">{popup.offerHeadline}</p>
          {popup.message && <p className="mx-auto mt-3 max-w-[30ch] text-sm leading-relaxed text-white/85">{popup.message}</p>}
        </div>
        <div className="px-6 pb-6 pt-5">
          <p className="text-center text-2xs font-semibold text-ink/60">Your coupon code</p>
          <div className="mt-1.5 flex items-stretch gap-2">
            <span className="flex flex-1 items-center justify-center rounded-xl border-2 border-dashed border-burgundy/50 bg-field font-mono text-lg font-bold tracking-[0.12em] text-burgundy" data-testid="offer-popup-code">
              {popup.code}
            </span>
            <button
              type="button"
              data-autofocus
              onClick={copy}
              className="h-12 rounded-xl bg-burgundy px-4 text-sm font-bold text-white transition-colors hover:bg-burgundy-deep"
              data-testid="offer-popup-copy"
            >
              {copied === 'yes' ? 'Copied' : 'Copy coupon'}
            </button>
          </div>
          <p className="mt-1.5 min-h-[1rem] text-center text-2xs text-ink/60" aria-live="polite">
            {copied === 'yes' ? 'Copied. Paste it at checkout.' : copied === 'no' ? `Type ${popup.code} at checkout.` : 'Enter it at checkout.'}
          </p>
          <ul className="mt-3 space-y-1 rounded-xl bg-tint/70 px-3.5 py-2.5 text-xs leading-relaxed text-ink/75" data-testid="offer-popup-terms">
            {popup.terms.map((t) => (
              <li key={t} className="flex gap-2">
                <span aria-hidden="true" className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-gold-deep" />
                <span>{t}</span>
              </li>
            ))}
          </ul>
          {onProductPage ? (
            <button type="button" onClick={cta} className="mt-4 h-11 w-full rounded-full border border-ink text-sm font-semibold text-ink transition-colors hover:bg-ink hover:text-paper">
              Continue to this frame
            </button>
          ) : (
            <Link href={popup.ctaHref} onClick={cta} className="mt-4 flex h-11 w-full items-center justify-center rounded-full border border-ink text-sm font-semibold text-ink transition-colors hover:bg-ink hover:text-paper">
              {popup.ctaLabel}
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
