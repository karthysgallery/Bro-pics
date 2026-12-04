'use client';

import { formatPaise } from '../../lib/format-price';

/**
 * "You're saving big!": the order's real saving, from the server's quote (reference prices set in Admin against what
 * is charged, plus the discount). Never a modal: a calm card by the order summary that updates with the cart and the
 * code. Hidden when there is nothing saved. A small pop when the amount changes, skipped for reduced motion.
 */
export function SavingsCard({ totalSavings, itemCount }: { totalSavings: number; itemCount: number }) {
  if (totalSavings <= 0) return null;
  return (
    <div
      key={totalSavings}
      className="mb-4 flex items-center gap-3 rounded-2xl border border-[#1f9d55]/35 bg-[#1f9d55]/[0.07] px-4 py-3 motion-safe:animate-[savings-pop_420ms_ease-out]"
      data-testid="savings-card"
      role="status"
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#1f9d55] text-white" aria-hidden="true">
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.2">
          <path d="M20 12v8H4v-8M2 7h20v5H2zM12 22V7M12 7H7.5a2.5 2.5 0 110-5C11 2 12 7 12 7zM12 7h4.5a2.5 2.5 0 100-5C13 2 12 7 12 7z" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
      <div className="min-w-0">
        <p className="text-2xs font-bold uppercase tracking-wide text-[#1f9d55]">You&apos;re saving big!</p>
        <p className="font-display text-lg font-bold leading-tight text-ink">
          You saved <span className="text-[#1f9d55]">{formatPaise(totalSavings)}</span> on this order
        </p>
        <p className="text-2xs text-ink/60">Great choice! You got {itemCount === 1 ? 'this frame' : 'these frames'} at a special price.</p>
      </div>
      <style>{'@keyframes savings-pop{0%{transform:scale(.96);opacity:.6}60%{transform:scale(1.015);opacity:1}100%{transform:scale(1)}}'}</style>
    </div>
  );
}
