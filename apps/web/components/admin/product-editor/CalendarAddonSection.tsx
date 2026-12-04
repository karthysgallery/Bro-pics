'use client';

import { useEffect, useRef, useState } from 'react';
import { calendarPadBox, type CalendarAddon } from '@bro-pics/shared';
import { useAuth } from '../../../lib/auth-context';

export const DEFAULT_CALENDAR_ADDON: CalendarAddon = {
  enabled: true,
  included: false,
  price: 0,
  label: '2027 Daily Calendar',
  heading: 'Make your frame more special: add a 2027 Daily Calendar!',
  description: 'A tear-off daily calendar fixed to your frame by our team, so your frame is also your calendar all year.',
  padImageUrl: '',
  padBox: { x: 0.33, y: 0.72, w: 0.34, h: 0.24 },
  templateId: null,
  padSizeIn: { w: 4, h: 3.5 },
  padCenterX: 0.5,
  padCenterY: null,
  padBottomIn: 0.25,
  sizes: [],
  templatesBySize: {},
};

/** "12x18 in" -> { width: 12, height: 18 }. */
function sizeIn(label: string): { width: number; height: number } | null {
  const m = label.match(/(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)/i);
  return m ? { width: Number(m[1]), height: Number(m[2]) } : null;
}

const pct = (n: number) => Math.round(n * 1000) / 10;

/**
 * Product editor: the daily calendar the workshop fixes to the frame. The owner sets it on or off, the extra price
 * (or "included"), the wording customers see, the pad's picture and where it sits on the design (seen live on the
 * product's own picture), and optionally a different design printed when the calendar is chosen.
 */
export function CalendarAddonSection({
  value,
  onChange,
  upload,
  previewImageUrl,
  sizeLabels = [],
}: {
  value: CalendarAddon | null;
  /** The product's frame sizes as customers see them ("12x18 in"...). */
  sizeLabels?: string[];
  onChange: (next: CalendarAddon | null) => void;
  upload: (file: File, options: { alt?: string; tag?: string }) => Promise<{ url: string }>;
  /** The design or product picture the pad position is shown on. */
  previewImageUrl: string | null;
}) {
  const [previewSize, setPreviewSize] = useState<string>('');
  const { user } = useAuth();
  const [templates, setTemplates] = useState<Array<{ id: string; name: string }>>([]);
  const [uploading, setUploading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const c = value;

  useEffect(() => {
    if (!c || !user) return;
    void (async () => {
      try {
        const token = await user.getIdToken();
        const res = await fetch('/api/admin/personalization-templates', { headers: { Authorization: `Bearer ${token}` } });
        const body = (await res.json().catch(() => ({}))) as { templates?: Array<{ id: string; name: string }> };
        setTemplates((body.templates ?? []).map((t) => ({ id: t.id, name: t.name })));
      } catch {
        /* the list stays empty; the current choice is still shown */
      }
    })();
  }, [c, user]);

  const set = (patch: Partial<CalendarAddon>) => c && onChange({ ...c, ...patch });


  const uploadPad = async (file: File) => {
    setUploading(true);
    setProblem(null);
    try {
      const img = await upload(file, { alt: `${c?.label ?? 'Calendar'} pad`, tag: 'calendar-pad' });
      set({ padImageUrl: img.url });
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'Upload failed');
    } finally {
      setUploading(false);
    }
  };

  const field = 'h-10 w-full rounded-xl border border-line bg-paper px-3 text-sm';
  const shownBox = c ? calendarPadBox(c, sizeIn(previewSize || sizeLabels[0] || '')) : null;
  return (
    <div className="mt-4 min-w-0 rounded-2xl border border-line p-4" data-testid="calendar-addon-section">
      <label className="flex items-start gap-3">
        <input type="checkbox" className="mt-1 h-4 w-4 accent-[#1a1a1a]" checked={Boolean(c?.enabled)} onChange={(e) => onChange(e.target.checked ? { ...(c ?? DEFAULT_CALENDAR_ADDON), enabled: true } : c ? { ...c, enabled: false } : null)} />
        <span>
          <strong className="block text-sm text-ink">📅 Daily calendar with this frame</strong>
          <span className="text-xs text-ink/60">A tear-off daily calendar your team fixes to the frame. Customers choose &ldquo;frame only&rdquo; or &ldquo;frame + calendar&rdquo; (or it comes with every frame). The workshop sees &ldquo;Attach daily calendar&rdquo; on the order.</span>
        </span>
      </label>

      {c?.enabled && (
        <div className="mt-4 space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="text-xs font-semibold text-ink/70">Name</span>
              <input className={field} maxLength={60} value={c.label} onChange={(e) => set({ label: e.target.value })} placeholder="2027 Daily Calendar" />
            </label>
            <div className="space-y-1">
              <span className="block text-xs font-semibold text-ink/70">Price</span>
              <label className="flex items-center gap-2 text-sm text-ink">
                <input type="checkbox" checked={c.included} onChange={(e) => set({ included: e.target.checked })} />
                Included in every frame (no choice, no extra)
              </label>
              {!c.included && (
                <div className="relative">
                  <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-ink/50">₹</span>
                  <input
                    className={`${field} pl-7`}
                    inputMode="decimal"
                    value={String(c.price / 100)}
                    onChange={(e) => set({ price: Math.max(0, Math.min(100_000, Math.round((Number(e.target.value.replace(/[^\d.]/g, '')) || 0) * 100))) })}
                    aria-label="Calendar extra price in rupees"
                  />
                </div>
              )}
            </div>
          </div>
          <label className="block space-y-1">
            <span className="text-xs font-semibold text-ink/70">Heading customers see</span>
            <input className={field} maxLength={100} value={c.heading} onChange={(e) => set({ heading: e.target.value })} />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-semibold text-ink/70">Short description</span>
            <textarea className="w-full rounded-xl border border-line bg-paper px-3 py-2 text-sm" rows={2} maxLength={300} value={c.description} onChange={(e) => set({ description: e.target.value })} />
          </label>

          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_14rem]">
            <div className="min-w-0 space-y-3">
              <div className="space-y-1">
                <span className="block text-xs font-semibold text-ink/70">Calendar pad picture</span>
                <div className="flex items-center gap-3">
                  {c.padImageUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={c.padImageUrl} alt="Calendar pad" className="h-16 w-16 rounded-lg border border-line object-cover" />
                  )}
                  <button type="button" disabled={uploading} onClick={() => fileRef.current?.click()} className="h-9 rounded-full border border-line px-4 text-xs font-semibold text-ink disabled:opacity-50">
                    {uploading ? 'Uploading…' : c.padImageUrl ? 'Replace picture' : 'Upload picture'}
                  </button>
                  <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => e.target.files?.[0] && void uploadPad(e.target.files[0])} />
                </div>
                <span className="text-2xs text-ink/50">Shown to customers on their design where the pad will be fixed. It is never printed.</span>
              </div>
              <fieldset className="space-y-1">
                <legend className="text-xs font-semibold text-ink/70">Calendar size and place</legend>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <label className="space-y-0.5">
                    <span className="block text-2xs text-ink/60">Width (inches)</span>
                    <input type="number" min={0.5} max={40} step={0.1} className="h-9 w-full rounded-lg border border-line bg-paper px-2 text-sm" value={c.padSizeIn?.w ?? 4} onChange={(e) => set({ padSizeIn: { w: Math.max(0.5, Number(e.target.value) || 0.5), h: c.padSizeIn?.h ?? 3.5 } })} />
                  </label>
                  <label className="space-y-0.5">
                    <span className="block text-2xs text-ink/60">Height (inches)</span>
                    <input type="number" min={0.5} max={40} step={0.1} className="h-9 w-full rounded-lg border border-line bg-paper px-2 text-sm" value={c.padSizeIn?.h ?? 3.5} onChange={(e) => set({ padSizeIn: { w: c.padSizeIn?.w ?? 4, h: Math.max(0.5, Number(e.target.value) || 0.5) } })} />
                  </label>
                  <label className="space-y-0.5">
                    <span className="block text-2xs text-ink/60">Centre from left (%)</span>
                    <input type="number" min={0} max={100} step={0.5} className="h-9 w-full rounded-lg border border-line bg-paper px-2 text-sm" value={pct(c.padCenterX)} onChange={(e) => set({ padCenterX: Math.max(0, Math.min(1, (Number(e.target.value) || 0) / 100)) })} />
                  </label>
                  {c.padBottomIn !== null ? (
                    <label className="space-y-0.5">
                      <span className="block text-2xs text-ink/60">Gap below it (inches)</span>
                      <input type="number" min={0} max={40} step={0.05} className="h-9 w-full rounded-lg border border-line bg-paper px-2 text-sm" value={c.padBottomIn} onChange={(e) => set({ padBottomIn: Math.max(0, Number(e.target.value) || 0) })} />
                    </label>
                  ) : (
                    <label className="space-y-0.5">
                      <span className="block text-2xs text-ink/60">Centre from top (%)</span>
                      <input type="number" min={0} max={100} step={0.5} className="h-9 w-full rounded-lg border border-line bg-paper px-2 text-sm" value={pct(c.padCenterY ?? 0.5)} onChange={(e) => set({ padCenterY: Math.max(0, Math.min(1, (Number(e.target.value) || 0) / 100)) })} />
                    </label>
                  )}
                </div>
                <label className="flex items-center gap-2 text-2xs text-ink/70">
                  <input type="checkbox" checked={c.padBottomIn !== null} onChange={(e) => set(e.target.checked ? { padBottomIn: 0.25, padCenterY: null } : { padBottomIn: null, padCenterY: 0.85 })} />
                  Measure from the bottom edge (keeps the same gap on every frame size)
                </label>
              </fieldset>
              {sizeLabels.length > 0 && (
                <fieldset className="space-y-1">
                  <legend className="text-xs font-semibold text-ink/70">Frame sizes that offer the calendar</legend>
                  <div className="flex flex-wrap gap-x-4 gap-y-1">
                    {sizeLabels.map((label) => (
                      <label key={label} className="flex items-center gap-1.5 text-sm text-ink">
                        <input
                          type="checkbox"
                          checked={c.sizes.length === 0 || c.sizes.includes(label)}
                          onChange={(e) => {
                            const current = c.sizes.length === 0 ? sizeLabels : c.sizes;
                            const next = e.target.checked ? [...new Set([...current, label])] : current.filter((x) => x !== label);
                            set({ sizes: next.length === sizeLabels.length ? [] : next });
                          }}
                        />
                        {label}
                      </label>
                    ))}
                  </div>
                  <span className="text-2xs text-ink/50">Untick a size where the calendar does not fit.</span>
                </fieldset>
              )}
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-ink/70">Design printed with the calendar (optional)</span>
                <select className={`${field} min-w-0 max-w-full truncate`} value={c.templateId ?? ''} onChange={(e) => set({ templateId: e.target.value || null })}>
                  <option value="">Same design as without the calendar</option>
                  {c.templateId && !templates.some((t) => t.id === c.templateId) && <option value={c.templateId}>{c.templateId}</option>}
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
                <span className="text-2xs text-ink/50">Choose a design with a space left for the calendar (make it in Collage Templates). It must be published and the same shape as this product&rsquo;s sizes.</span>
              </label>
              {sizeLabels.filter((l) => c.sizes.length === 0 || c.sizes.includes(l)).length > 1 && (
                <details className="rounded-xl border border-line p-2">
                  <summary className="cursor-pointer text-xs font-semibold text-ink/70">A different design for each size (optional)</summary>
                  <div className="mt-2 space-y-2">
                    {sizeLabels
                      .filter((l) => c.sizes.length === 0 || c.sizes.includes(l))
                      .map((label) => (
                        <label key={label} className="flex items-center gap-2 text-xs text-ink">
                          <span className="w-20 shrink-0">{label}</span>
                          <select
                            className={`${field} min-w-0 max-w-full truncate`}
                            value={c.templatesBySize[label] ?? ''}
                            onChange={(e) => {
                              const next = { ...c.templatesBySize };
                              if (e.target.value) next[label] = e.target.value;
                              else delete next[label];
                              set({ templatesBySize: next });
                            }}
                          >
                            <option value="">Same as above</option>
                            {c.templatesBySize[label] && !templates.some((t) => t.id === c.templatesBySize[label]) && <option value={c.templatesBySize[label]}>{c.templatesBySize[label]}</option>}
                            {templates.map((t) => (
                              <option key={t.id} value={t.id}>
                                {t.name}
                              </option>
                            ))}
                          </select>
                        </label>
                      ))}
                  </div>
                </details>
              )}

            </div>
            <div>
              <span className="mb-1 block text-xs font-semibold text-ink/70">Preview</span>
              <div className="relative overflow-hidden rounded-lg border border-line bg-field">
                {previewImageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={previewImageUrl} alt="Product design" className="block w-full" />
                ) : (
                  <div className="aspect-[2/3] w-full" />
                )}
                {c.padImageUrl && shownBox && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={c.padImageUrl}
                    alt=""
                    className="pointer-events-none absolute"
                    style={{ left: `${shownBox.x * 100}%`, top: `${shownBox.y * 100}%`, width: `${shownBox.w * 100}%`, height: `${shownBox.h * 100}%` }}
                  />
                )}
              </div>
              {sizeLabels.length > 0 && (
                <select className="mt-1 h-8 w-full rounded-lg border border-line bg-paper px-2 text-2xs" value={previewSize || sizeLabels[0]} onChange={(e) => setPreviewSize(e.target.value)} aria-label="Preview size">
                  {sizeLabels.map((l) => (
                    <option key={l} value={l}>
                      Preview on {l}
                    </option>
                  ))}
                </select>
              )}
              <span className="mt-1 block text-2xs text-ink/50">Shown on the product&rsquo;s main picture; the customer sees it on their own design.</span>
            </div>
          </div>
          {problem && <p role="alert" className="text-sm text-alert">{problem}</p>}
        </div>
      )}
    </div>
  );
}
