import { isValidIndianPincode } from './pincode-zones';
import { normalizeStateName, type IndianState } from './state-shipping';

/**
 * Admin-made delivery rules, checked BEFORE the state-wise charges (which stay the fallback).
 *
 * A rule matches on what is in the cart (products, categories, combos) and/or where it goes (PIN codes, PIN ranges,
 * states) and/or the order value. It sets a charge (0 = free) or marks the place as not deliverable.
 *
 * - A rule with no product, category or combo filter is a WHOLE-ORDER rule (for example "free above ₹999"). The first
 *   matching whole-order rule decides the order's charge on its own.
 * - Otherwise every cart unit (one product line, or one combo as a whole) takes the first matching item rule. Units
 *   with no rule share the state-wise charge, counted once. The owner chooses how the units' charges combine:
 *   `highest` (only the biggest charge is paid) or `sum` (all of them are added).
 * - With no rules at all, the result is exactly the state-wise charge (today's behaviour).
 *
 * Pure: the server reads the cart, the address and the rules itself, so a browser can never choose its own price.
 */

export type ShippingCombineMode = 'highest' | 'sum';

export interface PincodeRange {
  from: string;
  to: string;
}

export interface ShippingRule {
  id: string;
  name: string;
  enabled: boolean;
  /** Smaller number is checked first. */
  priority: number;
  productIds: string[];
  categoryIds: string[];
  comboIds: string[];
  pincodes: string[];
  pincodeRanges: PincodeRange[];
  states: IndianState[];
  /** Paise, order subtotal before discounts. Null = no limit. */
  minOrderValue: number | null;
  maxOrderValue: number | null;
  /** Paise. 0 = free delivery. Ignored when `blocked`. */
  charge: number;
  /** True: orders matching this rule cannot be delivered (shown to the customer before payment). */
  blocked: boolean;
}

export interface ShippingRuleConfig {
  /** Off: rules are ignored (state-wise charges only). */
  enabled: boolean;
  mode: ShippingCombineMode;
}

export const DEFAULT_SHIPPING_RULE_CONFIG: ShippingRuleConfig = { enabled: false, mode: 'highest' };

/** One thing that ships: a product line, or a whole combo (its frames ship together). */
export interface ShippingUnit {
  key: string;
  productId: string | null;
  categoryIds: string[];
  comboId: string | null;
  /** Product marked "free shipping" by the admin: costs nothing when no rule matches it. */
  freeShipping: boolean;
  /** For a combo: the products (and their categories) inside it. A "cannot deliver" rule on any of them blocks the combo. */
  memberProductIds?: string[];
  memberCategoryIds?: string[];
}

export interface AppliedShippingRule {
  id: string;
  name: string;
  amount: number;
  /** The cart unit it applied to, or null for a whole-order rule. */
  unit: string | null;
}

export type RuleShippingResult =
  | { kind: 'no_rules' }
  | { kind: 'blocked'; rule: AppliedShippingRule }
  | {
      kind: 'priced';
      amount: number;
      applied: AppliedShippingRule[];
      /** True when at least one unit used the state-wise charge. */
      usedFallback: boolean;
      mode: ShippingCombineMode | 'order_rule';
    };

const isPaise = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const PIN = /^[1-8][0-9]{5}$/;

export const isOrderRule = (rule: Pick<ShippingRule, 'productIds' | 'categoryIds' | 'comboIds'>): boolean =>
  rule.productIds.length === 0 && rule.categoryIds.length === 0 && rule.comboIds.length === 0;

function placeMatches(rule: ShippingRule, pincode: string, state: IndianState): boolean {
  const hasPlace = rule.pincodes.length > 0 || rule.pincodeRanges.length > 0 || rule.states.length > 0;
  if (!hasPlace) return true;
  if (rule.pincodes.includes(pincode)) return true;
  if (rule.pincodeRanges.some((r) => pincode >= r.from && pincode <= r.to)) return true;
  return rule.states.includes(state);
}

function valueMatches(rule: ShippingRule, subtotal: number): boolean {
  if (rule.minOrderValue !== null && subtotal < rule.minOrderValue) return false;
  if (rule.maxOrderValue !== null && subtotal > rule.maxOrderValue) return false;
  return true;
}

/** A "cannot deliver" rule also looks inside a combo, so a product that cannot go somewhere cannot go there in a combo either. */
function blockMatches(rule: ShippingRule, unit: ShippingUnit): boolean {
  if (unitMatches(rule, unit)) return true;
  if (!unit.comboId) return false;
  return (unit.memberProductIds ?? []).some((p) => rule.productIds.includes(p)) || (unit.memberCategoryIds ?? []).some((c) => rule.categoryIds.includes(c));
}

function unitMatches(rule: ShippingRule, unit: ShippingUnit): boolean {
  if (unit.comboId) return rule.comboIds.includes(unit.comboId);
  if (rule.productIds.length > 0 && unit.productId && rule.productIds.includes(unit.productId)) return true;
  return rule.categoryIds.length > 0 && unit.categoryIds.some((c) => rule.categoryIds.includes(c));
}

const applied = (rule: ShippingRule, unit: string | null): AppliedShippingRule => ({
  id: rule.id,
  name: rule.name,
  amount: rule.blocked ? 0 : rule.charge,
  unit,
});

/**
 * Works out the delivery charge from the admin's rules.
 * `fallback` is the state-wise charge for this address (null when that state has no charge set: units that need it
 * then make the result `needs_fallback`, so the caller shows the "not configured" message).
 */
export function resolveShippingRules(input: {
  units: ShippingUnit[];
  pincode: string;
  state: IndianState;
  subtotal: number;
  rules: ShippingRule[];
  config: ShippingRuleConfig;
  fallback: number | null;
}): RuleShippingResult | { kind: 'needs_fallback' } {
  const { units, pincode, state, subtotal, config, fallback } = input;
  const rules = config.enabled
    ? input.rules
        .filter((r) => r.enabled && placeMatches(r, pincode, state) && valueMatches(r, subtotal))
        .sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id))
    : [];
  if (rules.length === 0) return { kind: 'no_rules' };

  // A "not deliverable" rule wins wherever it matches, whatever its priority: a charge never hides it.
  const orderRules = rules.filter(isOrderRule);
  const blockedOrder = orderRules.find((r) => r.blocked);
  if (blockedOrder) return { kind: 'blocked', rule: applied(blockedOrder, null) };
  for (const unit of units) {
    const blockedItem = rules.find((r) => r.blocked && !isOrderRule(r) && blockMatches(r, unit));
    if (blockedItem) return { kind: 'blocked', rule: applied(blockedItem, unit.key) };
  }

  const orderRule = orderRules[0];
  if (orderRule) return { kind: 'priced', amount: orderRule.charge, applied: [applied(orderRule, null)], usedFallback: false, mode: 'order_rule' };

  const charges: number[] = [];
  const used: AppliedShippingRule[] = [];
  let needsFallback = false;
  for (const unit of units) {
    const rule = rules.find((r) => !isOrderRule(r) && unitMatches(r, unit));
    if (rule) {
      charges.push(rule.charge);
      used.push(applied(rule, unit.key));
    } else if (!unit.freeShipping) needsFallback = true;
  }
  if (used.length === 0) return { kind: 'no_rules' };
  if (needsFallback) {
    if (fallback === null) return { kind: 'needs_fallback' };
    charges.push(fallback); // the state-wise charge is counted once for all units without a rule
  }
  const amount = config.mode === 'sum' ? charges.reduce((a, b) => a + b, 0) : Math.max(0, ...charges);
  return { kind: 'priced', amount, applied: used, usedFallback: needsFallback, mode: config.mode };
}

// ---------------------------------------------------------------- reading and checking admin input

/** Reads a saved rule defensively; returns null for a document that is not a usable rule. */
export function parseShippingRule(id: string, raw: unknown): ShippingRule | null {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as Record<string, unknown>;
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length > 0) : []);
  const ranges = Array.isArray(d.pincodeRanges)
    ? d.pincodeRanges.filter((r): r is PincodeRange => !!r && typeof r === 'object' && PIN.test(String((r as PincodeRange).from)) && PIN.test(String((r as PincodeRange).to)) && (r as PincodeRange).from <= (r as PincodeRange).to)
    : [];
  const blocked = d.blocked === true;
  if (!blocked && !isPaise(d.charge)) return null;
  return {
    id,
    name: typeof d.name === 'string' && d.name.trim() ? d.name.trim() : 'Delivery rule',
    enabled: d.enabled === true,
    priority: typeof d.priority === 'number' && Number.isFinite(d.priority) ? d.priority : 100,
    productIds: strings(d.productIds),
    categoryIds: strings(d.categoryIds),
    comboIds: strings(d.comboIds),
    pincodes: strings(d.pincodes).filter((p) => PIN.test(p)),
    pincodeRanges: ranges.map((r) => ({ from: r.from, to: r.to })),
    states: strings(d.states).map((s) => normalizeStateName(s)).filter((s): s is IndianState => s !== null),
    minOrderValue: isPaise(d.minOrderValue) ? d.minOrderValue : null,
    maxOrderValue: isPaise(d.maxOrderValue) ? d.maxOrderValue : null,
    charge: isPaise(d.charge) ? d.charge : 0,
    blocked,
  };
}

export function parseShippingRuleConfig(raw: unknown): ShippingRuleConfig {
  const d = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return { enabled: d.enabled === true, mode: d.mode === 'sum' ? 'sum' : 'highest' };
}

export const MAX_RULE_PINCODES = 5000;
export const MAX_RULE_RANGES = 1000;
export const MAX_SHIPPING_RULES = 200;

/**
 * Turns pasted or CSV text into PIN codes and ranges ("620001", "620001-620030", one per line or comma separated;
 * a header line or extra CSV columns are ignored). Bad entries are returned so the admin can fix them.
 */
export function parsePincodeList(text: string): { pincodes: string[]; ranges: PincodeRange[]; invalid: string[] } {
  const pincodes = new Set<string>();
  const ranges: PincodeRange[] = [];
  const invalid: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    for (const cell of line.split(/[,;\t]/)) {
      const v = cell.trim().replace(/^"|"$/g, '');
      if (!v || /^[a-z ]+$/i.test(v)) continue; // empty or a header word
      const range = v.match(/^(\d{6})\s*[-–to]+\s*(\d{6})$/i);
      if (range) {
        const [from, to] = [range[1], range[2]];
        if (PIN.test(from) && PIN.test(to) && from <= to) ranges.push({ from, to });
        else invalid.push(v);
      } else if (PIN.test(v) && isValidIndianPincode(v)) pincodes.add(v);
      else invalid.push(v);
    }
  }
  return { pincodes: [...pincodes], ranges, invalid };
}

/** Checks what an admin submitted. Returns the cleaned rule data or the first problem, in plain words. */
export function validateShippingRuleInput(input: unknown): { ok: true; rule: Omit<ShippingRule, 'id'> } | { ok: false; error: string } {
  if (!input || typeof input !== 'object') return { ok: false, error: 'Send the rule details.' };
  const d = input as Record<string, unknown>;
  if (typeof d.name !== 'string' || !d.name.trim() || d.name.length > 80) return { ok: false, error: 'Give the rule a short name (up to 80 letters).' };
  if (d.blocked !== true && !isPaise(d.charge)) return { ok: false, error: 'Enter the delivery charge in rupees (0 for free).' };
  if (isPaise(d.charge) && d.charge > 10_000_00) return { ok: false, error: 'A delivery charge above ₹10,000 looks like a mistake.' };
  for (const key of ['minOrderValue', 'maxOrderValue'] as const) {
    if (d[key] !== null && d[key] !== undefined && !isPaise(d[key])) return { ok: false, error: 'Order value limits must be whole amounts.' };
  }
  if (isPaise(d.minOrderValue) && isPaise(d.maxOrderValue) && d.minOrderValue > d.maxOrderValue) return { ok: false, error: 'The minimum order value is above the maximum.' };
  const rawPins = Array.isArray(d.pincodes) ? d.pincodes : [];
  const badPin = rawPins.find((p) => typeof p !== 'string' || !PIN.test(p));
  if (badPin !== undefined) return { ok: false, error: `"${String(badPin)}" is not a 6-digit PIN code.` };
  if (rawPins.length > MAX_RULE_PINCODES) return { ok: false, error: `A rule can hold up to ${MAX_RULE_PINCODES} PIN codes. Use PIN ranges for more.` };
  const rawStates = Array.isArray(d.states) ? d.states : [];
  const badState = rawStates.find((s) => !normalizeStateName(s));
  if (badState !== undefined) return { ok: false, error: `"${String(badState)}" is not a state or union territory.` };
  const rawRanges = Array.isArray(d.pincodeRanges) ? d.pincodeRanges : [];
  if (rawRanges.length > MAX_RULE_RANGES) return { ok: false, error: `A rule can hold up to ${MAX_RULE_RANGES} PIN ranges.` };
  for (const r of rawRanges) {
    const from = (r as PincodeRange)?.from;
    const to = (r as PincodeRange)?.to;
    if (!PIN.test(String(from)) || !PIN.test(String(to)) || from > to) return { ok: false, error: 'Each PIN range needs a start and end PIN, start first.' };
  }
  if (d.priority !== undefined && (typeof d.priority !== 'number' || !Number.isInteger(d.priority) || d.priority < 0 || d.priority > 9999)) {
    return { ok: false, error: 'Priority must be a whole number from 0 to 9999.' };
  }
  const rule = parseShippingRule('new', { ...d, enabled: d.enabled !== false });
  if (!rule) return { ok: false, error: 'Rule could not be read.' };
  const ids = (v: unknown) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
  if (ids(d.productIds).length + ids(d.categoryIds).length + ids(d.comboIds).length > 500) return { ok: false, error: 'Too many products, categories or combos in one rule.' };
  const { id: _id, ...rest } = rule;
  void _id;
  return { ok: true, rule: rest };
}
