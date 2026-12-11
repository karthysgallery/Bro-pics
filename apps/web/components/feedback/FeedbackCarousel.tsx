'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { PublicFeedback } from '../../lib/customer-feedback';
import { Section } from '../ui/Section';

interface FeedbackCarouselProps {
  items: PublicFeedback[];
  title: string;
  subtitle: string;
  /** For the heading's id (two carousels never share a page today, but ids must stay unique). */
  id: string;
  tone?: 'field' | 'paper' | 'tint';
  /** Inside a page that already sets the width (the product page): a plain bordered section, no band of its own. */
  inline?: boolean;
}

const src = (item: PublicFeedback, w: number) => `${item.imageUrl}&w=${w}`;

/**
 * Real WhatsApp messages from customers, uploaded and approved in Admin. A swipeable row: one screenshot with the
 * next peeking in on phones, three or four on wider screens, arrows on desktop and dots everywhere. Tapping a
 * screenshot opens it full size so the message is easy to read. A picture that fails to load (for example it was
 * just hidden in Admin while this page was cached) removes its own card; with no cards left the section disappears.
 */
export function FeedbackCarousel({ items, title, subtitle, id, tone = 'paper', inline = false }: FeedbackCarouselProps) {
  const [broken, setBroken] = useState<Set<string>>(() => new Set());
  const shown = items.filter((i) => !broken.has(i.id));
  const rail = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState<number | null>(null);

  // Arrows and dots only when the row is wider than the screen (two screenshots on a desktop need neither).
  const [edges, setEdges] = useState({ overflow: false, atStart: true, atEnd: true });

  const onScroll = useCallback(() => {
    const el = rail.current;
    if (!el) return;
    const first = el.firstElementChild as HTMLElement | null;
    if (!first) return;
    const step = first.offsetWidth + parseFloat(getComputedStyle(el).columnGap || '0');
    const max = el.scrollWidth - el.clientWidth;
    // At the far end the last card is fully in view: mark it active even if it never reaches the left edge.
    const index = el.scrollLeft >= max - 2 && max > 0 ? shown.length - 1 : Math.round(el.scrollLeft / Math.max(1, step));
    setActive(Math.min(shown.length - 1, Math.max(0, index)));
    setEdges({ overflow: max > 2, atStart: el.scrollLeft <= 2, atEnd: el.scrollLeft >= max - 2 });
  }, [shown.length]);

  useEffect(() => {
    onScroll();
    window.addEventListener('resize', onScroll);
    return () => window.removeEventListener('resize', onScroll);
  }, [onScroll]);

  const scrollToIndex = (index: number) => {
    const el = rail.current;
    const card = el?.children[index] as HTMLElement | undefined;
    if (el && card) el.scrollTo({ left: card.offsetLeft - el.offsetLeft, behavior: 'smooth' });
  };
  const page = (dir: 1 | -1) => {
    const el = rail.current;
    if (el) el.scrollBy({ left: dir * el.clientWidth * 0.9, behavior: 'smooth' });
  };

  if (shown.length === 0) return null;
  const headingId = `${id}-heading`;

  // A plain function (not a component defined here), so React keeps the same elements and the scroll position.
  const wrap = (children: ReactNode) =>
    inline ? <section className="border-t border-line py-10 sm:py-14">{children}</section> : <Section tone={tone}>{children}</Section>;

  return wrap(
    <>
      <div className="flex flex-col gap-6" role="region" aria-roledescription="carousel" aria-labelledby={headingId}>
        <div className="flex items-end justify-between gap-4">
          <div className="max-w-xl">
            <h2 id={headingId} className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-ink">
              {title} <span aria-hidden="true">❤️</span>
            </h2>
            <p className="mt-2 text-[15px] leading-relaxed text-ink/65">{subtitle}</p>
          </div>
          {edges.overflow && (
            <div className="hidden md:flex shrink-0 gap-2">
              <ArrowButton dir={-1} label="Previous messages" disabled={edges.atStart} onClick={() => page(-1)} />
              <ArrowButton dir={1} label="Next messages" disabled={edges.atEnd} onClick={() => page(1)} />
            </div>
          )}
        </div>

        <div
          ref={rail}
          onScroll={onScroll}
          className="rail -mx-4 flex snap-x snap-mandatory scroll-px-4 gap-4 overflow-x-auto px-4 pb-1 md:mx-0 md:px-0 md:gap-5"
        >
          {shown.map((item, index) => (
            <figure
              key={item.id}
              className="group relative w-[78%] shrink-0 snap-start sm:w-[44%] md:w-[calc((100%-2.5rem)/3)] lg:w-[calc((100%-3.75rem)/4)]"
              aria-roledescription="slide"
              aria-label={`${index + 1} of ${shown.length}`}
            >
              <button
                type="button"
                onClick={() => setOpen(index)}
                className="block w-full overflow-hidden rounded-card border border-line bg-[#efe7dc] shadow-sm transition-shadow hover:shadow-md focus-visible:outline-2"
                aria-label={`Open ${item.alt} full size`}
              >
                <span className="block aspect-[9/16] w-full">
                  {/* eslint-disable-next-line @next/next/no-img-element -- served by our own short-cache route; next/image would keep its own long-lived copy */}
                  <img
                    src={src(item, 800)}
                    srcSet={`${src(item, 480)} 480w, ${src(item, 800)} 800w, ${src(item, 1200)} 1200w`}
                    sizes="(min-width: 1024px) 300px, (min-width: 768px) 33vw, (min-width: 640px) 44vw, 78vw"
                    width={item.width}
                    height={item.height}
                    alt={item.alt}
                    loading="lazy"
                    decoding="async"
                    onError={() => setBroken((s) => new Set(s).add(item.id))}
                    className="h-full w-full object-contain object-top"
                  />
                </span>
              </button>
              {item.customerName && <figcaption className="mt-2 text-center text-[13px] font-medium text-ink/60">{item.customerName}</figcaption>}
            </figure>
          ))}
        </div>

        {/* Fixed-height row so the page below doesn't jump when the dots appear after loading. */}
        {shown.length > 1 && (
          <div className="flex h-6 justify-center gap-1.5" aria-label="Choose a message">
            {edges.overflow && shown.map((item, index) => (
              <button
                key={item.id}
                type="button"
                onClick={() => scrollToIndex(index)}
                aria-label={`Show message ${index + 1}`}
                aria-current={index === active ? 'true' : undefined}
                className="flex h-6 w-6 items-center justify-center"
              >
                <span className={`block h-1.5 rounded-full transition-all ${index === active ? 'w-5 bg-accent' : 'w-1.5 bg-ink/20'}`} />
              </button>
            ))}
          </div>
        )}
      </div>

      {open !== null && shown[open] && (
        <Lightbox items={shown} index={open} onIndex={setOpen} onClose={() => setOpen(null)} />
      )}
    </>
  );
}

function ArrowButton({ dir, label, disabled, onClick }: { dir: 1 | -1; label: string; disabled: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className="flex h-10 w-10 items-center justify-center rounded-full border border-line bg-paper text-ink transition-colors hover:border-accent disabled:opacity-35"
    >
      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
        <path d={dir === 1 ? 'M9 6l6 6-6 6' : 'M15 6l-6 6 6 6'} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );
}

function Lightbox({ items, index, onIndex, onClose }: { items: PublicFeedback[]; index: number; onIndex: (i: number) => void; onClose: () => void }) {
  const item = items[index]!;
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    close.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight' && index < items.length - 1) onIndex(index + 1);
      if (e.key === 'ArrowLeft' && index > 0) onIndex(index - 1);
    };
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
    };
  }, [index, items.length, onClose, onIndex]);

  return (
    <div role="dialog" aria-modal="true" aria-label={item.alt} className="fixed inset-0 z-[60] flex items-center justify-center bg-ink/85 p-4" onClick={onClose}>
      <div className="relative max-h-full" onClick={(e) => e.stopPropagation()}>
        {/* eslint-disable-next-line @next/next/no-img-element -- see the carousel above */}
        <img src={src(item, 1600)} alt={item.alt} width={item.width} height={item.height} className="max-h-[86vh] w-auto max-w-[92vw] rounded-xl object-contain" />
        <div className="mt-3 flex items-center justify-between gap-3 text-paper">
          <button type="button" onClick={() => onIndex(index - 1)} disabled={index === 0} className="rounded-full border border-paper/30 px-4 py-2 text-sm disabled:opacity-30">
            Previous
          </button>
          <span className="text-sm text-paper/70">{index + 1} / {items.length}</span>
          <button type="button" onClick={() => onIndex(index + 1)} disabled={index === items.length - 1} className="rounded-full border border-paper/30 px-4 py-2 text-sm disabled:opacity-30">
            Next
          </button>
        </div>
        <button ref={close} type="button" onClick={onClose} aria-label="Close" className="absolute -top-3 -right-3 flex h-9 w-9 items-center justify-center rounded-full bg-paper text-ink shadow-lg">
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
          </svg>
        </button>
      </div>
    </div>
  );
}
