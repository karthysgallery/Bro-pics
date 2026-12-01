'use client';

import { useState } from 'react';
import type { Product, PublicReview } from '@bro-pics/shared';
import { ReviewForm } from './ReviewForm';
import { RatingStars } from '../ui/RatingStars';
import { StorageImage } from '../ui/StorageImage';
import { ReviewActions } from './ReviewActions';
import { useMediaUrl } from '../../lib/use-media-url';

// review.createdAt arrives as a real Date in some paths and as an
// ISO-8601 string in others (server components that route Firestore data
// through serializeDoc for RSC-boundary safety produce strings) — accept
// either rather than assuming one shape.
function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

/** A customer's review video, from its storage path (same address lookup the review photos use). */
function ReviewVideo({ path }: { path: string }) {
  const url = useMediaUrl(path);
  if (!url) return <span className="block h-48 w-32 animate-pulse rounded-xl bg-tint" />;
  return <video src={url} controls preload="metadata" playsInline className="h-48 max-w-full rounded-xl bg-tint" aria-label="Customer's video of their frame" />;
}

/** Reviews shown at first, and added with each "Show more". */
const PAGE = 6;

function formatDate(date: Date | string): string {
  return toDate(date).toLocaleDateString('en-IN', { year: 'numeric', month: 'short', day: 'numeric' });
}

export function ReviewsSection({ product, reviews }: { product: Product; reviews: PublicReview[] }) {
  // [FE-32] "With photos" filter — real, functioning UI even though no
  // review has any `media` yet (nothing wires a review-photo upload; see
  // this component's own media-rendering below and its doc comment).
  // Filters, never hides, the toggle: it always renders, so the moment an
  // upload path exists and a review actually has photos, this control
  // and the thumbnails below work with no further frontend change.
  const [withPhotosOnly, setWithPhotosOnly] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const [bigPhoto, setBigPhoto] = useState<string | null>(null);
  const hasMedia = (r: PublicReview) => r.media.length > 0 || (r.videos?.length ?? 0) > 0;
  const withPhotosCount = reviews.filter(hasMedia).length;
  const filteredReviews = withPhotosOnly ? reviews.filter(hasMedia) : reviews;
  const sorted = [...filteredReviews].sort((a, b) => toDate(b.createdAt).getTime() - toDate(a.createdAt).getTime());
  const breakdown = [5, 4, 3, 2, 1].map((star) => ({
    star,
    count: reviews.filter((r) => r.rating === star).length,
  }));
  const maxCount = Math.max(1, ...breakdown.map((b) => b.count));
  // From the approved reviews shown here, so the summary always matches the list below it.
  const average = reviews.length ? Math.round((reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length) * 10) / 10 : 0;

  return (
    <section id="reviews" className="mt-12">
      <h2 className="text-xl md:text-2xl font-semibold text-ink mb-4">Reviews</h2>

      {reviews.length === 0 ? (
        <p className="text-sm text-ink/70">No reviews yet — be the first to share yours.</p>
      ) : (
        <>
          <div className="flex items-center gap-3 mb-4">
            <span className="text-4xl font-semibold text-ink">{average.toFixed(1)}</span>
            <span className="flex flex-col">
              <RatingStars rating={average} size={16} />
              <span className="text-sm text-ink/70">
                {reviews.length} review{reviews.length === 1 ? '' : 's'}
              </span>
            </span>
          </div>

          <div className="mb-6 max-w-sm">
            {breakdown.map(({ star, count }) => (
              <div key={star} data-testid="rating-breakdown-row" className="flex items-center gap-2 text-xs mb-1">
                <span className="w-8 inline-flex items-center gap-0.5">
                  {star}
                  <svg width="10" height="10" viewBox="0 0 20 20" fill="currentColor" className="text-amber-500 shrink-0" aria-hidden="true">
                    <path d="M10 1.5l2.6 5.4 5.9.8-4.3 4.2 1 5.9-5.2-2.8-5.2 2.8 1-5.9L1.5 7.7l5.9-.8L10 1.5z" />
                  </svg>
                </span>
                <div className="flex-1 h-1.5 bg-tint rounded-full overflow-hidden">
                  <div className="h-full bg-accent" style={{ width: `${(count / maxCount) * 100}%` }} />
                </div>
                <span className="w-6 text-right">{count}</span>
              </div>
            ))}
          </div>

          {withPhotosCount > 0 && (
            <label className="flex items-center gap-2 text-sm text-ink mb-4">
              <input type="checkbox" checked={withPhotosOnly} onChange={(e) => { setWithPhotosOnly(e.target.checked); setShown(PAGE); }} />
              With photos or videos ({withPhotosCount})
            </label>
          )}

          {sorted.length === 0 ? (
            <p className="text-sm text-ink/70">No reviews with photos yet.</p>
          ) : (
            <>
            <ul className="space-y-4">
              {sorted.slice(0, shown).map((review) => (
                <li key={review.id} className="rounded-2xl border border-line bg-paper p-4">
                  <div className="flex items-center justify-between gap-3">
                    <span className="flex items-center gap-2">
                      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-tint text-sm font-semibold text-ink" aria-hidden="true">
                        {(review.authorName || 'C').charAt(0).toUpperCase()}
                      </span>
                      <span className="text-sm font-semibold text-ink">{review.authorName || 'Customer'}</span>
                      {review.isVerified && <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">Verified purchase</span>}
                    </span>
                    <span className="text-xs text-ink/50">{formatDate(review.createdAt)}</span>
                  </div>
                  <p className="mt-2 flex items-center gap-2">
                    <RatingStars rating={review.rating} size={13} />
                    {review.title && <span data-testid="review-title" className="text-sm font-medium text-ink">{review.title}</span>}
                  </p>
                  <p className="mt-1 text-sm leading-relaxed text-ink/80">{review.body}</p>
                  {review.media.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {review.media.map((path) => (
                        <button key={path} type="button" onClick={() => setBigPhoto(path)} aria-label="Open photo" className="relative h-20 w-20 overflow-hidden rounded-xl bg-tint">
                          <StorageImage path={path} alt="Customer's photo of their frame" fill sizes="80px" className="object-cover" />
                        </button>
                      ))}
                    </div>
                  )}
                  {review.videos && review.videos.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {review.videos.map((path) => (
                        <ReviewVideo key={path} path={path} />
                      ))}
                    </div>
                  )}
                  {review.reply && (
                    <div className="mt-3 rounded-xl bg-tint px-3 py-2 text-sm text-ink/80">
                      <p className="text-xs font-semibold text-ink">Reply from KarthysGallery</p>
                      <p className="mt-0.5">{review.reply.text}</p>
                    </div>
                  )}
                  <ReviewActions reviewId={review.id} helpfulCount={review.helpfulCount ?? 0} />
                </li>
              ))}
            </ul>
            {sorted.length > shown && (
              <button type="button" onClick={() => setShown((n) => n + PAGE)} className="mt-4 inline-flex h-10 items-center rounded-full border border-line px-5 text-sm font-semibold text-ink hover:border-ink">
                Show more reviews ({sorted.length - shown} more)
              </button>
            )}
            {bigPhoto && (
              <div role="dialog" aria-label="Customer photo" className="fixed inset-0 z-50 flex items-center justify-center bg-ink/80 p-4" onClick={() => setBigPhoto(null)}>
                <span className="relative block h-[80vh] w-full max-w-2xl">
                  <StorageImage path={bigPhoto} alt="Customer's photo of their frame" fill sizes="90vw" className="object-contain" />
                </span>
                <button type="button" aria-label="Close" className="absolute right-4 top-4 h-10 w-10 rounded-full bg-paper text-ink">✕</button>
              </div>
            )}
            </>
          )}
        </>
      )}

      <ReviewForm productId={product.id} />
    </section>
  );
}
