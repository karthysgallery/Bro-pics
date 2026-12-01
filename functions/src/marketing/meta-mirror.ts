import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { logger } from 'firebase-functions/v2';
import { FieldValue, getFirestore, type Firestore } from 'firebase-admin/firestore';
import { META_MAX_EVENT_AGE_S, buildMirrorEvent, sendCapiEvents, type MirrorEventInput, type MirroredEvent } from '@bro-pics/shared/src/marketing/meta-capi';
import { metaCapiToken } from './meta-purchase';

/**
 * Sends the server copy of a browser AddToCart / InitiateCheckout (queued in metaEvents by the web app) to Meta's
 * Conversions API, with the same event id as the Pixel's. One attempt: these events are not worth retrying, and a
 * duplicate is merged by Meta anyway. The visitor's IP and browser name are removed once the event is handled.
 */
export async function processMirrorEvent(db: Firestore, id: string, deps: { token: string; send?: typeof sendCapiEvents; nowS?: number }): Promise<'sent' | 'skipped' | 'failed' | 'disabled'> {
  const ref = db.collection('metaEvents').doc(id);
  const snap = await ref.get();
  const doc = snap.data() as { kind?: string; status?: string; eventName?: MirroredEvent; eventTimeS?: number; input?: Omit<MirrorEventInput, 'event' | 'eventId' | 'eventTimeS'> } | undefined;
  if (!doc || doc.kind !== 'mirror' || doc.status !== 'queued' || !doc.eventName || !doc.input || !doc.eventTimeS) return 'skipped';
  const forget = { 'input.clientIp': FieldValue.delete(), 'input.userAgent': FieldValue.delete() };

  const settings = (await db.collection('settings').doc('marketing').get()).data() as { metaEnabled?: boolean; metaPixelId?: string; metaTestEventCode?: string } | undefined;
  const pixelId = settings?.metaPixelId ?? '';
  if (!settings?.metaEnabled || !/^\d{10,20}$/.test(pixelId) || deps.token.trim().length < 20) {
    await ref.update({ status: 'skipped', reason: 'disabled', updatedAt: new Date(), ...forget });
    return 'disabled';
  }
  const nowS = deps.nowS ?? Math.floor(Date.now() / 1000);
  if (nowS - doc.eventTimeS > META_MAX_EVENT_AGE_S) {
    await ref.update({ status: 'skipped', reason: 'too_old', updatedAt: new Date(), ...forget });
    return 'skipped';
  }
  try {
    const reply = await (deps.send ?? sendCapiEvents)({
      pixelId,
      accessToken: deps.token,
      events: [buildMirrorEvent({ ...doc.input, event: doc.eventName, eventId: id, eventTimeS: doc.eventTimeS })],
      testEventCode: settings.metaTestEventCode || undefined,
    });
    await ref.update({ status: 'sent', sentAt: new Date(), attempts: 1, eventsReceived: reply.events_received ?? null, fbtraceId: reply.fbtrace_id ?? null, test: Boolean(settings.metaTestEventCode), updatedAt: new Date(), ...forget });
    return 'sent';
  } catch (err) {
    await ref.update({ status: 'failed_permanent', attempts: 1, lastError: String(err).replace(/access_token=[^&\s]+/g, 'access_token=***').slice(0, 500), updatedAt: new Date(), ...forget });
    return 'failed';
  }
}

export const metaMirrorOnQueued = onDocumentCreated({ document: 'metaEvents/{id}', region: 'asia-south1', retry: false, secrets: [metaCapiToken] }, async (event) => {
  const data = event.data?.data() as { kind?: string } | undefined;
  if (data?.kind !== 'mirror') return; // Purchase documents are handled by metaPurchaseOnPaid
  const outcome = await processMirrorEvent(getFirestore(), event.params.id, { token: metaCapiToken.value() ?? '' });
  if (outcome !== 'disabled') logger.info('Meta browser-event copy', { id: event.params.id, outcome });
});
