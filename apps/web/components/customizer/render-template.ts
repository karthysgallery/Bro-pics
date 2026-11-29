import { TEMPLATE_TEXT_WIDTH_SHARE, fitTemplateText, repeatPhotosIntoEmpty,
  FONT_MAP,
  calendarLayout,
  chosenCalendarDate,
  estimateTextWidth,
  fitTextToZone,
  fontKeyFromCssVar,
  parseSpotifyLink,
  slotAspectRatio,
  slotBoxPx,
  visibleRegion,
  type AssetRef,
  type PersonalizationState,
  type PersonalizationTemplate,
  type PhotoSlot,
  type SlotPhoto,
  type TextSlot,
  type CalendarSlot,
} from '@bro-pics/shared';

/**
 * Draws a v2 template + the customer's state onto a 2D canvas, following the
 * same rules as the print renderer (services/print-render/src/render-template.ts):
 * the layer stack bottom→top, each photo cropped to `visibleRegion`, rotated
 * in 90° steps, shaped by the slot (rounded/ellipse/polygon/mask) and then
 * tilted with the slot; text sized and wrapped with the print renderer's own
 * width estimate at the same 400px-based font sizes. What the customer sees is
 * what gets printed.
 */

export interface RenderInput {
  template: PersonalizationTemplate;
  state: PersonalizationState;
  /** Target canvas size in pixels (same aspect ratio as the template canvas). */
  width: number;
  height: number;
  getImage: (src: string) => CanvasImageSource | undefined;
  assetSrc: (ref: AssetRef) => string | null;
  /** Where a slot's photo is drawn from (a blob: URL), or null while it is not available yet. */
  photoSrc: (slotId: string, photo: SlotPhoto) => string | null;
  /** True when a photo could not be loaded at all (shown as such instead of "Loading"). */
  photoUnavailable?: (photo: SlotPhoto) => boolean;
  /** Canvas font-family for a stored font key. */
  fontFamily: (fontKey: string) => string;
  /** 'editor' draws empty-slot placeholders, text hints and the selection outline; 'export' draws only the design. */
  mode: 'editor' | 'export';
  /** Show preview-only layers (a physical frame that is not printed). */
  includeUnprinted: boolean;
  activeSlotId?: string | null;
  /**
   * An example picture for an empty photo space (editor mode only): shown until the customer adds their own, with a
   * small "+" mark. It is never part of the customer's design: an export (print, cart preview) leaves the space empty.
   */
  sampleFor?: (slotId: string) => { image: CanvasImageSource & { width?: number; height?: number; naturalWidth?: number; naturalHeight?: number }; key: string } | undefined;
  /** Reused offscreen slot images between frames, so a drag only redraws the slot being moved. */
  slotCache?: Map<string, { key: string; canvas: HTMLCanvasElement }>;
  createCanvas?: (width: number, height: number) => HTMLCanvasElement;
}

export interface RenderResult {
  /** Images the design needs that were not loaded, so they could not be drawn. */
  missing: string[];
}

export type Matrix2D = [a: number, b: number, c: number, d: number, e: number, f: number];

const PLACEHOLDER_FILL = '#ece6dd';
const PLACEHOLDER_INK = 'rgba(43,36,32,0.55)';
const SELECTION = '#c9861a';

function defaultCreateCanvas(width: number, height: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  return c;
}

/**
 * Affine matrix (canvas `setTransform` order) that maps ORIGINAL photo pixels
 * to the slot's own pixels (0,0)-(slotWidthPx, slotWidthPx / aspect): rotate
 * clockwise by `photo.rotation` (the same mapping as `rectToRotatedSpace`),
 * then show exactly `visibleRegion` across the slot.
 */
export function photoToSlotMatrix(
  photo: Pick<SlotPhoto, 'width' | 'height' | 'rotation' | 'transform'>,
  slotAspect: number,
  slotWidthPx: number
): Matrix2D {
  const W = photo.width;
  const H = photo.height;
  // original (x, y) -> rotated (a x + c y + e, b x + d y + f)
  let r: Matrix2D;
  switch (photo.rotation) {
    case 90:
      r = [0, 1, -1, 0, H, 0];
      break;
    case 180:
      r = [-1, 0, 0, -1, W, H];
      break;
    case 270:
      r = [0, -1, 1, 0, 0, W];
      break;
    default:
      r = [1, 0, 0, 1, 0, 0];
  }
  const region = visibleRegion(W, H, photo.rotation, slotAspect, photo.transform);
  const k = slotWidthPx / region.width;
  return [k * r[0], k * r[1], k * r[2], k * r[3], k * (r[4] - region.x), k * (r[5] - region.y)];
}

/** Traces the slot's shape as a path in the box (ox,oy)-(ox+w,oy+h). */
export function traceSlotShape(
  ctx: CanvasRenderingContext2D,
  slot: Pick<PhotoSlot, 'shape' | 'cornerRadius' | 'polygon'>,
  w: number,
  h: number,
  ox = 0,
  oy = 0
): void {
  ctx.beginPath();
  switch (slot.shape) {
    case 'ellipse':
      ctx.ellipse(ox + w / 2, oy + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
      break;
    case 'rounded': {
      const r = Math.min((slot.cornerRadius ?? 0.1) * Math.min(w, h), w / 2, h / 2);
      ctx.moveTo(ox + r, oy);
      ctx.lineTo(ox + w - r, oy);
      ctx.arcTo(ox + w, oy, ox + w, oy + r, r);
      ctx.lineTo(ox + w, oy + h - r);
      ctx.arcTo(ox + w, oy + h, ox + w - r, oy + h, r);
      ctx.lineTo(ox + r, oy + h);
      ctx.arcTo(ox, oy + h, ox, oy + h - r, r);
      ctx.lineTo(ox, oy + r);
      ctx.arcTo(ox, oy, ox + r, oy, r);
      ctx.closePath();
      break;
    }
    case 'polygon':
      if (slot.polygon && slot.polygon.length >= 3) {
        slot.polygon.forEach((p, i) => (i === 0 ? ctx.moveTo(ox + p.x * w, oy + p.y * h) : ctx.lineTo(ox + p.x * w, oy + p.y * h)));
        ctx.closePath();
        break;
      }
      ctx.rect(ox, oy, w, h);
      break;
    default:
      ctx.rect(ox, oy, w, h);
  }
}

/** Black & white, by luminance, in place (canvas filters are not supported in every browser the shop serves). */
function desaturate(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const data = ctx.getImageData(0, 0, w, h);
  const px = data.data;
  for (let i = 0; i < px.length; i += 4) {
    const y = Math.round(0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]);
    px[i] = px[i + 1] = px[i + 2] = y;
  }
  ctx.putImageData(data, 0, 0);
}

/** How many directions the outline is stamped in: enough that a thick edge stays round, not polygonal. */
const OUTLINE_STEPS = 32;

/**
 * Puts a solid border round whatever is drawn on `canvas`, following its transparency (a sticker's white edge round
 * a cut-out person). The photo's silhouette is filled with the colour and stamped all round at the border width (and
 * at half of it, so a thick border has no gaps), then laid UNDER the photo. No canvas blur filter: Safari ignores it.
 * The print renderer draws the same border from the same alpha (services/print-render/src/render-slot.ts).
 */
function drawOutline(ctx: CanvasRenderingContext2D, create: (w: number, h: number) => HTMLCanvasElement, cw: number, ch: number, color: string, widthPx: number): void {
  if (widthPx < 0.5) return;
  const silhouette = create(cw, ch);
  const sctx = silhouette.getContext('2d');
  const ring = create(cw, ch);
  const rctx = ring.getContext('2d');
  if (!sctx || !rctx) return;
  sctx.drawImage(ctx.canvas, 0, 0);
  sctx.globalCompositeOperation = 'source-in';
  sctx.fillStyle = color;
  sctx.fillRect(0, 0, cw, ch);
  for (const r of [widthPx, widthPx / 2]) {
    for (let i = 0; i < OUTLINE_STEPS; i++) {
      const a = (i / OUTLINE_STEPS) * Math.PI * 2;
      rctx.drawImage(silhouette, Math.cos(a) * r, Math.sin(a) * r);
    }
  }
  ctx.save();
  ctx.globalCompositeOperation = 'destination-over';
  ctx.drawImage(ring, 0, 0);
  ctx.restore();
}

function applyShapeMask(ctx: CanvasRenderingContext2D, slot: PhotoSlot, w: number, h: number, maskImg: CanvasImageSource | undefined): void {
  if (slot.shape === 'rect' || (slot.shape === 'mask' && !maskImg)) return;
  ctx.save();
  ctx.globalCompositeOperation = 'destination-in';
  if (slot.shape === 'mask' && maskImg) {
    ctx.drawImage(maskImg, 0, 0, w, h);
  } else {
    traceSlotShape(ctx, slot, w, h);
    ctx.fillStyle = '#000';
    ctx.fill();
  }
  ctx.restore();
}

function drawPlaceholder(ctx: CanvasRenderingContext2D, slot: PhotoSlot, w: number, h: number, photoState: 'empty' | 'loading' | 'unavailable'): void {
  ctx.save();
  traceSlotShape(ctx, slot, w, h);
  ctx.fillStyle = PLACEHOLDER_FILL;
  ctx.fill();
  ctx.clip();
  const s = Math.min(w, h);
  const cx = w / 2;
  const showLabel = s > 90;
  const labelSize = Math.max(10, Math.min(18, s * 0.075));
  ctx.fillStyle = PLACEHOLDER_INK;
  ctx.strokeStyle = PLACEHOLDER_INK;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (photoState !== 'empty') {
    ctx.font = `600 ${labelSize}px system-ui, -apple-system, sans-serif`;
    ctx.fillText(photoState === 'loading' ? 'Loading photo…' : 'Photo unavailable', cx, h / 2, w * 0.9);
    ctx.restore();
    return;
  }
  // A plus mark and the slot's name, sized to the slot.
  const icon = Math.max(10, s * 0.16);
  const cy = h / 2 - (showLabel ? icon * 0.35 : 0);
  ctx.lineWidth = Math.max(1.5, icon * 0.09);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - icon / 2, cy);
  ctx.lineTo(cx + icon / 2, cy);
  ctx.moveTo(cx, cy - icon / 2);
  ctx.lineTo(cx, cy + icon / 2);
  ctx.stroke();
  if (showLabel) {
    ctx.font = `600 ${labelSize}px system-ui, -apple-system, sans-serif`;
    ctx.textBaseline = 'top';
    ctx.fillText(slot.label, cx, cy + icon * 0.75, w * 0.9);
  }
  ctx.restore();
}

/** An example picture filling the space (cover), in the space's shape, with a small "+" so it reads as replaceable. */
function drawSample(
  ctx: CanvasRenderingContext2D,
  slot: PhotoSlot,
  w: number,
  h: number,
  image: CanvasImageSource & { width?: number; height?: number; naturalWidth?: number; naturalHeight?: number },
  maskImg: CanvasImageSource | undefined
): void {
  const iw = image.naturalWidth || image.width || w;
  const ih = image.naturalHeight || image.height || h;
  const k = Math.max(w / iw, h / ih);
  ctx.save();
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, (w - iw * k) / 2, (h - ih * k) / 2, iw * k, ih * k);
  applyShapeMask(ctx, slot, w, h, maskImg);
  ctx.restore();
  // The "+" mark, in the lower right of the space.
  const r = Math.max(7, Math.min(w, h) * 0.085);
  const cx = Math.max(r + 2, w - r * 1.5);
  const cy = Math.max(r + 2, h - r * 1.5);
  ctx.save();
  ctx.fillStyle = 'rgba(43,36,32,0.62)';
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = Math.max(1.2, r * 0.18);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.45, cy);
  ctx.lineTo(cx + r * 0.45, cy);
  ctx.moveTo(cx, cy - r * 0.45);
  ctx.lineTo(cx, cy + r * 0.45);
  ctx.stroke();
  ctx.restore();
}

function slotContent(input: RenderInput, slot: PhotoSlot, w: number, h: number, missing: string[]): HTMLCanvasElement | null {
  const photo = input.state.slots[slot.id];
  const create = input.createCanvas ?? defaultCreateCanvas;
  const cw = Math.max(1, Math.ceil(w));
  const ch = Math.max(1, Math.ceil(h));
  const src = photo ? input.photoSrc(slot.id, photo) : null;
  const img = src ? input.getImage(src) : undefined;
  const maskSrc = slot.shape === 'mask' && slot.mask ? input.assetSrc(slot.mask) : null;
  const maskImg = maskSrc ? input.getImage(maskSrc) : undefined;
  if (photo && !img) missing.push(src ?? `photo:${slot.id}`);
  if (maskSrc && !maskImg) missing.push(maskSrc);

  if (!photo || !img) {
    if (input.mode !== 'editor') return null;
    const photoState = !photo ? 'empty' : input.photoUnavailable?.(photo) ? 'unavailable' : 'loading';
    const sample = photoState === 'empty' ? input.sampleFor?.(slot.id) : undefined;
    const key = ['empty', cw, ch, slot.label, slot.shape, slot.cornerRadius ?? '', JSON.stringify(slot.polygon ?? ''), photoState, sample?.key ?? '', maskImg ? maskSrc : ''].join('|');
    const cached = input.slotCache?.get(slot.id);
    if (cached && cached.key === key) return cached.canvas;
    const canvas = create(cw, ch);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    if (sample) drawSample(ctx, slot, cw, ch, sample.image, maskImg);
    else drawPlaceholder(ctx, slot, cw, ch, photoState);
    input.slotCache?.set(slot.id, { key, canvas });
    return canvas;
  }

  const t = photo.transform;
  const key = [cw, ch, src, photo.width, photo.height, photo.rotation, t.scale, t.offsetX, t.offsetY, slot.shape, slot.cornerRadius ?? '', JSON.stringify(slot.polygon ?? ''), maskImg ? maskSrc : '', slot.grayscale ? 'bw' : '', slot.outline ? `${slot.outline.color}:${slot.outline.width}:${input.width}` : ''].join('|');
  const cached = input.slotCache?.get(slot.id);
  if (cached && cached.key === key) return cached.canvas;
  const canvas = cached && cached.canvas.width === cw && cached.canvas.height === ch ? cached.canvas : create(cw, ch);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, cw, ch);
  ctx.imageSmoothingQuality = 'high';
  ctx.setTransform(...photoToSlotMatrix(photo, slotAspectRatio(slot, input.template.canvas), cw));
  // The source may be a downscaled copy; drawing it at the ORIGINAL size keeps the geometry exact.
  ctx.drawImage(img, 0, 0, photo.width, photo.height);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (slot.grayscale) desaturate(ctx, cw, ch);
  applyShapeMask(ctx, slot, cw, ch, maskImg);
  if (slot.outline) drawOutline(ctx, create, cw, ch, slot.outline.color, slot.outline.width * input.width);
  input.slotCache?.set(slot.id, { key, canvas });
  return canvas;
}

export function fontKeyOf(value: string | undefined, fallback?: string): string {
  const raw = value ?? fallback ?? FONT_MAP[0].key;
  return fontKeyFromCssVar(raw) ?? raw;
}

function alignedX(slot: TextSlot, zone: { x: number; width: number }): number {
  if (slot.align === 'left') return zone.x;
  if (slot.align === 'right') return zone.x + zone.width;
  return zone.x + zone.width / 2;
}

/** The same-origin picture of a text space's Spotify code, or null when its value is not a Spotify link. */
export function spotifyCodeSrc(slot: TextSlot, state: PersonalizationState): string | null {
  const chosen = state.texts[slot.id];
  const uri = parseSpotifyLink(chosen?.value ?? slot.defaultValue);
  if (!uri) return null;
  const color = chosen?.color ?? slot.defaultColor ?? '#000000';
  return `/api/spotify-code?uri=${encodeURIComponent(uri)}&color=${encodeURIComponent(/^#[0-9a-fA-F]{6}$/.test(color) ? color : '#000000')}`;
}

/** A Spotify code, as big as fits the space (its own 4:1 shape kept), placed by the space's alignment. */
function drawSpotifyCode(ctx: CanvasRenderingContext2D, input: RenderInput, slot: TextSlot, zone: { x: number; y: number; width: number; height: number }): void {
  const src = spotifyCodeSrc(slot, input.state);
  const img = src ? input.getImage(src) : undefined;
  if (!img) {
    if (input.mode !== 'editor') return;
    ctx.fillStyle = 'rgba(43,36,32,0.32)';
    const size = Math.max(10, Math.min(zone.height * 0.4, 22 * (input.width / 400)));
    ctx.font = `italic ${size}px ${input.fontFamily(fontKeyOf(undefined, slot.defaultFontFamily))}`;
    ctx.textBaseline = 'middle';
    ctx.fillText(src ? 'Loading the Spotify code…' : 'Paste a Spotify link', alignedX(slot, zone), zone.y + zone.height / 2, zone.width);
    return;
  }
  const k = Math.min(zone.width / 4, zone.height);
  const w = 4 * k;
  const x = slot.align === 'left' ? zone.x : slot.align === 'right' ? zone.x + zone.width - w : zone.x + (zone.width - w) / 2;
  ctx.drawImage(img, x, zone.y + (zone.height - k) / 2, w, k);
}

function drawTextSlot(ctx: CanvasRenderingContext2D, input: RenderInput, slot: TextSlot): void {
  const chosen = input.state.texts[slot.id];
  const value = chosen?.value ?? slot.defaultValue;
  const W = input.width;
  const H = input.height;
  const zone = { x: slot.x * W, y: slot.y * H, width: slot.width * W, height: slot.height * H };
  if (slot.spotifyCode) {
    ctx.save();
    ctx.textAlign = slot.align === 'left' ? 'left' : slot.align === 'right' ? 'right' : 'center';
    drawSpotifyCode(ctx, input, slot, zone);
    ctx.restore();
    return;
  }
  const family = input.fontFamily(fontKeyOf(chosen?.fontFamily, slot.defaultFontFamily));
  ctx.save();
  ctx.textAlign = slot.align === 'left' ? 'left' : slot.align === 'right' ? 'right' : 'center';

  if (!value.trim()) {
    if (input.mode === 'editor') {
      ctx.fillStyle = 'rgba(43,36,32,0.32)';
      const size = Math.max(10, Math.min(zone.height * 0.55, 28 * (W / 400)));
      ctx.font = `italic ${size}px ${family}`;
      ctx.textBaseline = 'middle';
      ctx.fillText(slot.label, alignedX(slot, zone), zone.y + zone.height / 2, zone.width);
    }
    ctx.restore();
    return;
  }

  // Same numbers as services/print-render/src/render-text.ts: sizes authored
  // against a 400px-wide editor, the shared width estimate, 1.2 line height and
  // an alphabetic baseline one font-size below the centred block's top.
  const scale = W / 400;
  const minFont = Math.max(1, (slot.minFontSizePx ?? 8) * scale);
  const maxFont = Math.max(minFont, (slot.maxFontSizePx ?? 32) * scale);
  // Real font widths, one-line boxes stay on one line: the same fit as the print file (fitTemplateText).
  const fit = fitTemplateText({
    text: value,
    fontKey: fontKeyOf(chosen?.fontFamily, slot.defaultFontFamily),
    zoneWidthPx: zone.width,
    zoneHeightPx: zone.height,
    minFontSizePx: minFont,
    maxFontSizePx: maxFont,
  });
  if (fit.lines.length > 0) {
    ctx.fillStyle = chosen?.color ?? slot.defaultColor ?? '#000000';
    ctx.font = `${fit.fontSizePx}px ${family}`;
    ctx.textBaseline = 'alphabetic';
    const lineHeight = fit.fontSizePx * 1.2;
    const startY = zone.y + (zone.height - fit.lines.length * lineHeight) / 2 + fit.fontSizePx;
    // Left/right text starts inside the same side margin the fit leaves (TEMPLATE_TEXT_WIDTH_SHARE).
    const inset = (zone.width * (1 - TEMPLATE_TEXT_WIDTH_SHARE)) / 2;
    const x = alignedX(slot, { x: zone.x + inset, width: zone.width - 2 * inset });
    if (slot.glow) {
      // Neon glow: two blurred passes in the glow colour under the letters (the print draws the same two passes).
      ctx.save();
      ctx.shadowColor = slot.glow.color;
      ctx.shadowBlur = slot.glow.blur * W;
      for (let pass = 0; pass < 2; pass++) fit.lines.forEach((line, i) => ctx.fillText(line, x, startY + i * lineHeight));
      ctx.restore();
    }
    fit.lines.forEach((line, i) => ctx.fillText(line, x, startY + i * lineHeight));
  }
  ctx.restore();
}

/**
 * A month calendar, drawn from the same calendarLayout() items the print
 * renderer draws. Before a date is picked the editor shows this month without
 * a marked day; an export (cart thumbnail) leaves it out.
 */
function drawCalendarSlot(ctx: CanvasRenderingContext2D, input: RenderInput, slot: CalendarSlot): void {
  const W = input.width;
  const H = input.height;
  let date = chosenCalendarDate(slot, input.state);
  let markDay = true;
  if (!date) {
    if (input.mode !== 'editor') return;
    const now = new Date();
    date = { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() };
    markDay = false;
  }
  const items = calendarLayout(slot, date, { x: slot.x * W, y: slot.y * H, width: slot.width * W, height: slot.height * H }, { markDay });
  const title = input.fontFamily(slot.titleFont);
  const body = input.fontFamily(slot.bodyFont);
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  for (const item of items) {
    ctx.fillStyle = item.color;
    if (item.kind === 'panel') {
      ctx.globalAlpha = item.opacity;
      ctx.beginPath();
      ctx.roundRect(item.x, item.y, item.width, item.height, item.radius);
      ctx.fill();
      ctx.globalAlpha = 1;
    } else if (item.kind === 'rule') ctx.fillRect(item.x, item.y, item.width, item.height);
    else if (item.kind === 'mark') {
      ctx.beginPath();
      for (const s of item.segments) {
        if (s.op === 'M') ctx.moveTo(s.x, s.y);
        else if (s.op === 'C') ctx.bezierCurveTo(s.x1, s.y1, s.x2, s.y2, s.x, s.y);
        else ctx.closePath();
      }
      ctx.fill();
    } else {
      ctx.font = `${item.fontSize}px ${item.font === 'title' ? title : body}`;
      ctx.fillText(item.text, item.x, item.y);
    }
  }
  ctx.restore();
}

/** Every image a render of this design needs: fixed artwork, masks and photos. */
export function requiredImageSources(
  input: Pick<RenderInput, 'template' | 'state' | 'assetSrc' | 'photoSrc' | 'includeUnprinted'>
): { srcs: string[]; unresolvedPhotos: string[] } {
  const srcs: string[] = [];
  const unresolvedPhotos: string[] = [];
  for (const layer of input.template.layers) {
    if (layer.kind === 'fixed' && (layer.printed || input.includeUnprinted)) {
      const src = input.assetSrc(layer.asset);
      if (src) srcs.push(src);
    }
  }
  for (const slot of input.template.photoSlots) {
    if (slot.shape === 'mask' && slot.mask) {
      const src = input.assetSrc(slot.mask);
      if (src) srcs.push(src);
    }
    const photo = input.state.slots[slot.id];
    if (!photo) continue;
    const src = input.photoSrc(slot.id, photo);
    if (src) srcs.push(src);
    else unresolvedPhotos.push(slot.id);
  }
  for (const slot of input.template.textSlots) {
    const src = slot.spotifyCode ? spotifyCodeSrc(slot, input.state) : null;
    if (src) srcs.push(src);
  }
  return { srcs: [...new Set(srcs)], unresolvedPhotos };
}

export function renderTemplate(ctx: CanvasRenderingContext2D, rawInput: RenderInput): RenderResult {
  // A mosaic that fills by repeating: the empty spaces show the customer's photos again, exactly as the print does.
  const input = rawInput.template.repeatToFill ? { ...rawInput, state: repeatPhotosIntoEmpty(rawInput.template, rawInput.state).state } : rawInput;
  const { template, width: W, height: H } = input;
  const slotsById = new Map(template.photoSlots.map((s) => [s.id, s]));
  const textsById = new Map(template.textSlots.map((s) => [s.id, s]));
  const calendarsById = new Map((template.calendarSlots ?? []).map((s) => [s.id, s]));
  const missing: string[] = [];

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = template.background?.color ?? '#ffffff';
  ctx.fillRect(0, 0, W, H);
  ctx.imageSmoothingQuality = 'high';

  for (const layer of template.layers) {
    if (layer.kind === 'fixed') {
      if (!layer.printed && !input.includeUnprinted) continue;
      const src = input.assetSrc(layer.asset);
      const img = src ? input.getImage(src) : undefined;
      if (img) ctx.drawImage(img, layer.x * W, layer.y * H, layer.width * W, layer.height * H);
      else missing.push(src ?? `asset:${layer.asset.assetId}`);
      continue;
    }
    if (layer.kind === 'photoSlot') {
      const slot = slotsById.get(layer.slotId);
      if (!slot) continue;
      const box = slotBoxPx(slot, W, H);
      const content = slotContent(input, slot, box.width, box.height, missing);
      if (!content) continue;
      ctx.save();
      ctx.translate(box.cx, box.cy);
      if (box.rotationDeg) ctx.rotate((box.rotationDeg * Math.PI) / 180);
      ctx.drawImage(content, -box.width / 2, -box.height / 2, box.width, box.height);
      ctx.restore();
      continue;
    }
    if (layer.kind === 'calendar') {
      const calendar = calendarsById.get(layer.slotId);
      if (calendar) drawCalendarSlot(ctx, input, calendar);
      continue;
    }
    const textSlot = textsById.get(layer.slotId);
    if (textSlot) drawTextSlot(ctx, input, textSlot);
  }

  if (input.mode === 'editor' && input.activeSlotId) {
    const slot = slotsById.get(input.activeSlotId);
    if (slot) {
      const box = slotBoxPx(slot, W, H);
      ctx.save();
      ctx.translate(box.cx, box.cy);
      if (box.rotationDeg) ctx.rotate((box.rotationDeg * Math.PI) / 180);
      const lw = Math.max(2, W / 320);
      traceSlotShape(ctx, slot, box.width, box.height, -box.width / 2, -box.height / 2);
      ctx.lineWidth = lw * 2.2;
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.stroke();
      ctx.setLineDash([lw * 4, lw * 3]);
      ctx.lineWidth = lw;
      ctx.strokeStyle = SELECTION;
      ctx.stroke();
      ctx.restore();
    }
  }
  ctx.restore();
  return { missing };
}

/** Template size scaled so its longer side is `maxSide`. */
export function fitTemplateSize(template: Pick<PersonalizationTemplate, 'canvas'>, maxSide: number): { width: number; height: number } {
  const { width, height } = template.canvas;
  const k = maxSide / Math.max(width, height);
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

/**
 * Renders the finished design (no editor marks) to a data URL, e.g. for the
 * room preview and the cart thumbnail. Returns null rather than an incomplete
 * picture when any image it needs is not loaded, or the canvas can't be exported.
 */
export function renderToDataUrl(
  input: Omit<RenderInput, 'width' | 'height' | 'mode' | 'activeSlotId' | 'slotCache'> & {
    /** Draw empty photo spaces as "+ label" boxes (a shop preview of an optional space); never for print or cart. */
    showEmptySpaces?: boolean;
  },
  maxSide: number,
  type: 'image/jpeg' | 'image/png' = 'image/jpeg',
  quality = 0.9
): string | null {
  const { width, height } = fitTemplateSize(input.template, maxSide);
  const canvas = (input.createCanvas ?? defaultCreateCanvas)(width, height);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const { missing } = renderTemplate(ctx, { ...input, width, height, mode: input.showEmptySpaces ? 'editor' : 'export' });
  if (missing.length > 0) return null;
  try {
    return canvas.toDataURL(type, quality);
  } catch {
    // A tainted canvas (an image served without CORS) can't be exported.
    return null;
  }
}
