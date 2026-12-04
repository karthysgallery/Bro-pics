export * from './schemas/product';
export * from './schemas/variant';
export * from './schemas/coupon';
export * from './schemas/order';
export * from './schemas/order-event';
export * from './schemas/order-item';
export * from './schemas/customization';
export * from './schemas/settings';
export * from './schemas/category';
export * from './schemas/collection';
export * from './schemas/review';
export * from './schemas/product-media';
export * from './schemas/media-asset';
export * from './schemas/homepage-section';
export * from './schemas/page';
export * from './schemas/faq';
export * from './schemas/testimonial';
export * from './schemas/video';
export * from './schemas/banner';
export * from './schemas/offer-page';
export * from './schemas/upload';
export * from './schemas/frame-template';
export * from './schemas/user';
export * from './schemas/address';
export * from './schemas/return';
export * from './schemas/return-event';
export * from './schemas/refund';
export * from './schemas/notification';
export * from './schemas/notification-outbox';
export * from './schemas/notification-template';
export * from './schemas/print-job';
export * from './search/types';
export * from './search/build-query-plan';
export * from './search/search-products';
export * from './search/search-provider';
export * from './search/parse-search-params';
export * from './search/product-search-fields';
export * from './seo/product-seo';
export * from './pricing/money';
export * from './pricing/coupon';
export * from './pricing/gst';
export * from './pricing/coupon-eligibility';
export * from './pricing/offer-eligibility';
export * from './pricing/product-page-signals';
export * from './pricing/qty-tier-offer';
export * from './dpi/calculate';
export * from './dpi/derive-print-pixels';
export * from './print';
export * from './cart/merge-cart-items';
export * from './orders/order-number';
export * from './orders/invoice-number';
export * from './orders/status-transitions';
export * from './orders/transition-order';
export * from './orders/order-status-event';
export * from './orders/order-status-labels';
export * from './orders/return-status-transitions';
export * from './editor-geometry';
export * from './shipping/shipping-provider';
export * from './shipping/pincode-zones';
export * from './shipping/state-shipping';
export * from './shipping/shipping-rules';
export * from './business/business-profile';
export * from './business/legal-text';
export * from './returns/eligibility';
export * from './legal/starter-drafts';
export * from './print-jobs/backoff';
// print-jobs/print-jobs.ts is deliberately NOT re-exported from this
// barrel — see its own top-of-file comment. A real (non-type) import of
// firebase-admin/firestore anywhere in a module this barrel exports gets
// pulled into EVERY consumer's bundle, including client components (this
// broke the whole site's client bundle once a client component imported
// anything from this package — cart-context.tsx did, via mergeCartItems
// — discovered live via preview_start while testing BE-34, not by
// typecheck or the test suite, neither of which catches bundler-level
// module resolution). Server-only callers import it directly by path:
// '@bro-pics/shared/src/print-jobs/print-jobs'.
export * from './notifications/notification-outbox';
export * from './notifications/render-template';
export * from './reconciliation/stuck-orders';
export * from './cleanup/stale-anonymous-docs';
export * from './logging/logger';
export * from './auth/permissions';
export * from './schemas/staff-mirror';
export * from './schemas/staff-invite';
export * from './schemas/analytics-daily';
export * from './schemas/theme';
export * from './schemas/appearance';
export * from './schemas/site-text';
export * from './analytics/dashboard';
export * from './analytics/daily-rollup';
export * from './analytics/reports';
export * from './font-map';
export * from './text-fitting';
export * from './payments/payment-events';
export * from './payments/webhook-idempotency';
export * from './personalization';
export * from './schemas/combo';
export * from './billing/running-costs';
export * from './schemas/billing';
export * from './whatsapp/contact-import';
export * from './billing/invoice-engine';
export * from './billing/reports';
export * from './catalogue/product-designs';
export * from './catalogue/frame-model';
export * from './catalogue/product-pricing';
export * from './seo/product-autofill';
export * from './catalogue/glitter';
export * from './catalogue/price-list';
