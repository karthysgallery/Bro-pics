# KarthysGallery transformation: final report (2026-12-02)

**Where the work is:**
- Branch `feat/shop-transformation`, built on top of `feat/pdp-conversion` (the cart-recovery work).
- **Nothing is pushed or deployed.** Everything was tested on the local emulators with test data only. No real customer was messaged and no live data was changed.

The audit is in `docs/transformation-audit.md`.

**Owner decisions (2026-12-02):**
- Mixed carts pay the highest delivery charge.
- The reference combos show no crossed-out price.
- The first-order offer is built but off.
- No visual redesign; only useful features.

## A. What existed before

Most of the brief already existed in some form:
- reviews with photos and moderation
- state-wise shipping
- coupons
- categories with subcategories and SEO
- the combo builder
- the personalization engine
- WhatsApp Cloud API with consent and STOP
- Meta Pixel plus server Purchase events
- the admin dashboard
- staff roles

The work below fills the gaps.

## B. Features and status

| Area | What was built | Status |
|---|---|---|
| Delivery rules | Charges by product, category, combo, PIN, PIN range, state and order value; "cannot deliver"; highest-only or add-up; each order keeps its charge. Admin → Delivery → Delivery rules. Edits need owner/admin. | Implemented and tested. Waiting for admin configuration: no rules exist yet, so checkout charges as today. |
| Offers | First order only, customer groups (new, returning, high value, inactive, left a cart), automatic offers, excluded products, real end-time countdown at checkout. Counted across every account with the same WhatsApp number. | Implemented and tested. Waiting for admin configuration: no offer created. |
| Categories | Product count per category; move all products before archiving (archive was already blocked while products are on sale). | Implemented and tested. |
| Combos | Size breakdown on combo cards. Script `scripts/seed/src/reference-combo-drafts.ts` creates Combos A/B/C as drafts (₹1,499 / ₹999 / ₹1,799, no crossed-out price). | Card: implemented and tested. Combos waiting for admin configuration: they need one frame product with the 12x8, 8x6, 6x4 and 4x3 sizes. |
| Reviews | Videos (file type checked from the file itself, 25 MB, 2 per review); customer edit (goes back to waiting); Report; Helpful; shop reply; Hidden status; per-review history. Public pages no longer receive account ids, order ids or staff notes. | Implemented and tested. |
| WhatsApp choices | Separate switches in My account: offers, suggestions, cart reminders; time, source and wording recorded; STOP turns all off. Campaigns need "offers"; cart reminders need "cart reminders". | Implemented and tested. |
| Cart and payment reminders | Built 2026-12-01 (see `docs/abandoned-cart-report.md`). | Waiting for Meta approval (4 templates) and the owner's go-ahead. |
| Welcome / "you viewed this" WhatsApp messages | Template drafts only (setup guide, Step 12). | Not implemented: needs owner approval and Meta-approved templates first. |
| Meta | Server copies of AddToCart and InitiateCheckout with the Pixel's event id; duplicate InitiateCheckout fixed; Admin → Marketing → Meta events (sent / not sent / failed with a plain reason). AddPaymentInfo stays browser-only. | Implemented and tested. Waiting for deploy: the new function `metaMirrorOnQueued` must be deployed. |
| Product page | Recently viewed, related and frequently bought together already existed. The PIN checker now shows that frame's real delivery charge (or "cannot deliver"), using the same rules as checkout. | Implemented and tested. |
| Dashboard | Last 7/30/90 days: sales, delivery income, discounts and top coupons, carts recovered after a reminder (each counted once), reviews, unpaid orders. Real records only. | Implemented and tested. |
| Footer | "Made by JASkrypt Techverse", linking to jaskrypt.studio. | Implemented and tested. |
| Visual redesign | Not done, by the owner's choice. | Not implemented. |

## C. Database changes

Firestore has no schema migrations. Every change adds optional fields or new collections; no existing record is rewritten.

**New collections:**
- `shippingRules`, `shippingRuleConfig/settings`
- `offerConfig/segments`
- `reviewReports`, `reviewVotes`, `reviews/{id}/history`

**`metaEvents` (existing):** now also holds browser-event copies. The visitor's IP and browser name are deleted after sending.

**New optional fields:**
- coupons: `name`, `description`, `segments`, `firstOrderOnly`, `autoApply`, `excludedProductIds`
- orders: `shippingDetail.rules`, `shippingDetail.mode`
- reviews: `videos`, `reply`, `helpfulCount`, `reportCount`, `editedAt`, status `hidden`
- customers: `consent.topics.*`

**Rules:** every new collection is closed to browsers (default deny). The server reads and writes them.

## D. What customers can now do

- See the real delivery charge for a PIN on the product page.
- Get an automatic offer with its true end time at checkout.
- Add videos to reviews, edit their reviews, mark reviews helpful and report bad ones.
- Choose which WhatsApp promotions they receive.

## E. What admins can now manage

- Delivery rules.
- Offer groups, automatic and first-order offers, excluded products.
- Moving a category's products.
- Review replies, hiding and history.
- Meta events.
- Dashboard period numbers.
- The combo draft script (run by us or the owner).

## F. WhatsApp setup

Waiting for the owner and Meta:
1. Submit the 4 cart-reminder templates (Marketing).
2. Subscribe the webhook `messages` field.
3. Approve the checkout box wording.

The optional welcome and offer-ending drafts are in `docs/WHATSAPP_META_SETUP_GUIDE.md`, Step 12. No production message automation is on.

## G. Meta setup

- **Pixel:** live since 2026-11-17.
- **CAPI Purchase:** live.
- **New server copies:** start after the function deploy.
- **Verification steps:** setup guide, Step 12.
- **To change before 21 Jan 2027:** Graph API v21.0 in `meta-capi.ts`.

## H. Testing

**Automated tests (all pass, run 2026-12-02):**
- web 2,346
- shared 865
- functions 95
- emulator (WhatsApp, recovery, consent) 130
- typecheck clean for web, shared and functions
- production build passes

**Browser checks on the local emulator shop:**
- delivery rules admin
- automatic and first-order offer at checkout, including the same-phone block
- category move
- combo drafts
- the full review flow (create, approve, reply, report, edit, hide, video sniffing)
- product page review display without ids
- PIN checker answers
- Meta events page
- dashboard numbers

**Fixed during testing:**
- The product page broke when review videos used a server-only helper.
- A recovery test depended on the time of day.
- Several security-review findings, each fixed in its own commit.

**Not tested:**
- Real WhatsApp sending.
- Real Meta delivery of the new copies (the function is not deployed).
- Live data.
- A combo built from real 12x8/8x6/6x4/4x3 sizes (the shop has no such product yet).

## I. Deployment (when the owner says "push")

1. Push. The web app deploys on its own.
2. `firebase deploy --only firestore:indexes` (from the recovery work), and wait until the indexes are built.
3. Deploy functions:
   - the recovery functions (see `docs/abandoned-cart-report.md`)
   - `metaMirrorOnQueued`
4. After deploying, check:
   - Admin → Delivery rules shows empty and checkout charges as before
   - Admin → Meta events lists Purchase events
   - the product page PIN checker works
5. Optional: run the combo draft script against the live project with the chosen product id.

## J. Remaining work and approvals

**Owner:**
- say "push"
- approve the checkbox wording
- submit the templates and subscribe the webhook
- pick the combo frame product
- say "enable recovery live"

**Not built:**
- welcome and product-view WhatsApp automations (need approval)
- a "configurable" duplicate-review policy (today: one review per product per account, editable)
- price history records

**Known limits:**
- Only one coupon or offer per order (no stacking).
- The dashboard counts online orders only (not shop-counter bills).
