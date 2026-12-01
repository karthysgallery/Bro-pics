'use client';

import { useState } from 'react';
import { useAuth } from '../../lib/auth-context';
import { REVIEW_PHOTO_MAX_BYTES, REVIEW_PHOTO_MAX_COUNT, REVIEW_VIDEO_MAX_BYTES, REVIEW_VIDEO_MAX_COUNT } from '../../lib/review-photos';

interface PickedPhoto {
  key: string;
  file: File;
  previewUrl: string;
  /** Storage path once uploaded. */
  path?: string;
  uploading?: boolean;
  error?: string;
}

const STAR_WORDS = ['', 'Poor', 'Fair', 'Good', 'Very good', 'Excellent'];

/**
 * Write a review: stars, the name to show, an optional title, the review, and up to five photos of the frame.
 * Photos upload as soon as they are picked (server re-encodes them, strips location data); the review goes to the
 * team for approval and shows on the product once approved.
 */
export function ReviewForm({ productId }: { productId: string }) {
  const { user, loading } = useAuth();
  const [open, setOpen] = useState(false);
  const [rating, setRating] = useState(0);
  const [name, setName] = useState('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [photos, setPhotos] = useState<PickedPhoto[]>([]);
  const [videos, setVideos] = useState<Array<{ key: string; name: string; path?: string; uploading?: boolean; error?: string }>>([]);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  if (loading) return null;

  if (!user) {
    return (
      <p className="mt-6 text-sm text-ink/70">
        <a href={`/signin?redirect=${encodeURIComponent(typeof window !== 'undefined' ? window.location.pathname + '#reviews' : '/')}`} className="font-semibold text-ink underline underline-offset-2">
          Sign in
        </a>{' '}
        to write a review and share photos of your frame.
      </p>
    );
  }

  if (submitted) {
    return <p className="mt-6 rounded-xl bg-tint px-4 py-3 text-sm text-ink">Thank you! Your review is with our team and will appear here once it is approved.</p>;
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="mt-6 inline-flex h-11 items-center rounded-full border border-ink px-5 text-sm font-semibold text-ink hover:bg-ink hover:text-paper">
        Write a review
      </button>
    );
  }

  const uploading = photos.some((p) => p.uploading) || videos.some((v) => v.uploading);

  const addVideo = async (file: File) => {
    if (videos.length >= REVIEW_VIDEO_MAX_COUNT || !user) return;
    const key = crypto.randomUUID();
    if (file.size > REVIEW_VIDEO_MAX_BYTES) {
      setVideos((prev) => [...prev, { key, name: file.name, error: `Too large (limit ${REVIEW_VIDEO_MAX_BYTES / (1024 * 1024)} MB). Try a shorter clip.` }]);
      return;
    }
    setVideos((prev) => [...prev, { key, name: file.name, uploading: true }]);
    try {
      const idToken = await user.getIdToken();
      const form = new FormData();
      form.append('file', file);
      const res = await fetch('/api/reviews/videos', { method: 'POST', headers: { Authorization: `Bearer ${idToken}` }, body: form });
      const data = (await res.json().catch(() => ({}))) as { path?: string; error?: string };
      setVideos((prev) => prev.map((v) => (v.key === key ? { ...v, uploading: false, ...(res.ok && data.path ? { path: data.path } : { error: data.error ?? 'Could not upload this video.' }) } : v)));
    } catch {
      setVideos((prev) => prev.map((v) => (v.key === key ? { ...v, uploading: false, error: 'Could not upload this video. Check your connection.' } : v)));
    }
  };
  const trimmedBody = body.trim();

  const uploadOne = async (photo: PickedPhoto) => {
    try {
      const idToken = await user.getIdToken();
      const form = new FormData();
      form.append('file', photo.file);
      const res = await fetch('/api/reviews/photos', { method: 'POST', headers: { Authorization: `Bearer ${idToken}` }, body: form });
      const data = (await res.json().catch(() => ({}))) as { path?: string; error?: string };
      setPhotos((prev) => prev.map((p) => (p.key === photo.key ? { ...p, uploading: false, ...(res.ok && data.path ? { path: data.path } : { error: data.error ?? 'Could not upload this photo.' }) } : p)));
    } catch {
      setPhotos((prev) => prev.map((p) => (p.key === photo.key ? { ...p, uploading: false, error: 'Could not upload this photo. Check your connection.' } : p)));
    }
  };

  const addFiles = (files: File[]) => {
    setError(null);
    const room = REVIEW_PHOTO_MAX_COUNT - photos.length;
    const notPhotos = files.filter((f) => f.type && !f.type.startsWith('image/'));
    const tooBig = files.filter((f) => f.size > REVIEW_PHOTO_MAX_BYTES);
    const usable = files.filter((f) => (!f.type || f.type.startsWith('image/')) && f.size <= REVIEW_PHOTO_MAX_BYTES);
    const taken = usable.slice(0, Math.max(0, room));
    const notes: string[] = [];
    if (usable.length > taken.length) notes.push(`Up to ${REVIEW_PHOTO_MAX_COUNT} photos: ${usable.length - taken.length} not added.`);
    if (tooBig.length) notes.push(`${tooBig.length} photo${tooBig.length === 1 ? ' is' : 's are'} over ${REVIEW_PHOTO_MAX_BYTES / (1024 * 1024)} MB.`);
    if (notPhotos.length) notes.push('Only photos can be added.');
    if (notes.length) setError(notes.join(' '));
    const picked = taken.map((file) => ({ key: crypto.randomUUID(), file, previewUrl: URL.createObjectURL(file), uploading: true }));
    setPhotos((prev) => [...prev, ...picked]);
    picked.forEach((p) => void uploadOne(p));
  };

  const removePhoto = (key: string) => setPhotos((prev) => prev.filter((p) => p.key !== key));

  const handleSubmit = async () => {
    if (isSubmitting || uploading) return;
    if (rating < 1) return setError('Choose a star rating.');
    if (!trimmedBody) return setError('Write a few words about your frame.');
    setIsSubmitting(true);
    setError(null);
    try {
      const idToken = await user.getIdToken();
      const response = await fetch('/api/reviews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({
          productId,
          rating,
          authorName: name.trim(),
          title: title.trim(),
          body: trimmedBody,
          media: photos.filter((p) => p.path).map((p) => p.path),
          videos: videos.filter((v) => v.path).map((v) => v.path),
        }),
      });
      if (response.status === 409) return setError("You've already reviewed this product. Thank you!");
      if (!response.ok) {
        const data = (await response.json().catch(() => ({}))) as { error?: string };
        return setError(data.error ?? 'Could not send your review. Please try again.');
      }
      setSubmitted(true);
    } catch {
      setError('Could not send your review. Check your connection and try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const field = 'w-full rounded-xl border border-line bg-paper px-3 py-2.5 text-sm text-ink focus:border-ink focus:outline-none';

  return (
    <div className="mt-6 max-w-xl space-y-4 rounded-2xl border border-line bg-paper p-4 md:p-5">
      <h3 className="font-display text-lg font-semibold text-ink">Write a review</h3>

      <fieldset>
        <legend className="mb-1.5 text-sm font-medium text-ink">Your rating</legend>
        <div className="flex items-center gap-1" role="radiogroup" aria-label="Star rating">
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={rating === n}
              aria-label={`${n} star${n > 1 ? 's' : ''}`}
              onClick={() => setRating(n)}
              className="p-0.5"
            >
              <svg width="30" height="30" viewBox="0 0 20 20" className={n <= rating ? 'text-amber-500' : 'text-ink/20'} fill="currentColor" aria-hidden="true">
                <path d="M10 1.5l2.6 5.4 5.9.8-4.3 4.2 1 5.9-5.2-2.8-5.2 2.8 1-5.9L1.5 7.7l5.9-.8L10 1.5z" />
              </svg>
            </button>
          ))}
          <span className="ml-2 text-sm text-ink/70">{STAR_WORDS[rating]}</span>
        </div>
      </fieldset>

      <label className="block space-y-1">
        <span className="text-sm font-medium text-ink">Your name</span>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="Shown with your review, e.g. Priya" className={field} />
      </label>

      <label className="block space-y-1">
        <span className="text-sm font-medium text-ink">
          Title <span className="font-normal text-ink/50">(optional)</span>
        </span>
        <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} className={field} />
      </label>

      <label className="block space-y-1">
        <span className="text-sm font-medium text-ink">Your review</span>
        <textarea value={body} onChange={(e) => setBody(e.target.value)} maxLength={2000} rows={4} placeholder="How did the frame turn out? Print, packing, delivery…" className={field} />
      </label>

      <div className="space-y-2">
        <span className="block text-sm font-medium text-ink">
          Photos of your frame <span className="font-normal text-ink/50">(optional, up to {REVIEW_PHOTO_MAX_COUNT})</span>
        </span>
        <div className="flex flex-wrap gap-2">
          {photos.map((p) => (
            <div key={p.key} className="relative h-20 w-20 overflow-hidden rounded-xl border border-line bg-tint">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.previewUrl} alt="" className={`h-full w-full object-cover ${p.uploading ? 'opacity-50' : ''}`} />
              {p.uploading && <span className="absolute inset-x-0 bottom-0 h-1 animate-pulse bg-gold" aria-label="Uploading" />}
              {p.error && <span className="absolute inset-0 flex items-center justify-center bg-alert/70 px-1 text-center text-[10px] font-semibold text-white">{p.error}</span>}
              <button type="button" onClick={() => removePhoto(p.key)} aria-label="Remove photo" className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-ink/70 text-xs text-paper">
                ✕
              </button>
            </div>
          ))}
          {photos.length < REVIEW_PHOTO_MAX_COUNT && (
            <label className="flex h-20 w-20 cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-ink/30 text-ink/60 hover:border-ink">
              <span className="text-2xl leading-none">+</span>
              <span className="text-[11px]">Add photo</span>
              <input
                type="file"
                accept="image/*"
                multiple
                hidden
                onChange={(e) => {
                  addFiles(Array.from(e.target.files ?? []));
                  e.target.value = '';
                }}
              />
            </label>
          )}
        </div>
      </div>

      <div className="space-y-2">
        <span className="block text-sm font-medium text-ink">
          Video <span className="font-normal text-ink/50">(optional, up to {REVIEW_VIDEO_MAX_COUNT}, {REVIEW_VIDEO_MAX_BYTES / (1024 * 1024)} MB each)</span>
        </span>
        {videos.map((v) => (
          <div key={v.key} className="flex items-center justify-between gap-3 rounded-xl border border-line px-3 py-2 text-xs">
            <span className="truncate text-ink">{v.name}</span>
            <span className={v.error ? 'text-alert' : 'text-ink/60'}>{v.uploading ? 'Uploading…' : v.error ?? 'Added'}</span>
            <button type="button" onClick={() => setVideos((prev) => prev.filter((x) => x.key !== v.key))} aria-label="Remove video" className="text-ink/60">
              ✕
            </button>
          </div>
        ))}
        {videos.length < REVIEW_VIDEO_MAX_COUNT && (
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-dashed border-ink/30 px-4 py-2 text-xs text-ink/70 hover:border-ink">
            + Add a video
            <input
              type="file"
              accept="video/mp4,video/quicktime,video/webm"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void addVideo(f);
                e.target.value = '';
              }}
            />
          </label>
        )}
      </div>

      {error && <p role="alert" className="text-sm text-alert">{error}</p>}

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={handleSubmit}
          disabled={isSubmitting || uploading}
          className="inline-flex h-11 items-center rounded-full bg-ink px-6 text-sm font-semibold text-paper disabled:opacity-50"
        >
          {isSubmitting ? 'Sending…' : uploading ? 'Uploading…' : 'Submit review'}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="text-sm text-ink/60 hover:text-ink">
          Cancel
        </button>
      </div>
      <p className="text-xs text-ink/50">Reviews are checked by our team before they appear. Photos are shown with your review.</p>
    </div>
  );
}
