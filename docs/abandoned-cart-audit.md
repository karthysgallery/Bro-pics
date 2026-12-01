# Abandoned cart & payment recovery: Phase 1 audit (2026-12-01)

This is what the live code does today. Nothing has been changed yet.

## What already exists (we reuse it)

| Area | Today | Where |
|---|---|---|
| Cart | Signed-in customers have a server cart at `carts/{uid}` (max 50 lines). The browser rewrites the whole doc as `{ items }` on every change, with **no timestamp**. Guests keep a cart in the browser only (`bropics_guest_cart`), with no phone number. | `apps/web/lib/cart-context.tsx`, `firestore.rules` |
| Checkout | Needs sign-in by WhatsApp OTP, so every checkout customer has a verified phone number. It creates an order in `pending_payment` with the address (and phone) and a Razorpay order. A retry with the same inputs reuses the pending order; changed inputs cancel the older pending order. | `app/api/checkout/create-order/route.ts` |
| Payment truth | The Razorpay webhook is signature-checked. `payment.captured` marks the order paid and clears the cart. `payment.failed` sets `paymentStatus: 'failed'` and leaves the order in `pending_payment`, so a later successful retry still becomes paid. Nothing trusts the browser redirect. | `functions/src/webhooks/razorpay.ts`, `packages/shared/src/payments/*` |
| Admin "avoided payment" | Admin → Orders → Payments has tabs for Failed (Razorpay reported a failure), Awaiting payment (`pending_payment`), Paid and Refunded, plus a "Check with Razorpay" button. | `app/admin/orders/payments/page.tsx`, `/api/admin/orders/overview` |
| Unpaid clean-up | `releaseUnpaidStock` (hourly) releases stock held by unpaid orders. `reconcileStuckOrders` (every 15 min) fixes orders that were paid while the webhook was missed. | `functions/src/billing/stock-release.ts`, `functions/src/reconciliation/*` |
| WhatsApp sending | Official Cloud API (Graph v21.0). Order messages (`whatsappOnOrderChange`) are sent once per order and event: the send is claimed in a transaction (`wa_{order}_{event}`), retried with backoff, and logged to `whatsappMessages`. `WHATSAPP_MODE` is on in production. | `packages/shared/src/whatsapp/order-sender.ts`, `functions/src/whatsapp/*` |
| Consent | `customers/{id}.consent` holds two separate states, **transactional** and **marketing**. Marketing needs a recorded opt-in. The suppression list is `whatsappSuppressions`. | `packages/shared/src/whatsapp/consent.ts` |
| WhatsApp webhook | Already built: it checks the Meta signature, records sent/delivered/read/failed, and handles **STOP** (marketing opt-out plus suppression) and **START**. The verify token and app secret are set on Cloud Run. | `app/api/webhooks/whatsapp/route.ts` |
| Meta | Pixel events: PageView, ViewContent, AddToCart, CustomizeProduct, AddPaymentInfo, Purchase. CAPI sends **Purchase only** (`purchase_{orderId}` event id, so it merges with the browser event). | `lib/meta-pixel.ts`, `functions/src/marketing/meta-purchase.ts` |
| Scheduled jobs | Firebase scheduled functions (`onSchedule`, asia-south1). Functions are deployed by hand, not by a git push. | `functions/src/**` |
| Photo retention | Uploads and customizations are deleted after 30 days, so a 7-day recovery link is safe. | `functions/src/cleanup/cleanup-stale-sessions.ts` |

## Gaps the new system must close

1. **No way to tell when a cart was left.** The cart doc has no time, and anything the server added to it would be erased on the next cart change. A separate `cartRecoveries` collection is needed, filled by a server trigger on cart and order changes.
2. **No customer opt-in for reminders.** Today, customers can only become `opted_in` through staff or a START reply. Abandoned-cart messages are Marketing in Meta's rules, and STOP only switches off marketing. So reminders must require a marketing opt-in, which means a new, unticked box at checkout. Until customers tick it, almost nobody can be sent a reminder. That is correct, not a bug.
3. **The recovery job needs its own off switch.** Order messages are already live, so a new job must not send just because `WHATSAPP_MODE` is on. It needs a new `RECOVERY_MODE` (default **off**), its own test-number list, and an Admin on/off setting.
4. **No secure "continue your order" link.** Needed: a random token with only its hash stored, a 7-day expiry, and no ids or phone numbers in the URL. The link never signs anyone in.
5. **Meta:** `InitiateCheckout` is listed but never sent. AddToCart has no event id. CAPI has no InitiateCheckout. All of this is fixable without contact data.
6. **Guest carts cannot be recovered** (no phone number, and the cart lives in the browser only). Out of scope by design: we do not collect numbers from tracking.
7. **WhatsApp templates:** only `karthys_auth_otp` is approved. The recovery templates must be submitted in WhatsApp Manager by the owner.

## Plan (built and tested on emulators first; nothing sent live)

- `cartRecoveries/{id}`: one active record per customer, with segment `abandoned_cart` / `abandoned_checkout` / `failed_payment` / `pending_payment` / `recovered` / `expired`, value, items snapshot, reminder steps, opt-out, and token hash.
- Triggers: a cart change starts or refreshes the record. Order created → checkout. Webhook `paymentStatus: failed` → failed. Paid → recovered, and all reminders are cancelled.
- Scheduler every 10 min: before each send it re-reads the cart, order and consent, and for failed or pending orders checks Razorpay. It sends at most 3 messages per record (steps at 45 min, 24 h and 48 h, configurable). Each step is claimed once (`rec_{id}_{step}`).
- `/continue/{token}`: shows the items and asks the customer to sign in with OTP. It then merges the items into their cart. The old Razorpay order is never reused, and prices are always recalculated.
- Admin → "Cart recovery": cards, tabs, filters, and actions (send now with confirmation, mark contacted, stop, copy link). It shows real data only.

## Owner steps before going live (none of these block testing)

1. Approve the checkbox wording.
2. Submit the 4 templates in WhatsApp Manager (category Marketing). Marketing messages are paid from the WhatsApp wallet.
3. In the Meta app, subscribe the webhook to `messages` (the URL is `https://karthysgallery.in/api/webhooks/whatsapp`).
4. Say "enable recovery live". Until then, `RECOVERY_MODE` stays off.
