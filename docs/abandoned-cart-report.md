# Abandoned cart & payment recovery: final report (2026-12-01)

Branch `feat/pdp-conversion`, commits `9e32e37` and `b4f6017`. **Not pushed and not deployed.** Everything was tested on the local emulators with fake customers only. No real customer was messaged.

## Status by phase

| # | Phase | Status |
|---|---|---|
| 1 | Audit | Done. See `docs/abandoned-cart-audit.md`. |
| 2 | Data model | Done. `cartRecoveries` holds one active record per customer. `recoveryTokens` stores token hashes only. `cartRecoveryConfig/settings` is private: no client access, unlike `settings/`. |
| 3 | Segments | Done. Abandoned cart, abandoned checkout, failed payment, pending payment, recovered, expired, plus "Still shopping" for carts that aren't abandoned yet. Failed payment comes only from the Razorpay webhook (server). |
| 4 | Secure link | Done. A random 32-byte token; only its SHA-256 hash is stored. It expires after 7 days (configurable) and only works for the account it belongs to. The link merges into the current cart and never signs anyone in. The URL contains no ids or phone numbers, and after the first load the token moves out of the address bar. |
| 5 | WhatsApp | Code done: official Cloud API only, consent required, STOP handled by the existing webhook, retries with backoff. **Waiting on the owner:** template approval and the Meta webhook subscription. |
| 6 | Reminders | Done. Defaults are 45 min, 24 h and 48 h, at most 3, set in Admin. The cart, the order, Razorpay and consent are re-checked before every send. Each step is claimed once (`rec_{id}_{step}`). Quiet hours are 21:00–09:00 IST, and a missed reminder is skipped rather than sent late. |
| 7 | Templates | Drafts done (4, below and in Admin → Cart recovery → Message templates). **Owner** submits them in WhatsApp Manager. |
| 8 | Admin | Done. Admin → Orders & Production → **Cart recovery**: cards, tabs, search, period selector, details per customer, and actions:<br>• Open WhatsApp chat<br>• Mark contacted<br>• Send reminder now (asks first)<br>• Copy continue link<br>• Stop reminders<br>• Settings<br>Real data only. |
| 9 | Purchase detection | Done. A paid order closes the record at once. It counts as "recovered" only if the cart was really abandoned; a quick purchase is just a sale and is not counted. |
| 10 | Meta | Done: Purchase dedup verified (browser and server both use `purchase_{orderId}`); AddToCart now has an event id; the Pixel never sees `/continue`. **Correction (2026-12-02):** this report first said InitiateCheckout "was missing". It already existed (`CheckoutStartEvent`); the extra one added here made checkout send it twice. Fixed on branch `feat/shop-transformation`, which also adds the server (CAPI) copies of AddToCart and InitiateCheckout. |
| 11 | Security | Done:<br>• Tokens are hashed and expire.<br>• A link works only for its owner.<br>• Rate limits are on every new route.<br>• Staff permissions: viewing needs customers:read; send, stop and settings need marketing:whatsapp.<br>• No secrets in code: the functions read Razorpay and WhatsApp keys from Secret Manager.<br>• Error text is cleaned of tokens before it is logged. |
| 12 | Tests | Done. 21 rule tests and 13 emulator flow tests (including one for two sweeps running at once), plus browser QA. Full suites pass: web 2318, shared 841, functions 91. |
| 13 | Report | This file. |

## Safety switches (all OFF until the owner says "enable recovery live")

1. `RECOVERY_MODE=off` in `functions/.env.bropics-app`: the server sends nothing. `mock` runs every check but sends nothing; `live` sends real messages.
2. `RECOVERY_TEST_RECIPIENTS`: while it is set, live messages go only to those numbers.
3. Admin → Settings → **Automatic reminders**: off by default.
4. Admin → Settings → **Ask for WhatsApp permission at checkout**: off by default, until the wording is approved.

Pending-payment customers are never messaged automatically: money may still be on its way. Staff see them in the admin page instead.

## The 20 test cases

| # | Case | How it was checked | Result |
|---|---|---|---|
| 1 | Adding to cart starts one record; edits update it | emulator test | Pass |
| 2 | Emptying the cart closes the record | emulator test | Pass |
| 3 | Reminder 1 is sent once, even with two sweeps at the same moment | emulator test (concurrent) | Pass |
| 4 | Only the token's hash is stored, never the token | emulator test | Pass |
| 5 | No WhatsApp permission: nothing sent, reason logged | emulator test | Pass |
| 6 | RECOVERY_MODE off: nothing sent, no step used up | emulator test | Pass |
| 7 | Checkout, then webhook failure, gives the payment-retry template | emulator test | Pass |
| 8 | Razorpay shows a payment in progress: wait, never "failed" | emulator + rule test | Pass |
| 9 | Paying stops all reminders; marked recovered after a reminder | emulator test | Pass |
| 10 | A paid order the record didn't know about still stops the reminder | emulator test | Pass |
| 11 | STOP after reminder 1 blocks reminders 2 and 3 | emulator test | Pass |
| 12 | Never more than 3 reminders; then it expires and the link stops working | emulator test | Pass |
| 13 | Restore works only for the owner, merges without duplicates | emulator test + browser | Pass |
| 14 | Wrong account gets a clear refusal | browser | Pass |
| 15 | A quick purchase is not counted as a recovery | emulator test | Pass |
| 16 | Emptying and refilling doesn't restart reminders; Stop blocks new ones | emulator test | Pass |
| 17 | A clear WhatsApp rejection (rate limit) is retried; a permanent error or a timeout is not (it may already have been delivered) | emulator test | Pass |
| 18 | Quiet hours, the missed-reminder rule and the test-number list | rule tests | Pass |
| 19 | Link page shows no personal data; no tracking; noindex; bad links refused | browser | Pass |
| 20 | Checkout box records consent with its wording; hidden while its switch is off; Admin settings save | browser + emulator read | Pass |

## Message templates to submit (WhatsApp Manager → Marketing, English)

Each has a URL button `https://karthysgallery.in/continue/{{1}}` and the footer "Reply STOP to stop these messages".

1. **karthys_cart_reminder**: "Hi {{1}}, your {{2}} is still waiting in your KarthysGallery cart. Your photos and design are saved. Tap below to continue your order." Button: Continue your order.
2. **karthys_checkout_reminder**: "Hi {{1}}, you were one step away from ordering {{2}} (₹{{3}}). Your design is saved. Tap below to finish your order whenever you are ready." Button: Continue your order.
3. **karthys_payment_retry**: "Hi {{1}}, your payment of ₹{{3}} for {{2}} did not go through, and no money was taken for this order. Your design is saved. Tap below to try again." Button: Try payment again.
4. **karthys_cart_last_reminder**: "Hi {{1}}, a last reminder: your {{2}} is saved for a few more days. Need help with photos or sizes? Just reply to this message." Button: Continue your order.

## Go-live order (when the owner approves)

1. Push. The website then shows Admin → Cart recovery and the link page; the checkout box stays hidden.
2. `firebase deploy --only firestore:indexes`, and wait until the indexes are built. **The indexes must be built before the functions are deployed.**
3. `firebase deploy --only functions:recoveryOnCartWrite,functions:recoveryOnOrderWrite,functions:recoverySweep`. These need access to `razorpay-key-id` and `razorpay-key-secret`. Mode stays off, so records start filling and nothing is sent.
4. The owner submits the 4 templates and turns on the Meta webhook (`messages` field, URL `https://karthysgallery.in/api/webhooks/whatsapp`).
5. Turn on the checkout box in Admin.
6. Test: set `RECOVERY_MODE=live` with `RECOVERY_TEST_RECIPIENTS=<owner's number>`, redeploy the sweep, and send one reminder with "Send reminder now".
7. Owner says go: clear the test numbers, redeploy, and turn on Automatic reminders.
