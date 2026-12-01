import { describe, expect, it } from 'vitest';
import { REFERENCE_COMBOS, sizeKey } from './reference-combo-drafts';

describe('reference combos', () => {
  it('size labels match in either orientation', () => {
    expect(sizeKey('12x8')).toBe('12x8');
    expect(sizeKey('8 x 12 in')).toBe('12x8');
    expect(sizeKey('6×4')).toBe('6x4');
    expect(sizeKey('A4')).toBeNull();
  });
  it('match the owner\'s posts: 8, 11 and 11 frames at ₹1,499 / ₹999 / ₹1,799', () => {
    expect(REFERENCE_COMBOS.map((c) => [c.sizes.reduce((n, s) => n + s.quantity, 0), c.price / 100])).toEqual([[8, 1499], [11, 999], [11, 1799]]);
  });
});
