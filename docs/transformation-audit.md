# KarthysGallery transformation brief: Phase 0 audit (2026-12-01)

Branch `feat/shop-transformation`, started from `feat/pdp-conversion` at `c6133ec` (the cart-recovery commits, still unpushed). `origin/master` is `31eb692`.

**Stack:**
- Next.js app router (`apps/web`) on Cloud Run, behind Firebase Hosting.
- Firestore (no SQL or ORM; "migrations" = new optional fields and collections, never rewrites).
- Cloud Functions (`functions/`).
- Shared pure and firebase-admin code (`packages/shared`).
- Print renderer (`apps/print-render`).
- Razorpay for payments.
- Official WhatsApp Cloud API.
- Meta Pixel and CAPI.

Most of what the brief asks for already exists. This audit records, per feature, what is there, what is missing, and what the work is. Firestore has no schema migrations: every change below adds optional fields or new collections, so old documents keep working.

## Feature dependency map

```
Customer identity (verified phone -> customers/p<digits>)
 ├─ Consent (customers.consent.*) ── WhatsApp sends (order, campaigns, cart recovery)
 ├─ Offer segments (first order, returning, high value, abandoned cart...) ── Coupon engine ── Checkout pricing
 └─ Verified purchase ── Reviews
Cart lines (product, categories, combo) ─┬─ Shipping rules engine ── Checkout pricing ── Order snapshot
                                         └─ Coupon eligibility
Checkout pricing = ONE server function (order-pricing.ts) shared by the checkout preview (checkout-calc.ts)
Paid order (Razorpay webhook / verify) ── Purchase (Pixel + CAPI), cart recovery close, coupon usage, review eligibility
```

## Per feature

### Phase 1: product reviews

**Existing:**
- `reviews` collection (`schemas/review.ts`) with statuses pending, approved and rejected.
- `isVerified` is set from a paid order on the server.
- Customer photos (`/api/reviews/photos`), display name and optional title.
- Account page (`/account/reviews`).
- Admin `/admin/reviews` with a filter, photos, approve, reject (also used to hide), delete and featured.
- Product pages show only approved reviews, with an average and count.

**Missing:**
- videos
- customer edit
- a "report" button
- "helpful" votes
- admin reply
- a separate `hidden` status
- moderation history
- file-content (magic-byte) checks on review photos
- a configurable duplicate policy (today: one review per product per customer)

**Changes:**
- **Schema:** optional `hidden` status, `reply`, `helpfulCount`, `reportCount`, `editedAt`, `videos`; new `reviewReports`, `reviewVotes`, and `reviews/{id}/history`.
- **Routes:** edit, report and vote routes, plus a reply action in staff moderation.
- **UI:** product page buttons, an account edit form, and an admin reply box and history.

**Credentials:** none.

### Phase 2: shipping

**Existing:**
- `resolveShipping` (`packages/shared/src/shipping/state-shipping.ts`): home state (Tamil Nadu) free, a charge per state, an optional fallback, express.
- Product `freeShipping`, coupon `free_ship`, the PIN directory (`shippingServiceability`) and the state/PIN mismatch check.
- The checkout preview and the order use the same function, and the order stores a `shippingDetail` snapshot.
- Admin: Delivery → Rates and Serviceability.

**Missing:**
- rules by product, category, PIN, PIN range, combo and order total
- rule priority and an on/off switch per rule
- CSV PIN lists per rule
- the cart aggregation mode (add up, highest only, or a cart-level rule)

**Plan:**
- Add a pure `resolveShippingRules(cart, address, rules, mode)` that runs before the state rule.
- No rules = today's behaviour exactly.
- New `shippingRules` collection and an admin "Shipping rules" page.
- Add new `basis` values to the snapshot.
- A test that the checkout preview and the order compute the same amount.

**Needs the owner:** the aggregation mode.

### Phase 3: offers and coupons

**Existing:**
- `coupons` with percent, flat and free_ship types; minimum order; cap; start and end; total limit (counted in the payment transaction); per-customer limit; product or category scope; `isActive`; `assignedUserId`.
- Server-only validation in `order-pricing.ts`.
- `/api/coupons/available`.
- Offer pages (`/offers/[slug]`) and the Flat 50% campaign.

**Missing:**
- customer segments
- automatic application
- first-order-only
- excluded products
- stackable flag
- usage history per redemption
- a server-time countdown
- price history

**Abuse gap:** the per-customer limit counts by account id. A second account with the same phone gets the coupon again.

**Plan:**
- Extend the coupon schema (optional fields).
- `couponRedemptions/{code}_{customerId}` written in the payment transaction, keyed to the verified phone.
- A pure segment function from the customer's paid orders.
- Auto-apply picks the best eligible public offer on the server.
- The countdown uses `endsAt` from the server.

**Needs the owner:** whether a first-order offer should exist, and its size.

### Phase 4: categories

**Existing:** `categories` collection with:
- `parentId` (subcategories)
- image, hero image and description
- SEO title and description
- sort order and active flag
- archive instead of delete
- admin page with reorder

**Missing:**
- a check showing how many products a category holds before archiving
- moving products to another category
- a layout choice

**Hard-coded:** the homepage "Shop by category" row (`lib/home-category-slides.ts`), the owner's own 8-slide request. It should be moved to Admin later.

### Phase 5: collage and combo products

**Existing:**
- **Collage:** the personalization engine (template v2, photo slots, exact/at-least counts, cut-outs, repeats, text, print renderer) and the admin product editor.
- **Combos:** `combos` collection, admin builder (`/admin/combos`), storefront `/combos` and `/combo/[slug]`, frames edited with their own editor, a price split per frame and order snapshots (complete; 0 live combos).

**Missing:**
- the three reference combos as drafts
- size-wise breakdown on the card: check, and add if absent
- combo-specific shipping (comes with Phase 2)

**Needs the owner:** are ₹2,500 and ₹2,000 real earlier selling prices? Otherwise no crossed-out price.

### Phase 6: WhatsApp

**Existing:**
- official Cloud API service
- order notifications (transactional)
- campaigns with consent
- webhook with signature check, delivery statuses and STOP/START
- contact import
- cart and payment recovery (built 2026-12-01, off)
- template registry

**Missing:**
- separate consent categories (offers, recommendations, cart recovery, service); today there is one `consent.marketing`
- welcome and product-interest flows
- offer-expiry and welcome template drafts
- server events for registration and product views

**Plan:**
- Add `consent.categories.{offers,recommendations,cart_recovery}` alongside `consent.marketing` (kept as the master switch). STOP clears all of them.
- Flows ship off.

### Phase 7: Meta

**Existing:**
- Pixel: PageView, ViewContent (product, offer and search pages through `MetaEvents`), AddToCart (with event id), CustomizeProduct, InitiateCheckout, AddPaymentInfo, Purchase (with `purchase_{orderId}` dedup).
- CAPI: Purchase only, after verified payment, with consent.

**Missing:** CAPI for AddToCart, InitiateCheckout and ViewContent (optional), and an admin event diagnostics page.

### Phase 8: storefront design

**Existing:** recent premium PDP work, the picture-rail hero, and the reviews row.

**Rule from the owner (2026-11-29):** design changes need an approved mockup first; the last homepage change was limited to the hero.

**Plan:** no broad redesign without approval. Add the functional pieces: recently viewed, related, PIN checker on the product page, and a genuine offer timer.

### Phase 9: admin dashboard

**Existing:**
- dashboard (today's revenue, orders, AOV)
- analytics (in-house daily)
- Orders, Payments, Customers, Delivery, Coupons, Reviews, Combos, Categories, Cart recovery, WhatsApp, Roles (permissions)

**Missing:** recovered revenue, review stats, offer usage and shipping revenue on the dashboard; a Meta events page.

### Phase 10: analytics

**Existing:** in-house events (`analytics` modules) and UTM attribution on orders.

**Missing:**
- reports for combos, offers, coupons, abandonment and recovery
- shipping charge impact
- repeat purchase

Recovered revenue comes from `cartRecoveries` with status recovered and its order, counted once.

### Phase 11: security

**Existing:**
- payment signature and webhook verification
- transaction-safe order and payment
- rate limits
- staff permissions with MFA
- audit logs
- idempotent order creation
- recovery tokens

**Missing:** magic-byte checks on customer review uploads.

## Credentials needed from the owner

- No new credentials for most phases.
- WhatsApp: the four recovery templates plus any new template drafts must be submitted and approved in WhatsApp Manager.
- Meta webhook `messages` subscription (from the recovery work).

## Implementation order (as the brief asks)

1. Shipping rules engine
2. Offer engine
3. Categories
4. Combos (reference drafts)
5. Reviews
6. WhatsApp consent categories and flows (off)
7. Meta CAPI events
8. Storefront functional additions
9. Dashboard and reports
10. Regression tests
11. Security review
12. Deployment notes and setup guide (update `docs/WHATSAPP_META_SETUP_GUIDE.md`)

Each phase is committed separately on this branch. Nothing is pushed or deployed without the owner saying so.
