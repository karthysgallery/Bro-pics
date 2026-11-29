import { FONT_ADVANCES } from './font-metrics.generated';

/**
 * Pure text-fitting math shared by the client-side canvas preview
 * (EditorCanvas.tsx → drawTextField) and the server-side print renderer
 * (render-text.ts). Having one shared function means client and server
 * can never drift apart on how text is sized and wrapped.
 *
 * The function does NOT depend on DOM, Canvas 2D, or any rendering engine.
 * It takes a `measureText` callback so each consumer can plug in its own
 * measurement backend:
 *   - Client:  ctx.measureText(text).width   (Canvas 2D)
 *   - Server:  character-count heuristic     (no DOM available)
 *
 * The server heuristic is deliberately conservative (overestimates width)
 * so text that fits on the server also fits on the client — a tiny amount
 * of extra whitespace on the client is acceptable, but overflow is not.
 */

export interface TextFitInput {
  /** The user's text content. */
  text: string;
  /** Available zone width in the target coordinate system (canvas px or print px). */
  zoneWidthPx: number;
  /** Available zone height in the target coordinate system. */
  zoneHeightPx: number;
  /** Minimum font size in px — auto-shrink stops here. Default 8. */
  minFontSizePx?: number;
  /** Maximum / starting font size in px. Default 32. */
  maxFontSizePx?: number;
  /**
   * Measures the width of `text` rendered at `fontSizePx` in the target
   * font. The function is called repeatedly during the auto-shrink loop,
   * so it should be fast.
   */
  measureTextWidth: (text: string, fontSizePx: number) => number;
}

export interface TextFitResult {
  /** The computed font size (in the same px unit as the input). */
  fontSizePx: number;
  /** Text split into lines after word-wrapping at the floor size. A single
   *  line means no wrapping was needed. */
  lines: string[];
  /** Whether the font size had to shrink below the max to fit. */
  wasShrunk: boolean;
}

/**
 * The print renderer has no text-shaping engine, so it sizes text with this
 * deliberately wide estimate (0.65 × font size per character; most Latin
 * fonts are ~0.5–0.55). The template editor fits text with the SAME estimate,
 * so the font size and line breaks the customer sees are exactly the ones
 * that get printed.
 */
export function estimateTextWidth(text: string, fontSizePx: number): number {
  return text.length * fontSizePx * 0.65;
}

/**
 * Auto-fit a text string into a bounding box.
 *
 * Algorithm (matches EditorCanvas.tsx's drawTextField exactly):
 * 1. Start at maxFontSizePx (capped to zoneHeightPx).
 * 2. Step down by 1px until single-line text fits within zoneWidthPx AND
 *    fontSize ≤ zoneHeightPx.
 * 3. Stop at minFontSizePx — if text still overflows at the floor, apply
 *    word-wrap at that size and return multiple lines.
 */
export function fitTextToZone(input: TextFitInput): TextFitResult {
  const { text, zoneWidthPx, zoneHeightPx, measureTextWidth } = input;
  const rawMin = input.minFontSizePx ?? 8;
  const rawMax = input.maxFontSizePx ?? 32;

  if (!text.trim()) {
    return { fontSizePx: rawMax, lines: [], wasShrunk: false };
  }

  const floor = Math.max(1, rawMin);
  const ceiling = Math.max(floor, Math.min(rawMax, zoneHeightPx));

  // Phase 1: try fitting as a single line, shrinking from ceiling to floor.
  let fontSize = ceiling;
  for (; fontSize > floor; fontSize -= 1) {
    const width = measureTextWidth(text, fontSize);
    if (width <= zoneWidthPx && fontSize <= zoneHeightPx) {
      return { fontSizePx: fontSize, lines: [text], wasShrunk: fontSize < ceiling };
    }
  }

  // At floor size — check single-line fit one more time.
  fontSize = floor;
  const floorWidth = measureTextWidth(text, floor);
  if (floorWidth <= zoneWidthPx && floor <= zoneHeightPx) {
    return { fontSizePx: floor, lines: [text], wasShrunk: floor < ceiling };
  }

  // Phase 2: word-wrap at floor size.
  const lines = wordWrap(text, zoneWidthPx, (t) => measureTextWidth(t, floor));

  return { fontSizePx: floor, lines, wasShrunk: true };
}

/**
 * Simple greedy word-wrap: splits on whitespace boundaries, never breaking
 * inside a word (unless a single word is wider than the zone, in which case
 * it gets its own line and is allowed to overflow — truncation is the
 * caller's job if desired).
 */
export function wordWrap(
  text: string,
  maxWidthPx: number,
  measureWidth: (text: string) => number
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];

  const lines: string[] = [];
  let currentLine = words[0]!;

  for (let i = 1; i < words.length; i++) {
    const candidate = currentLine + ' ' + words[i]!;
    if (measureWidth(candidate) <= maxWidthPx) {
      currentLine = candidate;
    } else {
      lines.push(currentLine);
      currentLine = words[i]!;
    }
  }
  lines.push(currentLine);

  return lines;
}

// ---------------------------------------------------------------------------
// Template (v2) text: real font widths, one line stays one line.
// ---------------------------------------------------------------------------


/**
 * Width of `text` in the given print font at `fontSizePx`, from the font's own advance widths (generated from the
 * same TTF files the print renderer draws with). Unknown fonts fall back to the old wide estimate.
 * Proportional to the size, so the same text fills the same share of its box at every canvas size.
 */
export function fontTextWidth(fontKey: string, text: string, fontSizePx: number): number {
  const metrics = FONT_ADVANCES[fontKey];
  if (!metrics) return estimateTextWidth(text, fontSizePx);
  let em = 0;
  for (const ch of text) em += metrics.w[ch] ?? metrics.avg;
  return em * fontSizePx;
}

export interface TemplateTextFitInput {
  text: string;
  /** FONT_MAP key of the font the text is drawn in. */
  fontKey: string;
  zoneWidthPx: number;
  zoneHeightPx: number;
  minFontSizePx?: number;
  maxFontSizePx?: number;
}

/** Share of the box width text may use (the rest is an even margin at both sides). */
export const TEMPLATE_TEXT_WIDTH_SHARE = 0.92;

/** Line height used by both renderers (font size × this). */
export const TEMPLATE_LINE_HEIGHT = 1.2;

/**
 * Sizes a template's text so it stays in its box (customer editor and print file alike):
 * - as big as the design allows (max size, capped to the box height), shrunk just enough to fit the box width;
 * - a box that is one line tall keeps the text on ONE line, shrinking below the minimum if it must: a name that
 *   wraps onto a second line spills above and below its box, which is what made text "jump" when edited;
 * - only a box tall enough for two lines at the minimum size wraps.
 * Width is exactly proportional to font size, so the size is solved directly (no pixel-step rounding): the
 * preview and the print file give the same result at any resolution.
 */
export function fitTemplateText(input: TemplateTextFitInput): TextFitResult {
  const { text, fontKey, zoneHeightPx } = input;
  // A little breathing room at the box's sides (4% each), so letters never touch a design edge or the paper's edge.
  const zoneWidthPx = input.zoneWidthPx * TEMPLATE_TEXT_WIDTH_SHARE;
  const max = input.maxFontSizePx ?? 32;
  const min = input.minFontSizePx ?? 8;
  if (!text.trim()) return { fontSizePx: max, lines: [], wasShrunk: false };
  const ceiling = Math.max(0.5, Math.min(max, zoneHeightPx));
  const floor = Math.min(min, ceiling);
  const measure = (t: string, size: number) => fontTextWidth(fontKey, t, size);

  const widthAtCeiling = measure(text, ceiling);
  if (widthAtCeiling <= zoneWidthPx) return { fontSizePx: ceiling, lines: [text], wasShrunk: false };
  const oneLine = ceiling * (zoneWidthPx / widthAtCeiling) * 0.999;
  const roomForTwoLines = zoneHeightPx >= 2 * TEMPLATE_LINE_HEIGHT * floor;
  if (oneLine >= floor || !roomForTwoLines || !/\s/.test(text.trim())) {
    return { fontSizePx: Math.max(0.5, oneLine), lines: [text], wasShrunk: true };
  }
  // A tall box: wrap at the minimum size, then shrink if the lines would not fit its height.
  const lines = wordWrap(text, zoneWidthPx, (t) => measure(t, floor));
  const longest = Math.max(...lines.map((l) => measure(l, floor)));
  const byWidth = longest > zoneWidthPx ? floor * (zoneWidthPx / longest) * 0.999 : floor;
  const byHeight = zoneHeightPx / (lines.length * TEMPLATE_LINE_HEIGHT);
  return { fontSizePx: Math.max(0.5, Math.min(byWidth, byHeight)), lines, wasShrunk: true };
}
