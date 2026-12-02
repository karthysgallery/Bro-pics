# 2027 calendar + full audit: release report (2026-12-02)

Branch `feat/shop-transformation`: 30 commits ahead of `origin/master`, **not pushed, not deployed**. New features were tested on the local emulators. The live shop was checked read-only.

**Status words:**
- PASS: verified.
- FIXED: an issue was found, corrected and retested.
- PARTIAL: some functionality remains incomplete.
- BLOCKED: needs the owner or an outside service.
- NOT TESTED: no real check was done.

## A. Calendar products

The products were identified from their live pictures, not their names:
- **Vijay:** "One Last Vijay Photo Frame" (`iSJ2smF9IpXzCmQjxZZM`).
- **Girl photo:** "Your Photo Frame" (`rf7rEI7xA2dhZuIqxMo4`).
- **Not a Shiva picture:** the supplied god picture is **Lord Murugan**. The owner chose the name "Lord Murugan 2027 Calendar Frame".

| Item | Status | Evidence / notes |
|---|---|---|
| Vijay: original preview by default; "Photo Frame only" / "Photo Frame + 2027 Daily Calendar" card; ₹666 → ₹765 | PASS | Browser, emulator |
| Vijay: calendar preview matches the supplied combined picture (pad in the centre space) | PASS | Screenshot compared with the reference |
| Vijay: ticket option removed (owner); ticket texts replaced with calendar texts | PASS (emulator) | Live after the release script |
| Vijay: print file of the calendar version | **BLOCKED** | Supplied picture is 1000×1500 px. Soft at 12x18 and 16x24; the original file is needed. |
| Your Photo Frame: upload, zoom, then calendar pad appears bottom-centre; switching keeps the photo and edits; ₹598 | PASS | Browser, emulator |
| Your Photo Frame: calendar covers the lower middle (as in the reference) | PASS | Customer sees a note: keep faces/text above it |
| Lord Murugan: new product, calendar included, same sizes/prices as Vijay; Add to cart; order | PASS (emulator) | Created as a **DRAFT** |
| Lord Murugan: print file | **BLOCKED** | Only a phone photo was supplied; the original design is needed before publishing |
| Cart and checkout keep the choice after refresh; server price = shown price | PASS | Order BP-2026-00001: ₹765 + ₹598 + ₹666 = ₹2,029 |
| Order and workshop: "Attach daily calendar" on order, items, production, shipments | PASS | Admin order page checked |
| Admin manages it all (on/off, price or included, wording, pad picture, position with live preview, design used with calendar) | PASS | Saved ₹120, reloaded, restored ₹99 |
| Checkout refused the Vijay calendar design | FIXED | Found by the test order |
| Product editor too wide on narrow screens | FIXED | Existing issue |

## B. Feature audit

Built earlier; tested on emulators with automated suites and browser checks.

| Feature | Status | Notes |
|---|---|---|
| Reviews (stars, text, photos, videos, verified only from paid orders, approve/reject/hide, reply, report, helpful) | PASS (emulator) | **Live data:** every approved live review is a setup sample (fake customer/order, "Verified purchase"). FIXED in code: the homepage linked 6 of them to removed products. The script to hide them runs after approval. |
| Shipping rules (product, category, PIN, state, combo, order value, cannot-deliver; checkout = order snapshot) | PASS (emulator) | No rules on live yet |
| Offers (first order, groups, automatic, limits, expiry, server-side) | PASS (emulator) | No offers on live yet |
| Categories (create/edit/archive safeguards, counts, move products) | PASS (emulator) | |
| Collage / personalization | PASS (automated suites) | Calendar does not change printing |
| Combos | PASS (emulator) | 0 live combos; the reference-combo script waits for a product with the right sizes |
| WhatsApp (official API, consent per topic, STOP, recovery reminders, duplicate prevention, retries) | PASS (emulator) / **BLOCKED** live | 4 templates need Meta approval; reminders are off |
| Meta Pixel / CAPI (PageView, ViewContent, AddToCart, InitiateCheckout, AddPaymentInfo, Purchase; event-id dedup; INR) | PASS (code and tests) / NOT TESTED live | The new server copies start after the function deploy |

## C. Customer testing

**Emulator:**
- Vijay, Your Photo Frame and Murugan journeys: PASS.
- Phone width: no sideways scroll, card fits: PASS.

**Live, read-only:**
- 13 main pages return 200 in 0.4–1.3 s.
- SSL is valid until 12 Jan 2027.
- Vijay page: no broken images, no console errors.
- Homepage: 6 dead review links. FIXED in code.
- Vijay's Google title began with "- ". FIXED.

**Not done:** a real payment. The test used Razorpay test mode / simulated payment only.

## D. Admin testing

Emulator, with the dev admin account: product editor calendar section, coupons with the new fields, Meta events, dashboard numbers, orders, categories, reviews. **PASS.**

**Live Admin: NOT TESTED.** It needs the owner's password and authenticator code. Claude must not enter those.

## E. Offers and urgency

| Check | Status |
|---|---|
| Ten-minute personal offer | **Was missing.** FIXED: built and tested. The start is saved on the server per WhatsApp number. Refresh and new sessions keep the same end. After 10 minutes the discount is refused (automatic and typed). Checkout shows "Ends 4:28 pm (9 min left)". |
| Campaign end date (e.g. 2 days) | PASS: real end time; not applied after it |
| First-time customer, same number on a new account | PASS: refused as "first order only" |
| Returning customer / group offers | PASS (tests) |
| Coupon, discount and checkout amount match | PASS: quote, order and payment amount are equal |
| Fake urgency | None: no fake stock, prices or timers |

## F. Production readiness

| Check | Result |
|---|---|
| Typecheck (web, shared, functions) | PASS |
| Tests | web 2,353 · shared 865 · functions 95 · emulator 130 + 10: all PASS |
| Production build | PASS (one retry for the known Google-Fonts fetch) |
| Lint | No lint script in the repo; typecheck is the code check |
| Secrets | None in the diff; the functions env change is two "off" switches |
| Database | No migrations: new optional fields and collections only (`offerWindows`, `calendarAddon`, etc.); all closed to browsers |

**Deploy order after approval:**
1. Push.
2. Firestore indexes.
3. Functions:
   - recovery functions
   - `metaMirrorOnQueued`
4. `apps/web/scripts/calendar-setup.ts --live`.
5. `apps/web/scripts/hide-seed-reviews.ts --live --apply`.
6. Check the live pages.

## G. Blockers

1. **Vijay calendar design, original high-resolution file:** needed before the calendar is sold in 12x18 and 16x24. Alternatively, keep the Vijay calendar switched off until it arrives.
2. **Lord Murugan original design file:** the product stays a draft until it is uploaded in Admin.
3. **Live Admin walkthrough:** needs the owner's own sign-in.
4. **WhatsApp:** 4 cart-reminder templates need Meta approval; webhook `messages` subscription; checkbox wording approval.
5. **Owner approval** to hide the 10 sample reviews on live.
