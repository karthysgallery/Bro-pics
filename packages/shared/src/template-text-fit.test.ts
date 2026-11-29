import { describe, it, expect } from 'vitest';
import { fitTemplateText, fontTextWidth, TEMPLATE_LINE_HEIGHT } from './text-fitting';

describe('fitTemplateText (template designs: editor and print)', () => {
  const box = { fontKey: 'great-vibes', zoneWidthPx: 188, zoneHeightPx: 33, minFontSizePx: 8, maxFontSizePx: 40 };

  it('uses the real font widths: a short script name is drawn at the full designed size', () => {
    const r = fitTemplateText({ ...box, text: 'Baby Name' });
    expect(r.lines).toEqual(['Baby Name']);
    expect(r.fontSizePx).toBe(33); // capped by the box height, not shrunk by a too-wide guess
  });

  it('a one-line box keeps a long name on ONE line inside the box, shrinking as needed (no jump onto two lines)', () => {
    const text = 'Aadhya Lakshmi Narayanan Krishnamoorthy';
    const r = fitTemplateText({ ...box, text });
    expect(r.lines).toEqual([text]);
    expect(fontTextWidth('great-vibes', text, r.fontSizePx)).toBeLessThanOrEqual(box.zoneWidthPx * 0.92);
    expect(r.fontSizePx * TEMPLATE_LINE_HEIGHT).toBeLessThanOrEqual(box.zoneHeightPx * TEMPLATE_LINE_HEIGHT);
  });

  it('gives the same result at preview and print size (proportional, no pixel rounding)', () => {
    const text = 'Arjun & Priya Forever';
    const small = fitTemplateText({ ...box, text });
    const k = 9;
    const big = fitTemplateText({ text, fontKey: 'great-vibes', zoneWidthPx: 188 * k, zoneHeightPx: 33 * k, minFontSizePx: 8 * k, maxFontSizePx: 40 * k });
    expect(big.fontSizePx / small.fontSizePx).toBeCloseTo(k, 6);
    expect(big.lines).toEqual(small.lines);
  });

  it('only a box tall enough for two lines wraps, and the lines fit its height', () => {
    const r = fitTemplateText({ text: 'May your days be filled with joy and laughter always', fontKey: 'cormorant', zoneWidthPx: 160, zoneHeightPx: 60, minFontSizePx: 14, maxFontSizePx: 20 });
    expect(r.lines.length).toBeGreaterThan(1);
    expect(r.lines.length * TEMPLATE_LINE_HEIGHT * r.fontSizePx).toBeLessThanOrEqual(60.0001);
  });

  it('an unknown font still fits (falls back to the wide estimate)', () => {
    const r = fitTemplateText({ ...box, fontKey: 'no-such-font', text: 'Hello there' });
    expect(r.lines).toEqual(['Hello there']);
  });
});
