import { hasAnalyticsConsent } from './consent';
import { metaPixelReady } from './meta-pixel';

/**
 * Sends a copy of a browser Pixel event to the shop's server, which passes it to Meta's Conversions API with the SAME
 * event id, so Meta counts it once. Only after the visitor allowed ad measurement and while the Pixel is running;
 * best effort (never blocks or breaks the page). The server adds nothing personal unless the customer is signed in.
 */
export function mirrorMetaEvent(
  event: 'AddToCart' | 'InitiateCheckout',
  eventId: string,
  data: { contentIds: string[]; valuePaise: number; numItems: number; contents: Array<{ id: string; quantity: number; itemPricePaise: number }> },
  idToken?: string | null
): void {
  if (typeof window === 'undefined' || !hasAnalyticsConsent() || !metaPixelReady()) return;
  const cookie = (name: string) => document.cookie.split('; ').find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1);
  try {
    void fetch('/api/meta/event', {
      method: 'POST',
      keepalive: true,
      headers: { 'Content-Type': 'application/json', ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}) },
      body: JSON.stringify({ event, eventId, ...data, sourcePath: window.location.pathname, fbp: cookie('_fbp'), fbc: cookie('_fbc'), consent: true }),
    }).catch(() => undefined);
  } catch {
    /* tracking never breaks the shop */
  }
}
