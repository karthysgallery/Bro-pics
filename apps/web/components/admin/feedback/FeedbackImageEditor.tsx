'use client';

import { useEffect, useRef, useState } from 'react';
import { FEEDBACK_PRIVACY_CHECKLIST } from '../../../lib/customer-feedback';

interface FeedbackImageEditorProps {
  /** The screenshot to edit: a freshly chosen file, or the stored picture fetched for staff. */
  source: Blob;
  onDone: (edited: Blob) => void;
  onCancel: () => void;
}

type Tool = 'hide' | 'crop';
interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Longest side the editor works at: plenty for a phone screenshot, light on memory. */
const WORK_MAX_SIDE = 2400;

/**
 * Crop the screenshot and cover personal details with solid boxes (not blur, which can be undone). Every change is
 * painted into the picture itself, so only the edited picture is uploaded and stored; the original never leaves the
 * browser. Undo steps back one change at a time.
 */
export function FeedbackImageEditor({ source, onDone, onCancel }: FeedbackImageEditorProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [history, setHistory] = useState<HTMLCanvasElement[]>([]);
  const [tool, setTool] = useState<Tool>('hide');
  const [fill, setFill] = useState<'#000000' | '#ffffff'>('#000000');
  const [drag, setDrag] = useState<{ start: { x: number; y: number }; box: Box } | null>(null);
  const [cropBox, setCropBox] = useState<Box | null>(null);
  const [error, setError] = useState<string | null>(null);
  const current = history[history.length - 1] ?? null;

  // Load the picture into the first history step.
  useEffect(() => {
    let alive = true;
    const url = URL.createObjectURL(source);
    const img = new Image();
    img.onload = () => {
      if (!alive) return;
      const scale = Math.min(1, WORK_MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * scale);
      c.height = Math.round(img.naturalHeight * scale);
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#ffffff'; // see-through PNG areas become white, not black, in the JPEG export
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      setHistory([c]);
      URL.revokeObjectURL(url);
    };
    img.onerror = () => {
      setError('This picture could not be opened. Try a JPG, PNG or WebP screenshot.');
      URL.revokeObjectURL(url);
    };
    img.src = url;
    return () => {
      alive = false;
    };
  }, [source]);

  // Draw the current step, plus the box being dragged or the crop outline.
  useEffect(() => {
    const c = canvas.current;
    if (!c || !current) return;
    c.width = current.width;
    c.height = current.height;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(current, 0, 0);
    const box = drag?.box ?? (tool === 'crop' ? cropBox : null);
    if (!box) return;
    const line = Math.max(2, Math.round(c.width / 300));
    if (tool === 'hide') {
      ctx.fillStyle = fill;
      ctx.fillRect(box.x, box.y, box.w, box.h);
      ctx.strokeStyle = '#d4a017';
      ctx.lineWidth = line;
      ctx.strokeRect(box.x, box.y, box.w, box.h);
    } else {
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      ctx.fillRect(0, 0, c.width, box.y);
      ctx.fillRect(0, box.y + box.h, c.width, c.height - box.y - box.h);
      ctx.fillRect(0, box.y, box.x, box.h);
      ctx.fillRect(box.x + box.w, box.y, c.width - box.x - box.w, box.h);
      ctx.setLineDash([line * 4, line * 3]);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = line;
      ctx.strokeRect(box.x, box.y, box.w, box.h);
    }
  }, [current, drag, cropBox, tool, fill]);

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const c = e.currentTarget;
    return {
      x: Math.max(0, Math.min(c.width, ((e.clientX - r.left) / r.width) * c.width)),
      y: Math.max(0, Math.min(c.height, ((e.clientY - r.top) / r.height) * c.height)),
    };
  };
  const boxFrom = (a: { x: number; y: number }, b: { x: number; y: number }): Box => ({
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    w: Math.abs(a.x - b.x),
    h: Math.abs(a.y - b.y),
  });

  const push = (paint: (ctx: CanvasRenderingContext2D, next: HTMLCanvasElement) => void, size?: { w: number; h: number }) => {
    if (!current) return;
    const next = document.createElement('canvas');
    next.width = size?.w ?? current.width;
    next.height = size?.h ?? current.height;
    paint(next.getContext('2d')!, next);
    setHistory((h) => [...h, next]);
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = point(e);
    setDrag({ start: p, box: { x: p.x, y: p.y, w: 0, h: 0 } });
  };
  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drag) return;
    setDrag({ start: drag.start, box: boxFrom(drag.start, point(e)) });
  };
  const onPointerUp = () => {
    if (!drag) return;
    const box = drag.box;
    setDrag(null);
    if (box.w < 4 || box.h < 4) return;
    if (tool === 'hide') {
      push((ctx) => {
        ctx.drawImage(current!, 0, 0);
        ctx.fillStyle = fill;
        ctx.fillRect(box.x, box.y, box.w, box.h);
      });
    } else {
      setCropBox(box);
    }
  };

  const applyCrop = () => {
    if (!cropBox || !current) return;
    const b = { x: Math.round(cropBox.x), y: Math.round(cropBox.y), w: Math.round(cropBox.w), h: Math.round(cropBox.h) };
    push((ctx) => ctx.drawImage(current, b.x, b.y, b.w, b.h, 0, 0, b.w, b.h), { w: b.w, h: b.h });
    setCropBox(null);
    setTool('hide');
  };

  const undo = () => {
    setCropBox(null);
    setHistory((h) => (h.length > 1 ? h.slice(0, -1) : h));
  };

  const done = () => {
    if (!current) return;
    current.toBlob((blob) => (blob ? onDone(blob) : setError('The edited picture could not be saved. Try again.')), 'image/jpeg', 0.92);
  };

  return (
    <div className="space-y-3 text-xs">
      <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-900">
        <p className="font-bold">Hide personal details before this goes on the website</p>
        <p className="mt-1">Drag over anything private to cover it with a solid box. Check for:</p>
        <ul className="mt-1 list-disc space-y-0.5 pl-5">
          {FEEDBACK_PRIVACY_CHECKLIST.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-lg border border-line p-0.5" role="group" aria-label="Tool">
          {(['hide', 'crop'] as const).map((t) => (
            <button
              key={t}
              type="button"
              aria-pressed={tool === t}
              onClick={() => {
                setTool(t);
                setCropBox(null);
              }}
              className={`rounded-md px-3 py-1.5 font-semibold ${tool === t ? 'bg-ink text-paper' : 'text-ink/70 hover:bg-field'}`}
            >
              {t === 'hide' ? 'Hide details' : 'Crop'}
            </button>
          ))}
        </div>
        {tool === 'hide' && (
          <div className="inline-flex items-center gap-1.5" role="group" aria-label="Box colour">
            <span className="text-ink/60">Box:</span>
            {(['#000000', '#ffffff'] as const).map((c) => (
              <button
                key={c}
                type="button"
                aria-label={c === '#000000' ? 'Black box' : 'White box'}
                aria-pressed={fill === c}
                onClick={() => setFill(c)}
                className={`h-6 w-6 rounded border ${fill === c ? 'ring-2 ring-gold' : ''}`}
                style={{ background: c }}
              />
            ))}
          </div>
        )}
        {tool === 'crop' && (
          <button type="button" onClick={applyCrop} disabled={!cropBox} className="rounded-lg bg-gold px-3 py-1.5 font-bold text-ink disabled:opacity-40">
            Apply crop
          </button>
        )}
        <button type="button" onClick={undo} disabled={history.length <= 1 && !cropBox} className="rounded-lg border border-line px-3 py-1.5 font-semibold disabled:opacity-40">
          Undo
        </button>
        <span className="text-ink/50">{tool === 'hide' ? 'Drag over a phone number, name or photo.' : 'Drag around the part to keep, then Apply crop.'}</span>
      </div>

      {error ? (
        <p className="rounded-lg border border-alert/40 bg-alert/5 p-3 text-alert">{error}</p>
      ) : (
        <div className="flex justify-center rounded-xl border border-line bg-field p-2">
          <canvas
            ref={canvas}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={() => setDrag(null)}
            data-testid="feedback-editor-canvas"
            className="max-h-[60vh] w-auto max-w-full cursor-crosshair touch-none select-none"
            style={{ aspectRatio: current ? `${current.width} / ${current.height}` : undefined }}
          />
        </div>
      )}

      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="rounded-xl border border-line px-4 py-2 font-semibold hover:bg-field">
          Cancel
        </button>
        <button type="button" onClick={done} disabled={!current} className="rounded-xl bg-gold px-5 py-2 font-bold text-ink hover:bg-gold-deep disabled:opacity-50">
          Use this picture
        </button>
      </div>
    </div>
  );
}
