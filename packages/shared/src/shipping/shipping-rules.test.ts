import { describe, expect, it } from 'vitest';
import { parsePincodeList, parseShippingRule, resolveShippingRules, validateShippingRuleInput, type ShippingRule, type ShippingUnit } from './shipping-rules';

const rule = (over: Partial<ShippingRule>): ShippingRule => ({
  id: over.id ?? 'r',
  name: 'Rule',
  enabled: true,
  priority: 10,
  productIds: [],
  categoryIds: [],
  comboIds: [],
  pincodes: [],
  pincodeRanges: [],
  states: [],
  minOrderValue: null,
  maxOrderValue: null,
  charge: 0,
  blocked: false,
  ...over,
});
const unit = (productId: string, over: Partial<ShippingUnit> = {}): ShippingUnit => ({ key: productId, productId, categoryIds: [], comboId: null, freeShipping: false, ...over });
const on = { enabled: true, mode: 'highest' as const };
const base = { pincode: '620001', state: 'Tamil Nadu' as const, subtotal: 99900, config: on, fallback: 0 };

describe('resolveShippingRules', () => {
  it('no rules, rules switched off, or no rule matching the cart: the state-wise charge decides (unchanged behaviour)', () => {
    expect(resolveShippingRules({ ...base, units: [unit('vijay')], rules: [] })).toEqual({ kind: 'no_rules' });
    expect(resolveShippingRules({ ...base, config: { ...on, enabled: false }, units: [unit('vijay')], rules: [rule({ productIds: ['vijay'] })] })).toEqual({ kind: 'no_rules' });
    expect(resolveShippingRules({ ...base, units: [unit('other')], rules: [rule({ productIds: ['vijay'], charge: 80_00 })] })).toEqual({ kind: 'no_rules' });
  });

  it("the brief's example table: product + PIN decide the charge", () => {
    const rules = [
      rule({ id: 'a', productIds: ['vijay'], pincodes: ['620001'], charge: 0 }),
      rule({ id: 'b', productIds: ['vijay'], pincodes: ['600001'], charge: 80_00 }),
      rule({ id: 'c', productIds: ['collage'], pincodes: ['620001'], charge: 60_00 }),
    ];
    expect(resolveShippingRules({ ...base, units: [unit('vijay')], rules })).toMatchObject({ kind: 'priced', amount: 0 });
    expect(resolveShippingRules({ ...base, pincode: '600001', units: [unit('vijay')], rules })).toMatchObject({ kind: 'priced', amount: 80_00 });
    expect(resolveShippingRules({ ...base, units: [unit('collage')], rules })).toMatchObject({ kind: 'priced', amount: 60_00 });
  });

  it('different charges in one cart: highest only (owner default), or added up', () => {
    const rules = [rule({ id: 'a', productIds: ['vijay'], charge: 0 }), rule({ id: 'c', productIds: ['collage'], charge: 60_00 }), rule({ id: 'd', productIds: ['mug'], charge: 40_00 })];
    const units = [unit('vijay'), unit('collage'), unit('mug')];
    expect(resolveShippingRules({ ...base, units, rules })).toMatchObject({ amount: 60_00, mode: 'highest' });
    expect(resolveShippingRules({ ...base, config: { enabled: true, mode: 'sum' }, units, rules })).toMatchObject({ amount: 100_00, mode: 'sum' });
  });

  it('units without a rule share the state-wise charge once', () => {
    const rules = [rule({ productIds: ['collage'], charge: 60_00 })];
    const units = [unit('collage'), unit('a'), unit('b')];
    expect(resolveShippingRules({ ...base, fallback: 90_00, units, rules })).toMatchObject({ amount: 90_00, usedFallback: true });
    expect(resolveShippingRules({ ...base, fallback: 90_00, config: { enabled: true, mode: 'sum' }, units, rules })).toMatchObject({ amount: 150_00 });
    // a state with no charge set: units needing it cannot be priced
    expect(resolveShippingRules({ ...base, fallback: null, units, rules })).toEqual({ kind: 'needs_fallback' });
    // ...but a cart fully covered by rules can
    expect(resolveShippingRules({ ...base, fallback: null, units: [unit('collage')], rules })).toMatchObject({ amount: 60_00 });
    // free-shipping products never need the fallback
    expect(resolveShippingRules({ ...base, fallback: null, units: [unit('collage'), unit('free', { freeShipping: true })], rules })).toMatchObject({ amount: 60_00 });
  });

  it('category rules, combo rules, and a combo is one unit (product rules do not apply to its frames)', () => {
    const rules = [rule({ id: 'cat', categoryIds: ['collage-frames'], charge: 50_00 }), rule({ id: 'combo', comboIds: ['comboA'], charge: 0 }), rule({ id: 'p', productIds: ['vijay'], charge: 99_00 })];
    expect(resolveShippingRules({ ...base, units: [unit('x', { categoryIds: ['collage-frames'] })], rules })).toMatchObject({ amount: 50_00 });
    expect(resolveShippingRules({ ...base, units: [unit('combo:1', { productId: null, comboId: 'comboA' })], rules })).toMatchObject({ amount: 0 });
    expect(resolveShippingRules({ ...base, units: [unit('combo:2', { productId: null, comboId: 'comboB' })], rules })).toEqual({ kind: 'no_rules' });
  });

  it('priority: smaller number wins; PIN ranges and states', () => {
    const rules = [rule({ id: 'late', priority: 50, productIds: ['p'], charge: 10_00 }), rule({ id: 'early', priority: 5, productIds: ['p'], pincodeRanges: [{ from: '620000', to: '620099' }], charge: 30_00 })];
    expect(resolveShippingRules({ ...base, units: [unit('p')], rules })).toMatchObject({ amount: 30_00, applied: [{ id: 'early' }] });
    expect(resolveShippingRules({ ...base, pincode: '630001', units: [unit('p')], rules })).toMatchObject({ amount: 10_00 });
    const stateRule = [rule({ productIds: ['p'], states: ['Kerala'], charge: 70_00 })];
    expect(resolveShippingRules({ ...base, pincode: '682001', state: 'Kerala', units: [unit('p')], rules: stateRule })).toMatchObject({ amount: 70_00 });
    expect(resolveShippingRules({ ...base, units: [unit('p')], rules: stateRule })).toEqual({ kind: 'no_rules' });
  });

  it('whole-order rules: free above an order value', () => {
    const rules = [rule({ id: 'free999', minOrderValue: 99900, charge: 0 }), rule({ id: 'p', productIds: ['p'], charge: 60_00 })];
    expect(resolveShippingRules({ ...base, units: [unit('p')], rules })).toMatchObject({ amount: 0, mode: 'order_rule' });
    expect(resolveShippingRules({ ...base, subtotal: 50000, units: [unit('p')], rules })).toMatchObject({ amount: 60_00 });
  });

  it('a not-deliverable rule blocks the order before payment, whatever the priority', () => {
    const rules = [rule({ id: 'cheap', priority: 1, productIds: ['big'], charge: 0 }), rule({ id: 'no', priority: 99, productIds: ['big'], pincodes: ['744101'], blocked: true })];
    expect(resolveShippingRules({ ...base, pincode: '744101', state: 'Andaman and Nicobar Islands', units: [unit('big')], rules })).toMatchObject({ kind: 'blocked', rule: { id: 'no' } });
    const orderBlock = [rule({ id: 'island', pincodes: ['744101'], blocked: true })];
    expect(resolveShippingRules({ ...base, pincode: '744101', state: 'Andaman and Nicobar Islands', units: [unit('any')], rules: orderBlock })).toMatchObject({ kind: 'blocked' });
  });

  it('a "cannot deliver" rule on a product also blocks a combo containing it (charges still treat the combo as one)', () => {
    const rules = [rule({ id: 'no-glass', productIds: ['glass'], states: ['Kerala'], blocked: true }), rule({ id: 'combo-free', comboIds: ['cA'], charge: 0 })];
    const combo = unit('combo:1', { productId: null, comboId: 'cA', memberProductIds: ['glass', 'mdf'], memberCategoryIds: ['frames'] });
    expect(resolveShippingRules({ ...base, pincode: '682001', state: 'Kerala', units: [combo], rules })).toMatchObject({ kind: 'blocked', rule: { id: 'no-glass' } });
    expect(resolveShippingRules({ ...base, units: [combo], rules })).toMatchObject({ kind: 'priced', amount: 0 });
  });

  it('disabled rules are ignored', () => {
    expect(resolveShippingRules({ ...base, units: [unit('p')], rules: [rule({ enabled: false, productIds: ['p'], charge: 1 })] })).toEqual({ kind: 'no_rules' });
  });
});

describe('admin input', () => {
  it('PIN list from pasted text or CSV', () => {
    expect(parsePincodeList('pincode\n620001\n600001, 620001\n620010-620020\nabc12\n')).toEqual({
      pincodes: ['620001', '600001'],
      ranges: [{ from: '620010', to: '620020' }],
      invalid: ['abc12'],
    });
  });
  it('validation explains problems in plain words', () => {
    expect(validateShippingRuleInput({ name: 'TN free', charge: 0 })).toMatchObject({ ok: true });
    expect(validateShippingRuleInput({ name: '', charge: 0 })).toMatchObject({ ok: false });
    expect(validateShippingRuleInput({ name: 'x', charge: -5 })).toMatchObject({ ok: false });
    expect(validateShippingRuleInput({ name: 'x', charge: 0, pincodes: ['12345'] })).toMatchObject({ ok: false, error: '"12345" is not a 6-digit PIN code.' });
    expect(validateShippingRuleInput({ name: 'x', charge: 0, states: ['Atlantis'] })).toMatchObject({ ok: false });
    expect(validateShippingRuleInput({ name: 'x', charge: 0, minOrderValue: 500, maxOrderValue: 100 })).toMatchObject({ ok: false });
    expect(validateShippingRuleInput({ name: 'x', blocked: true })).toMatchObject({ ok: true });
    expect(validateShippingRuleInput({ name: 'x', charge: 0, pincodeRanges: Array.from({ length: 1001 }, () => ({ from: '600001', to: '600002' })) })).toMatchObject({ ok: false });
  });
  it('a saved document missing its charge is not used', () => {
    expect(parseShippingRule('a', { name: 'x', enabled: true })).toBeNull();
    expect(parseShippingRule('a', { name: 'x', enabled: true, charge: 0, states: ['tamilnadu'] })?.states).toEqual(['Tamil Nadu']);
  });
});
