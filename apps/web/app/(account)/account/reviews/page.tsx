'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { SignedOutNotice } from '../../../../components/account/SignedOutNotice';
import { useAuth } from '../../../../lib/auth-context';
import { Skeleton } from '../../../../components/ui/Skeleton';
import { EmptyState } from '../../../../components/ui/EmptyState';
import { Card } from '../../../../components/ui/Card';
import { RatingStars } from '../../../../components/ui/RatingStars';
import type { Review, ReviewStatus } from '@bro-pics/shared';

function formatCreatedAt(value: unknown): string {
  if (value && typeof value === 'object' && '_seconds' in value) {
    return new Date((value as { _seconds: number })._seconds * 1000).toLocaleDateString('en-IN');
  }
  if (typeof value === 'string' || typeof value === 'number') {
    const d = new Date(value);
    if (!Number.isNaN(d.getTime())) return d.toLocaleDateString('en-IN');
  }
  return '';
}

// Uses the site's own semantic tokens (accent/alert), not raw Tailwind
// greens/reds — tailwind.config.ts's own comment notes the palette
// "carries no red" (alert, a deepened gold, stands in for every danger
// state), unlike OrderStatusTimeline's chip styles, which deliberately use
// plain neutral colours because that one component also renders on
// /app/admin's separate palette. This page never does.
const STATUS_STYLES: Record<ReviewStatus, string> = {
  pending: 'bg-tint text-ink/70',
  approved: 'bg-accent/10 text-accent',
  rejected: 'bg-alert/10 text-alert',
  hidden: 'bg-alert/10 text-alert',
};

const STATUS_LABELS: Record<ReviewStatus, string> = {
  pending: 'Pending review',
  approved: 'Published',
  rejected: 'Not published',
  hidden: 'Taken off the shop',
};

interface PendingReviewItem {
  productId: string;
  title: string;
  orderId: string;
  slug: string;
}

function EditReview({ review, onSaved, onCancel }: { review: Review; onSaved: () => void; onCancel: () => void }) {
  const { user } = useAuth();
  const [rating, setRating] = useState(review.rating);
  const [title, setTitle] = useState(review.title);
  const [text, setText] = useState(review.body);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const save = async () => {
    if (!user) return;
    setSaving(true);
    setProblem(null);
    try {
      const idToken = await user.getIdToken();
      const res = await fetch(`/api/reviews/${review.id}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ rating, title, body: text, authorName: review.authorName ?? '', media: review.media, videos: review.videos ?? [] }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? 'Could not save your review.');
      onSaved();
    } catch (err) {
      setProblem(err instanceof Error ? err.message : 'Could not save your review.');
      setSaving(false);
    }
  };
  return (
    <div className="flex flex-col gap-2">
      <fieldset className="flex gap-1" aria-label="Your rating">
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" aria-label={`${n} star${n > 1 ? 's' : ''}`} aria-pressed={rating === n} onClick={() => setRating(n)} className={`text-xl ${n <= rating ? 'text-gold-deep' : 'text-ink/25'}`}>
            ★
          </button>
        ))}
      </fieldset>
      <input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} placeholder="Headline (optional)" className="h-10 rounded-xl border border-line bg-paper px-3 text-sm" />
      <textarea value={text} maxLength={2000} rows={4} onChange={(e) => setText(e.target.value)} className="rounded-xl border border-line bg-paper px-3 py-2 text-sm" />
      <p className="text-2xs text-ink/55">After you save, your review waits for a quick check before it shows on the shop again.</p>
      {problem && <p role="alert" className="text-sm text-alert">{problem}</p>}
      <div className="flex gap-2">
        <button type="button" disabled={saving || !text.trim()} onClick={save} className="rounded-full bg-gold px-4 py-1.5 text-sm font-semibold text-ink hover:bg-gold-deep disabled:opacity-50">
          {saving ? 'Saving…' : 'Save changes'}
        </button>
        <button type="button" onClick={onCancel} className="rounded-full px-4 py-1.5 text-sm text-ink">Cancel</button>
      </div>
    </div>
  );
}

export default function MyReviewsPage() {
  const { user } = useAuth();
  const [editing, setEditing] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [reviews, setReviews] = useState<Review[] | null>(null);
  const [pendingItems, setPendingItems] = useState<PendingReviewItem[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    (async () => {
      try {
        const idToken = await user.getIdToken();
        const response = await fetch('/api/reviews/mine', {
          headers: { Authorization: `Bearer ${idToken}` },
        });
        if (!response.ok) {
          setError('Could not load your reviews.');
          return;
        }
        const body = await response.json();
        setReviews(body.reviews ?? []);
      } catch {
        // [FE-01] A thrown fetch (offline, DNS) used to leave `reviews` at
        // null and `error` at null forever — an infinite skeleton, same
        // class of bug as the response.ok branch above already handles.
        setError('Could not load your reviews.');
      }
    })();
  }, [user, reloadKey]);

  // [FE-38] "Pending review" prompts — every delivered order's items,
  // minus anything already reviewed. Kept as a separate, best-effort
  // fetch: a failure here shouldn't block the existing "Your reviews"
  // list from loading, so it fails silently (an empty prompt list) rather
  // than sharing `error` with the fetch above.
  useEffect(() => {
    if (!user) return;
    (async () => {
      try {
        const idToken = await user.getIdToken();
        const response = await fetch('/api/reviews/pending', {
          headers: { Authorization: `Bearer ${idToken}` },
        });
        if (!response.ok) return;
        const body = await response.json();
        setPendingItems(body.pending ?? []);
      } catch {
        // Best-effort — see comment above.
      }
    })();
  }, [user]);

  if (!user) return <SignedOutNotice action="see your reviews" />;

  return (
    <main className="mx-auto w-full max-w-2xl px-4 md:px-6 py-8 flex flex-col gap-4">
      <Link href="/account" className="text-sm text-accent/60 hover:text-accent-dark w-fit">
        ← Back to account
      </Link>
      <h1 className="text-2xl font-semibold text-ink">Your reviews</h1>

      {pendingItems.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold text-ink">Pending reviews</h2>
          <ul className="flex flex-col gap-3">
            {pendingItems.map((item) => (
              <Card key={item.productId} as="li" className="flex items-center justify-between gap-3">
                <span className="text-sm text-ink">{item.title}</span>
                <Link
                  href={`/product/${item.slug}#reviews`}
                  className="rounded-full bg-gold text-ink px-3.5 py-1.5 text-sm font-semibold hover:bg-gold-deep transition-colors whitespace-nowrap"
                >
                  Write a review
                </Link>
              </Card>
            ))}
          </ul>
        </section>
      )}

      {error && <p className="text-sm text-alert">{error}</p>}

      {reviews === null && !error ? (
        <div className="flex flex-col gap-3" role="status" aria-label="Loading">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
        </div>
      ) : reviews && reviews.length === 0 ? (
        <EmptyState title="No reviews yet" message="Reviews you write for products you've ordered will show up here." />
      ) : (
        <ul className="flex flex-col gap-3">
          {reviews?.map((review) => (
            <Card as="li" key={review.id} className="flex flex-col gap-1">
              <div className="flex items-center justify-between gap-3">
                <span className="font-medium text-ink">{review.title}</span>
                <span className={`text-2xs font-semibold px-2 py-0.5 rounded-full ${STATUS_STYLES[review.status]}`}>
                  {STATUS_LABELS[review.status]}
                </span>
              </div>
              {editing === review.id ? (
                <EditReview review={review} onCancel={() => setEditing(null)} onSaved={() => { setEditing(null); setReloadKey((k) => k + 1); }} />
              ) : (
                <>
                  <RatingStars rating={review.rating} size={14} />
                  <p className="text-sm text-ink/70">{review.body}</p>
                  {review.reply && (
                    <p className="mt-1 rounded-xl bg-tint px-3 py-2 text-xs text-ink/80">
                      <span className="font-semibold">Reply from KarthysGallery: </span>
                      {review.reply.text}
                    </p>
                  )}
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-2xs text-ink/50">
                      {formatCreatedAt(review.createdAt)}
                      {review.editedAt && ' · edited'}
                    </span>
                    {(review.status === 'pending' || review.status === 'approved') && (
                      <button type="button" onClick={() => setEditing(review.id)} className="text-xs font-semibold text-accent underline">
                        Edit
                      </button>
                    )}
                  </div>
                </>
              )}
            </Card>
          ))}
        </ul>
      )}
    </main>
  );
}
