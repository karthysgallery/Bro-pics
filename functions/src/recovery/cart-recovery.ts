import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { defineSecret, defineString } from 'firebase-functions/params';
import { logger } from 'firebase-functions';
import { getFirestore } from 'firebase-admin/firestore';
import { MockTransport, transportFromEnv, type WhatsAppTransport } from '@bro-pics/shared/src/whatsapp/service';
import { razorpayProbe, runRecoverySweep, syncFromCart, syncFromOrder } from '@bro-pics/shared/src/recovery/recovery-service';
import { waAccessToken, waPhoneNumberId } from '../whatsapp/transport-config';

/**
 * Abandoned cart & payment recovery.
 *
 *  - recoveryOnCartWrite / recoveryOnOrderWrite keep one record per customer up to date from server-side changes only.
 *  - recoverySweep (every 10 minutes) sends the due reminders after re-checking the cart, the order, Razorpay and the
 *    customer's WhatsApp permission.
 *
 * Its OWN switch, separate from the order messages: RECOVERY_MODE = off (default) | mock | live.
 *   off  → records are kept for the Admin screen; nothing is ever sent.
 *   mock → the full flow runs and is logged, but nothing reaches WhatsApp.
 *   live → real WhatsApp, and while RECOVERY_TEST_RECIPIENTS is set, ONLY to those numbers.
 * Automatic sending also needs Admin → Cart recovery → "Automatic reminders" switched on.
 */
export const recoveryMode = defineString('RECOVERY_MODE', { default: 'off' });
export const recoveryTestRecipients = defineString('RECOVERY_TEST_RECIPIENTS', { default: '' });
const razorpayKeyId = defineSecret('razorpay-key-id');
const razorpayKeySecret = defineSecret('razorpay-key-secret');

const LINK_BASE = 'https://karthysgallery.in/continue/';

function mode(): 'off' | 'mock' | 'live' {
  const m = recoveryMode.value().trim().toLowerCase();
  return m === 'live' || m === 'mock' ? m : 'off';
}

function transport(m: 'off' | 'mock' | 'live'): WhatsAppTransport {
  if (m !== 'live') return new MockTransport();
  return transportFromEnv({ WHATSAPP_MODE: 'cloud', WHATSAPP_PHONE_NUMBER_ID: waPhoneNumberId.value(), WHATSAPP_ACCESS_TOKEN: waAccessToken.value() });
}

export const recoveryOnCartWrite = onDocumentWritten({ document: 'carts/{userId}', region: 'asia-south1', retry: false }, async (event) => {
  try {
    const after = event.data?.after.data() as { items?: unknown } | undefined;
    const outcome = await syncFromCart(getFirestore(), event.params.userId, after?.items ?? []);
    if (outcome !== 'none') logger.info('Cart recovery record', { outcome });
  } catch (err) {
    logger.error('Cart recovery (cart) failed; the cart is unaffected', { error: String(err).slice(0, 200) });
  }
});

export const recoveryOnOrderWrite = onDocumentWritten({ document: 'orders/{orderId}', region: 'asia-south1', retry: false }, async (event) => {
  try {
    const before = event.data?.before.data();
    const after = event.data?.after.data();
    const outcome = await syncFromOrder(getFirestore(), event.params.orderId, before, after);
    if (outcome !== 'none') logger.info('Cart recovery record (order)', { orderId: event.params.orderId, outcome });
  } catch (err) {
    logger.error('Cart recovery (order) failed; the order is unaffected', { orderId: event.params.orderId, error: String(err).slice(0, 200) });
  }
});

export const recoverySweep = onSchedule(
  { schedule: 'every 10 minutes', region: 'asia-south1', timeZone: 'Asia/Kolkata', timeoutSeconds: 300, secrets: [waAccessToken, razorpayKeyId, razorpayKeySecret] },
  async () => {
    const m = mode();
    const allowedPhones = recoveryTestRecipients.value().split(',').map((p) => p.trim()).filter(Boolean);
    const result = await runRecoverySweep({
      db: getFirestore(),
      mode: m,
      transport: transport(m),
      allowedPhones,
      probePayment: razorpayProbe(razorpayKeyId.value(), razorpayKeySecret.value()),
      linkBase: LINK_BASE,
      language: process.env.WHATSAPP_TEMPLATE_LANGUAGE || 'en',
      env: process.env,
    });
    logger.info('Cart recovery sweep', { mode: m, ...result });
  }
);
