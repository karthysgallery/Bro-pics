import 'server-only';
import type { Firestore } from 'firebase-admin/firestore';
import { MAX_SHIPPING_RULES, parseShippingRule, parseShippingRuleConfig, type ShippingRule } from '@bro-pics/shared';

/** The admin's delivery rules, or null while they are switched off (then only the state-wise charges apply). */
export async function loadShippingRules(db: Firestore): Promise<{ config: ReturnType<typeof parseShippingRuleConfig>; rules: ShippingRule[] } | null> {
  const configSnap = await db.collection('shippingRuleConfig').doc('settings').get();
  const config = parseShippingRuleConfig(configSnap?.exists ? configSnap.data() : null);
  if (!config.enabled) return null;
  const snap = await db.collection('shippingRules').limit(MAX_SHIPPING_RULES).get();
  const rules = snap.docs.map((d) => parseShippingRule(d.id, d.data())).filter((r): r is ShippingRule => r !== null);
  return rules.length > 0 ? { config, rules } : null;
}

/** Each category's parent chain, so a rule on "Collage Frames" also covers its subcategories. */
export async function categoryParents(db: Firestore, categoryIds: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  for (const start of new Set(categoryIds)) {
    const chain: string[] = [];
    let current: string | null = start;
    for (let depth = 0; current && depth < 5; depth++) {
      const snap = await db.collection('categories').doc(current).get();
      const parentId: unknown = snap.exists ? (snap.data() as { parentId?: unknown }).parentId : null;
      current = typeof parentId === 'string' && parentId && !chain.includes(parentId) && parentId !== start ? parentId : null;
      if (current) chain.push(current);
    }
    out.set(start, chain);
  }
  return out;
}
