'use client';

import { useEffect, useRef, useState } from 'react';
import type { CalendarAddon } from '@bro-pics/shared';
import { useAuth } from '../../../lib/auth-context';

type Box = { x: number; y: number; w: number; h: number };

export const DEFAULT_CALENDAR_ADDON: CalendarAddon = {
  enabled: true,
  included: false,
  price: 9900,
  label: '2027 Daily Calendar',
  heading: 'Make your frame more special: add a 2027 Daily Calendar!',
  description: 'A tear-off daily calendar fixed to your frame by our team, so your frame is also your calendar all year.',
  padImageUrl: '',
  padBox: { x: 0.33, y: 0.72, w: 0.34, h: 0.24 },
  templateId: null,
};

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
}: {
  value: CalendarAddon | null;
  onChange: (next: CalendarAddon | null) => void;
  upload: (file: File, options: { alt?: string; tag?: string }) => Promise<{ url: string }>;
  /** The design or product picture the pad position is shown on. */
  previewImageUrl: string | null;
}) {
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
  const setBox = (patch: Partial<Box>) => {
    const box = { ...(c?.padBox ?? DEFAULT_CALENDAR_ADDON.padBox!), ...patch };
    box.w = Math.min(box.w, 1 - box.x);
    box.h = Math.min(box.h, 1 - box.y);
    set({ padBox: box });
  };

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
                <legend className="text-xs font-semibold text-ink/70">Where the pad sits (% of the design)</legend>
                <div className="grid grid-cols-4 gap-2">
                  {(['x', 'y', 'w', 'h'] as const).map((k) => (
                    <label key={k} className="space-y-0.5">
                      <span className="block text-2xs text-ink/60">{{ x: 'From left', y: 'From top', w: 'Width', h: 'Height' }[k]}</span>
                      <input
                        type="number"
                        min={k === 'w' || k === 'h' ? 2 : 0}
                        max={100}
                        step={0.5}
                        className="h-9 w-full rounded-lg border border-line bg-paper px-2 text-sm"
                        value={pct((c.padBox ?? DEFAULT_CALENDAR_ADDON.padBox!)[k])}
                        onChange={(e) => setBox({ [k]: Math.max(k === 'w' || k === 'h' ? 0.02 : 0, Math.min(1, (Number(e.target.value) || 0) / 100)) })}
                      />
                    </label>
                  ))}
                </div>
              </fieldset>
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
                {c.padImageUrl && c.padBox && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={c.padImageUrl}
                    alt=""
                    className="pointer-events-none absolute"
                    style={{ left: `${c.padBox.x * 100}%`, top: `${c.padBox.y * 100}%`, width: `${c.padBox.w * 100}%`, height: `${c.padBox.h * 100}%` }}
                  />
                )}
              </div>
              <span className="mt-1 block text-2xs text-ink/50">Shown on the product&rsquo;s main picture; the customer sees it on their own design.</span>
            </div>
          </div>
          {problem && <p role="alert" className="text-sm text-alert">{problem}</p>}
        </div>
      )}
    </div>
  );
}
