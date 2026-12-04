'use client';

import { SizeOptions } from './SizeOptions';
import { ReviewTeaser } from './ReviewTeaser';
import { useContext, useEffect, useRef, useState } from 'react';
// The app router, read softly: the buy box also renders without one (tests, previews), where Buy now falls back to
// a normal page load.
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import { AuthContext } from '../../lib/auth-context';
import { glitterOffer, paperSizeName, type CalendarAddon, type Product, type PublicFrameModel, type Variant } from '@bro-pics/shared';
import { CalendarChoice } from './CalendarChoice';
import { useCart } from '../../lib/cart-context';
import { useComboFrame } from '../../lib/combo-frame-context';
import { useSiteText } from '../layout/SiteTextContext';
import { VariantSelector } from './VariantSelector';
import { DeliveryTimeline } from './DeliveryTimeline';
import { RatingStars } from '../ui/RatingStars';
import { QuantityStepper } from '../ui/QuantityStepper';
import { Button } from '../ui/Button';
import { orientationFromDimensions, type Orientation } from '../../lib/orientation';
import { formatPaise } from '../../lib/format-price';
import { HelpCallout } from './HelpCallout';
import { useBusinessContact, whatsappLink } from '../../lib/business-contact';
import { priceWithOffer, useFestiveOffer } from '../theme/FestiveOfferContext';
import { PincodeChecker } from '../checkout/PincodeChecker';
import { PHOTO_QUALITY_INDICATOR_VISIBLE, titleBadge } from '@bro-pics/shared';
import { useProductPageFacts } from './ProductPageFactsContext';
import { ProductOfferCard } from './ProductOfferCard';
import { ProductOfferProvider } from './ProductOfferContext';
import { BundleOfferCards, BuyNowOfferTimer, StickyOfferTimer } from './BundleOfferCards';
import { StockIndicator } from './StockIndicator';
import { freeShippingPromise, useShippingSettings } from '../../lib/use-shipping-settings';

const ORIENTATION_LABELS: Record<Orientation, string> = {
  portrait: 'Portrait',
  landscape: 'Landscape',
  square: 'Square',
};

/** Line icons for the closing reassurance strip. */
const TRUST_POINTS = [
  {
    label: 'Secure packaging',
    icon: (
      <>
        <path d="M3 8h11v9H3zM14 11h4l3 3v3h-7z" />
        <circle cx="7" cy="19" r="1.6" />
        <circle cx="17.5" cy="19" r="1.6" />
      </>
    ),
  },
  {
    label: 'High quality prints',
    icon: (
      <>
        <path d="M12 3l7.5 3v5.5c0 4.3-3.1 7.7-7.5 9-4.4-1.3-7.5-4.7-7.5-9V6L12 3z" />
        <path d="M9 12l2 2 4-4" />
      </>
    ),
  },
  {
    label: 'Perfect for gifting',
    icon: (
      <>
        <path d="M3 9h18v11H3zM3 9l1.5-4h15L21 9M12 5v15" />
      </>
    ),
  },
];

interface BuyBoxProps {
  product: Product;
  variants: Variant[];
  selectedVariant: Variant | null;
  selectedSize: string;
  selectedColour: string;
  selectedOrientation: Orientation | '';
  onSelectSize: (size: string) => void;
  onSelectColour: (colour: string) => void;
  onSelectOrientation: (orientation: Orientation) => void;
  // The personalization panel (canvas + upload + text/clipart controls) now
  // lives inline in the page's own left column (see ProductDetailClient),
  // not behind a popup this component opens — this box just reads whatever
  // state it produced and, on click, asks the parent to submit it.
  personalizationReady: boolean;
  personalizationReason?: string;
  /** Pressing "Add to cart" before the design is finished: shows the customer what is left (instead of a dead button). */
  onBlockedAddToCart?: (quantity: number) => void;
  submitting: boolean;
  submitError: string | null;
  onAddToCart?: (quantity: number, onDone: (personalizationId: string, previewPath?: string) => Promise<void>) => void;
  // [FE-16] Re-editing an existing cart line's personalization updates
  // that SAME line's price/preview (via updateItem) instead of adding a
  // new one, and changes the button's own label to match the action.
  isEditingCartLine?: boolean;
  /** Frame models the product offers: the finish choice becomes "Frame", shown with each model's photo. */
  frameModels?: PublicFrameModel[];
  /** The printing finish chosen (absent = normal matte print). Pass with `onFinishChange` to control it from the page. */
  finish?: 'glitter';
  onFinishChange?: (finish: 'glitter' | undefined) => void;
  /** A daily calendar the product offers (from Admin): the choice card and its extra in the shown price. */
  calendar?: { offer: CalendarAddon; on: boolean; onChange: (on: boolean) => void; productNoun?: string } | null;
  children?: React.ReactNode;
  /** Show the short print-quality notice under the buy buttons (products the customer adds their own photos to). */
  printQualityNotice?: boolean;
  /** A message shown right above the order buttons (e.g. "Your preview will be shared on WhatsApp within 24 hours"). */
  buyNotice?: string | null;
}

// Where Buy now goes: checkout, through the WhatsApp sign-in when signed out.
const BUY_NOW_SIGNED_IN = '/checkout';
const BUY_NOW_SIGNED_OUT = `/signin?redirect=${encodeURIComponent('/checkout')}`;

export function BuyBox({
  product,
  variants,
  selectedVariant,
  selectedSize,
  selectedColour,
  selectedOrientation,
  onSelectSize,
  onSelectColour,
  onSelectOrientation,
  personalizationReady,
  personalizationReason,
  onBlockedAddToCart,
  submitting,
  submitError,
  onAddToCart,
  isEditingCartLine,
  frameModels = [],
  finish: finishProp,
  onFinishChange,
  calendar,
  children,
  printQualityNotice = false,
  buyNotice = null,
}: BuyBoxProps) {
  const [quantity, setQuantity] = useState(1);
  const [ownFinish, setOwnFinish] = useState<'glitter' | undefined>(undefined);
  const controlled = onFinishChange !== undefined;
  const finishChoice = controlled ? finishProp : ownFinish;
  const text = useSiteText();
  const { addItem, updateItem } = useCart();
  // Inside a combo this box saves one frame into the combo instead of adding a product to the cart.
  const comboFrame = useComboFrame();
  const shippingSettingsForPromise = useShippingSettings();
  // A free-shipping product ships free to every state (checked again at checkout on the server).
  const facts = useProductPageFacts();
  const pillBadge = titleBadge(product.badges);
  const shippingPromise = product.freeShipping ? 'Free shipping across India' : freeShippingPromise(shippingSettingsForPromise);
  // A delivery rule made for this product alone (say ₹60 anywhere) replaces the shop-wide promise, which would be wrong here.
  const deliveryPromise =
    facts.deliveryCharge === null
      ? shippingPromise
      : facts.deliveryCharge === 0
        ? 'Free delivery across India'
        : `Delivery ${formatPaise(facts.deliveryCharge)} anywhere in India`;

  // Options are scoped to the current orientation + the other dimension's
  // current selection, so the user can never click into a combination that
  // has no matching variant (see ProductDetailClient's handlers for how a
  // now-invalid combination gets resolved to a real variant).
  // Every size sold in this orientation, whichever frame it comes in: a size sold only in one frame (say a
  // premium 16x24) must stay visible while another frame is chosen. Picking it moves to a frame that has it
  // (the page's size handler does that), and the Frame choices then show only the frames sold at that size.
  const sizes = [
    ...new Map(
      variants
        .filter((v) => orientationFromDimensions(v.widthIn, v.heightIn) === selectedOrientation)
        .sort((x, y) => x.widthIn * x.heightIn - y.widthIn * y.heightIn)
        .map((v) => [v.sizeLabel, v.sizeLabel] as const)
    ).values(),
  ];
  const colours = [
    ...new Set(
      variants
        .filter((v) => v.sizeLabel === selectedSize && orientationFromDimensions(v.widthIn, v.heightIn) === selectedOrientation)
        .map((v) => v.frameColour)
    ),
  ];
  const orientations = [
    ...new Set(variants.map((v) => orientationFromDimensions(v.widthIn, v.heightIn))),
  ];
  // Glitter printing is an extra the product may offer; it is not part of a combo's included frame.
  const glitter = comboFrame ? null : glitterOffer(product);
  const finish = glitter ? finishChoice : undefined;
  const finishExtra = glitter && finish ? glitter.extraPrice : 0;
  const chooseFinish = (next: 'glitter' | undefined) => {
    if (controlled) onFinishChange?.(next);
    else setOwnFinish(next);
  };
  const offer = useFestiveOffer();
  const businessContact = useBusinessContact();
  const calendarExtra = calendar && calendar.on && !calendar.offer.included ? calendar.offer.price : 0;
  const price = (selectedVariant?.price ?? product.minPrice) + finishExtra + calendarExtra;
  const compareAtPrice = selectedVariant?.compareAtPrice;
  // [FE-32] `inStock` gates purchasability (Add to cart, the delivery
  // timeline) — unchanged: 'backorder' stays non-purchasable here, same
  // as 'out_of_stock', since deciding backorder items ARE orderable is a
  // real business-rule call this task's own text doesn't make, only asks
  // for the messaging to reflect the variant's actual stockStatus. The
  // MESSAGE below is what previously collapsed 'backorder' and
  // 'out_of_stock' into the identical "Out of stock" text.
  const stockStatus = selectedVariant ? selectedVariant.stockStatus : product.inStock ? 'in_stock' : 'out_of_stock';
  const inStock = stockStatus === 'in_stock';
  const stockMessage =
    stockStatus === 'in_stock'
      ? `Dispatches in ${product.dispatchDaysMin}-${product.dispatchDaysMax} days`
      : stockStatus === 'backorder'
        ? 'On backorder — dispatch will take longer than usual'
        : 'Out of stock';

  // With a way to explain what is missing, an unfinished design leaves the button pressable.
  const blockedByDesign = !personalizationReady && Boolean(onBlockedAddToCart);
  const cartDisabled = !inStock || !selectedVariant || !onAddToCart || (!personalizationReady && !onBlockedAddToCart) || submitting;

  // "Buy now": the same add-to-cart step, then straight to checkout (through the WhatsApp sign-in when needed) instead
  // of opening the cart. Works for both product layouts: each announces a finished, SAVED add with
  // 'karthys:open-cart' (they wait for the cart's save before announcing it).
  // - In-site navigation (router.push), never a full page load: a reload used to cut off a cart save still on its
  //   way (the line vanished and checkout said "Your cart is empty"), and on browsers that cannot keep the sign-in
  //   in storage it signed the customer out.
  // - While the saved sign-in is still being restored (`loading`), the customer is neither signed in nor out yet;
  //   deciding then sent signed-in customers to the sign-in page. The choice waits for the answer.
  // Read softly: the buy box also renders where no sign-in provider exists (tests, previews).
  const router = useContext(AppRouterContext);
  const authContext = useContext(AuthContext);
  const user = authContext?.user ?? null;
  const authLoading = authContext?.loading ?? false;
  // Load checkout and sign-in ahead (as a link in view would), so Buy now opens them without waiting.
  const showsBuyNow = !comboFrame && !isEditingCartLine;
  useEffect(() => {
    if (!router || !showsBuyNow) return;
    router.prefetch(BUY_NOW_SIGNED_IN);
    router.prefetch(BUY_NOW_SIGNED_OUT);
  }, [router, showsBuyNow]);
  const buyNowRef = useRef<'idle' | 'adding'>('idle');
  const [buyNowAdded, setBuyNowAdded] = useState(false);
  // Pressed and on its way (saving, then opening checkout): the button says so and ignores further presses.
  const [buyNowBusy, setBuyNowBusy] = useState(false);
  useEffect(() => {
    const onAdded = () => {
      if (buyNowRef.current !== 'adding') return;
      buyNowRef.current = 'idle';
      setBuyNowAdded(true);
      // After every 'open-cart' listener has run (the cart drawer's included), so the drawer ends up closed.
      queueMicrotask(() => window.dispatchEvent(new CustomEvent('karthys:close-cart')));
    };
    window.addEventListener('karthys:open-cart', onAdded);
    return () => window.removeEventListener('karthys:open-cart', onAdded);
  }, []);
  useEffect(() => {
    if (!buyNowAdded || authLoading) return;
    setBuyNowAdded(false);
    const href = user ? BUY_NOW_SIGNED_IN : BUY_NOW_SIGNED_OUT;
    if (router) router.push(href);
    else window.location.assign(href);
  }, [buyNowAdded, authLoading, user, router]);
  // An add that ended without being announced (a failed upload or save) cancels the pending Buy now.
  useEffect(() => {
    if (!submitting && buyNowRef.current === 'adding' && !buyNowAdded) {
      buyNowRef.current = 'idle';
      setBuyNowBusy(false);
    }
  }, [submitting, buyNowAdded]);
  const handleBuyNow = () => {
    if (!personalizationReady) {
      // Shows what is still missing; nothing is bought until the design is complete.
      handleAddToCart();
      return;
    }
    if (submitting || buyNowBusy || buyNowRef.current === 'adding') return;
    buyNowRef.current = 'adding';
    setBuyNowBusy(true);
    handleAddToCart();
  };
  const showBuyNow = !comboFrame && !isEditingCartLine;

  const handleAddToCart = () => {
    if (!selectedVariant || !onAddToCart) return;
    if (!personalizationReady) {
      onBlockedAddToCart?.(quantity);
      return;
    }
    onAddToCart(quantity, async (personalizationId, previewPath) => {
      if (isEditingCartLine) {
        // Same personalizationId, same line — only the fields a re-edit
        // could actually have changed (price, if the variant changed;
        // the preview thumbnail, always). qty is deliberately untouched.
        await updateItem(selectedVariant.id, personalizationId, {
          title: `${product.title} — ${selectedVariant.sizeLabel}`,
          unitPriceSnapshot: selectedVariant.price + finishExtra,
          previewPath,
          finish,
          finishExtra: finish ? finishExtra : undefined,
        });
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('karthys:open-cart'));
        }
        return;
      }
      await addItem({
        variantId: selectedVariant.id,
        personalizationId,
        title: `${product.title} — ${selectedVariant.sizeLabel}`,
        unitPriceSnapshot: selectedVariant.price + finishExtra,
        qty: quantity,
        previewPath,
        productSlug: product.slug,
        ...(finish && { finish, finishExtra }),
      });
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('karthys:open-cart'));
      }
    });
  };

  // Branching on `typeof window` directly during render produces a
  // different string on the server (no window) vs. the client (has
  // window), which React flags as a hydration mismatch. Instead, render
  // the same URL-less fallback on both the server pass and the client's
  // FIRST paint, then upgrade to the URL-including message in an effect
  // (post-hydration) — a harmless one-render-later change, not a mismatch.
  const [whatsappMessage, setWhatsappMessage] = useState(`Trouble uploading? I have a question about ${product.title}`);
  useEffect(() => {
    setWhatsappMessage(`Trouble uploading? I have a question about ${product.title} — ${window.location.href}`);
  }, [product.title]);

  return (
    <ProductOfferProvider productId={product.id} enabled={!comboFrame}>
    <div className="rounded-3xl bg-field border border-line/80 p-6 lg:p-7 shadow-xs flex flex-col justify-start">
      {/* The admin's own badge (never a made-up "best-seller"; a typed-in percentage is left to the real worked-out one on the picture). */}
      {pillBadge && (
        <div className="mb-2.5">
          <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold text-accent-dark bg-tint">
            {pillBadge}
          </span>
        </div>
      )}

      <h1 className="font-display text-2xl sm:text-3xl font-bold leading-tight text-ink mb-1.5">{product.title}</h1>
      
      {product.ratingCount > 0 && (
        <a href="#reviews" className="flex items-center gap-1.5 text-xs sm:text-sm text-ink/70 mb-2.5 hover:text-ink transition-colors">
          <RatingStars rating={product.ratingAverage} />
          <span className="font-semibold text-ink">{product.ratingAverage}</span>
          <span className="text-ink/60">· {product.ratingCount} reviews</span>
        </a>
      )}

      <div className="my-2">
        {comboFrame ? (
          <>
            <p className="font-display text-xl sm:text-2xl font-bold text-ink">{comboFrame.label}</p>
            <p className="text-xs text-ink/60 mt-0.5">Included in {comboFrame.comboName}. The combo price covers every frame.</p>
          </>
        ) : (
          <>
            <div className="flex items-baseline gap-2">
              <span className="font-display text-2xl sm:text-3xl font-bold text-ink">{formatPaise(price)}</span>
              {compareAtPrice && compareAtPrice > price && (
                <span className="text-sm text-ink/40 line-through">{formatPaise(compareAtPrice)}</span>
              )}
            </div>
            <p className="text-xs text-ink/50 mt-0.5">{text.priceNote}</p>
            {facts.ordersLast24h > 0 && (
              <p className="mt-1.5 text-xs text-ink/70" data-testid="recent-orders">
                <span className="font-semibold text-burgundy">{facts.ordersLast24h} {facts.ordersLast24h === 1 ? 'order' : 'orders'}</span> in the last 24 hours
              </p>
            )}
            {offer && (
              <p className="mt-2 inline-flex items-center gap-2 rounded-full bg-accent/[0.07] px-3 py-1.5 text-xs text-accent" data-testid="festive-offer-price">
                <svg viewBox="0 0 24 20" className="h-4 w-4 shrink-0" aria-hidden="true">
                  <path d="M12 1 C15 5 15 8 12 10 C9 8 9 5 12 1 Z" fill="#F5A30B" />
                  <path d="M2 11 Q12 21 22 11 Q12 14 2 11 Z" fill="currentColor" />
                </svg>
                <span>
                  <strong className="font-bold">{formatPaise(priceWithOffer(price, offer))}</strong> with code <strong className="font-semibold tracking-wide">{offer.code}</strong> at checkout
                </span>
              </p>
            )}
            <ProductOfferCard />
            <BundleOfferCards />
          </>
        )}
      </div>

      {product.shortDesc && (
        <p className="text-xs sm:text-sm text-ink/75 leading-relaxed my-3 border-b border-line pb-3">
          {product.shortDesc}
        </p>
      )}

      <div className="space-y-3.5 my-2">
        <VariantSelector
          label="Orientation"
          options={orientations.map((o) => ORIENTATION_LABELS[o])}
          selected={selectedOrientation ? ORIENTATION_LABELS[selectedOrientation] : ''}
          onSelect={(label) => {
            const orientation = (Object.entries(ORIENTATION_LABELS).find(([, l]) => l === label)?.[0] ?? 'portrait') as Orientation;
            onSelectOrientation(orientation);
          }}
        />
        <SizeOptions
          variants={variants.filter((v) => orientationFromDimensions(v.widthIn, v.heightIn) === selectedOrientation)}
          sizes={sizes}
          selectedSize={selectedSize}
          selectedColour={selectedColour}
          onSelect={onSelectSize}
          showPrices={!comboFrame}
        />
        {!comboFrame && <ReviewTeaser />}
        <VariantSelector
          label={frameModels.length ? 'Frame' : 'Finish'}
          options={colours}
          selected={selectedColour}
          onSelect={onSelectColour}
          display="swatch"
          swatches={Object.fromEntries(frameModels.map((m) => [m.name, { imageUrl: m.image?.url, hex: m.colourHex, borderPx: m.image?.borderPx, widthPx: m.image?.widthPx }]))}
        />
      </div>

      <StockIndicator variant={selectedVariant} />

      {glitter && (
        <div className="my-3" data-testid="finish-choice">
          <p className="mb-1.5 text-xs font-semibold text-ink">Printing finish</p>
          <div role="radiogroup" aria-label="Printing finish" className="grid grid-cols-2 gap-2">
            {([
              { value: undefined, name: 'Matte', note: 'Standard print' },
              { value: 'glitter' as const, name: '✨ Glitter', note: `+${formatPaise(glitter.extraPrice)}` },
            ]).map((o) => {
              const on = finish === o.value;
              return (
                <button
                  key={o.name}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => chooseFinish(o.value)}
                  className={`rounded-2xl border px-3 py-2 text-left transition-colors ${on ? 'border-ink bg-paper ring-1 ring-ink' : 'border-line bg-field hover:border-ink/60'}`}
                >
                  <span className="block text-sm font-semibold text-ink">{o.name}</span>
                  <span className="block text-2xs text-ink/60">{o.note}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {calendar && <CalendarChoice offer={calendar.offer} on={calendar.on} onChange={calendar.onChange} productNoun={calendar.productNoun} />}

      {children}

      {/* Delivery Information Section */}
      <div className="my-3 p-3.5 rounded-2xl bg-paper border border-line/70 space-y-2.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-ink">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="text-accent shrink-0">
            <rect x="1" y="3" width="15" height="13" rx="2" />
            <polygon points="16 8 20 8 23 11 23 16 16 16 16 8" />
            <circle cx="5.5" cy="18.5" r="2.5" />
            <circle cx="18.5" cy="18.5" r="2.5" />
          </svg>
          <span>Delivery & Dispatch</span>
        </div>
        <p className={`text-xs ${inStock ? 'text-ink/80' : 'text-alert'}`}>
          {inStock ? `Made to order · Dispatches in ${product.dispatchDaysMin}-${product.dispatchDaysMax} working days` : stockMessage}
        </p>
        <p className="text-2xs text-ink/50">
          {selectedVariant?.sku ? `SKU ${selectedVariant.sku}` : ''}
          {selectedVariant?.sku && deliveryPromise ? ' · ' : ''}
          {deliveryPromise}
        </p>
        <div className="pt-1 border-t border-line/60">
          <PincodeChecker productId={product.id} />
        </div>
      </div>

      {/* Quantity & Primary Action Button */}
      <div className="my-2 space-y-3">
        {!comboFrame && (
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-ink/70 font-medium">Quantity</span>
            <QuantityStepper value={quantity} onChange={setQuantity} />
          </div>
        )}

        {!personalizationReady && personalizationReason && (
          <p className="text-xs text-ink/60">{personalizationReason}</p>
        )}
        {submitError && <p className="text-xs text-alert">{submitError}</p>}
        {buyNotice && (
          <p role="note" className="flex items-start gap-2 rounded-xl border border-[#1f9d55]/40 bg-[#1f9d55]/5 px-3 py-2.5 text-xs leading-relaxed text-ink">
            <svg className="mt-px h-4 w-4 shrink-0 text-[#1f9d55]" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 00-8.6 15.1L2 22l5-1.3A10 10 0 1012 2z" /></svg>
            <span>{buyNotice}</span>
          </p>
        )}

        <Button
          onClick={handleAddToCart}
          disabled={cartDisabled}
          aria-disabled={blockedByDesign || undefined}
          className={`w-full h-12 rounded-full bg-gold hover:bg-gold-deep text-ink text-sm font-semibold transition-all shadow-xs flex items-center justify-center gap-2 disabled:opacity-50 ${blockedByDesign ? 'opacity-70' : ''}`}
        >
          {comboFrame
            ? submitting ? 'Saving…' : `Save ${comboFrame.label}`
            : isEditingCartLine
              ? submitting ? 'Saving…' : 'Save changes'
              : submitting ? 'Adding…' : 'Add to cart'}
        </Button>
        {!comboFrame && <BuyNowOfferTimer />}
        {showBuyNow && (
          <Button
            onClick={handleBuyNow}
            disabled={cartDisabled || buyNowBusy}
            className="w-full h-12 rounded-full bg-ink hover:bg-ink/90 text-paper text-sm font-semibold transition-all shadow-xs flex items-center justify-center gap-2 disabled:opacity-50"
          >
            {buyNowBusy ? 'Opening checkout…' : 'Buy now'}
          </Button>
        )}
        {printQualityNotice && PHOTO_QUALITY_INDICATOR_VISIBLE && <PrintQualityNotice />}
      </div>

      {/* Accordions */}
      <div className="divide-y divide-line text-sm mt-3 pt-2 border-t border-line">
        <details className="group py-3 cursor-pointer">
          <summary className="flex items-center justify-between font-medium text-ink list-none">
            <span>Materials & care</span>
            <span className="transition group-open:rotate-45 text-lg font-light">+</span>
          </summary>
          <div className="pt-2 text-xs text-ink/70 leading-relaxed">
            {product.careText || text.careText}
          </div>
        </details>
        <details className="group py-3 cursor-pointer">
          <summary className="flex items-center justify-between font-medium text-ink list-none">
            <span>Returns & warranty</span>
            <span className="transition group-open:rotate-45 text-lg font-light">+</span>
          </summary>
          <div className="pt-2 text-xs text-ink/70 leading-relaxed">
            <p>{text.returnsText}</p>
          </div>
        </details>
      </div>

      <HelpCallout whatsappHref={whatsappLink(businessContact, whatsappMessage)} email={businessContact.supportEmail} />

      {/* Sticky Mobile Bottom CTA Bar */}
      <div data-mobile-cta className="md:hidden fixed bottom-0 left-0 right-0 z-30 bg-paper/95 backdrop-blur-md border-t border-line px-4 py-2.5 flex items-center justify-between gap-3 shadow-lg">
        <div className="min-w-0">
          <div className="flex items-baseline gap-1.5 min-w-0">
            <span className="text-sm font-bold text-ink truncate">{comboFrame ? comboFrame.label : `Total ${formatPaise(price * quantity)}`}</span>
            {!comboFrame && compareAtPrice && compareAtPrice > price && (
              <span className="text-2xs text-ink/45 line-through shrink-0" data-testid="sticky-compare-price">{formatPaise(compareAtPrice * quantity)}</span>
            )}
          </div>
          {comboFrame ? (
            <div className="text-3xs text-ink/60 truncate">{selectedSize || 'Standard'} · {selectedColour || 'Default'}</div>
          ) : (
            <StickyOfferTimer fallback={`${selectedSize || 'Standard'} · ${selectedColour || 'Default'}`} />
          )}
        </div>
        {showBuyNow && (
          <button
            type="button"
            onClick={handleBuyNow}
            disabled={cartDisabled || buyNowBusy}
            className="h-11 min-h-[44px] px-4 rounded-full bg-ink text-paper text-sm font-bold shrink-0 disabled:opacity-50"
          >
            {buyNowBusy ? 'Opening…' : 'Buy now'}
          </button>
        )}
        <button
          type="button"
          aria-label="Quick checkout"
          onClick={handleAddToCart}
          disabled={cartDisabled}
          aria-disabled={blockedByDesign || undefined}
          className={`h-11 min-h-[44px] px-4 rounded-full bg-gold hover:bg-gold-deep text-ink text-sm font-bold shrink-0 disabled:opacity-50 transition-colors shadow-xs ${blockedByDesign ? 'opacity-70' : ''}`}
        >
          {comboFrame
            ? submitting ? 'Saving…' : 'Save frame'
            : isEditingCartLine
              ? submitting ? 'Saving…' : 'Save'
              : submitting ? 'Adding…' : 'Add to cart'}
        </button>
      </div>
    </div>
    </ProductOfferProvider>
  );
}

/**
 * Replaces the "photo may print soft" popup (switched off, see LOW_RES_CONFIRMATION_REQUIRED): one calm line under
 * the buy buttons, so the customer knows the print is only as sharp as the photo, without being stopped.
 */
export function PrintQualityNotice() {
  return (
    <p role="note" className="flex items-start gap-2 rounded-xl bg-tint/70 px-3 py-2.5 text-[12px] leading-relaxed text-ink/70">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true" className="mt-[1px] shrink-0 text-ink/55">
        <circle cx="12" cy="12" r="9.5" />
        <path d="M12 11v6" strokeLinecap="round" />
        <circle cx="12" cy="7.5" r="0.6" fill="currentColor" />
      </svg>
      <span>
        <strong className="font-semibold text-ink/85">Print Quality Notice:</strong> Your frame&apos;s print quality depends on the quality of the photo
        you upload. High-resolution photos produce clearer prints, while blurry or low-quality photos may result in blurry prints.
      </span>
    </p>
  );
}
