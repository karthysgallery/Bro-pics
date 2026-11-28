// Builds packages/shared/src/font-metrics.ts: each print font's advance width per character (fraction of the em),
// read from the same TTF files the print renderer draws with.
const fs = require('fs');
const path = require('path');
const fontkit = require(require.resolve('@pdf-lib/fontkit', { paths: [process.cwd()] }));
const FONTS = '/Users/allwin1906/Documents/GitHub/Bro-pics/services/print-render/fonts';
const map = fs.readFileSync('/Users/allwin1906/Documents/GitHub/Bro-pics/packages/shared/src/font-map.ts', 'utf8');
const entries = [...map.matchAll(/key: '([^']+)'.*?ttfFilename: '([^']+)'/g)].map((m) => [m[1], m[2]]);
const chars = [];
for (let c = 32; c <= 126; c++) chars.push(c);
for (let c = 160; c <= 255; c++) chars.push(c);
for (const c of [0x2018, 0x2019, 0x201c, 0x201d, 0x2013, 0x2014, 0x2026, 0x20b9, 0x2122, 0x2022]) chars.push(c);
const out = {};
for (const [key, file] of entries) {
  let font = fontkit.create(fs.readFileSync(path.join(FONTS, file)));
  // Variable fonts: measure the Regular (400) style that the browser and the print draw, not the file's default (Josefin's is Thin).
  if (font.variationAxes && font.variationAxes.wght) font = font.getVariation({ wght: 400 });
  const upm = font.unitsPerEm;
  const w = {};
  let sum = 0, n = 0;
  for (const c of chars) {
    const g = font.glyphForCodePoint(c);
    if (!g || g.id === 0) continue;
    const v = Math.round((g.advanceWidth / upm) * 1000) / 1000;
    w[String.fromCodePoint(c)] = v;
    if (c >= 97 && c <= 122) { sum += v; n++; }
  }
  out[key] = { avg: Math.round((sum / n) * 1000) / 1000, w };
}
const body = `// GENERATED from services/print-render/fonts/*.ttf by scripts/gen-font-metrics.cjs (see fontAdvanceEm). Do not edit by hand.
// Each value: the character's advance width as a fraction of the font size.
export const FONT_ADVANCES: Record<string, { avg: number; w: Record<string, number> }> = ${JSON.stringify(out)};
`;
fs.writeFileSync('/Users/allwin1906/Documents/GitHub/Bro-pics/packages/shared/src/font-metrics.generated.ts', body);
console.log(Object.entries(out).map(([k, v]) => `${k}:${v.avg}`).join(' '));
