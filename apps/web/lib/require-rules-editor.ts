import 'server-only';
import { requirePermission } from './require-permission';

/**
 * Delivery rules set prices customers pay and can block delivery, so editing them needs BOTH settings:write and
 * shipping:write (today: owner and admin only; floor staff and marketing hold just one of the two).
 */
export async function requireRulesEditor(request: Request): Promise<{ ok: true; uid: string } | { ok: false; status: 401 | 403 }> {
  const settings = await requirePermission(request, 'settings:write');
  if (!settings.ok) return settings;
  const shipping = await requirePermission(request, 'shipping:write');
  return shipping.ok ? settings : shipping;
}
