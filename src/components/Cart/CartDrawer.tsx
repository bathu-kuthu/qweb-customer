import React, { useState, useEffect } from 'react';
import { useCart, formatFoodAddress } from '../../context/CartContext';
import { formatSurgeLabel } from '../../services/feeEngine';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { CatalogService } from '../../services/catalogService';
import { supabase } from '../../config/supabase';
import { Order } from '../../types';
import {
  Trash2,
  Plus,
  Minus,
  Tag,
  CreditCard,
  Banknote,
  CheckCircle2,
  MapPin,
  Sparkles,
  ArrowRight,
  ArrowLeft,
  UtensilsCrossed,
  ShoppingBag,
  AlertTriangle,
  ChevronRight,
  ShieldCheck,
  ChefHat
} from 'lucide-react';
import confetti from 'canvas-confetti';
import { load as loadCashfreeSdk } from '@cashfreepayments/cashfree-js';

declare global {
  interface Window {
    Cashfree?: (config: { mode: 'sandbox' | 'production' }) => {
      checkout: (options: { paymentSessionId: string; redirectTarget?: '_modal' | '_self' | '_blank' }) => Promise<any>;
    };
  }
}

// Toggle to true when Cashfree PG live credentials & approval are ready
const CASHFREE_ENABLED = false;

interface CartDrawerProps {
  openAuthModal: () => void;
  onOrderPlaced?: (order: Order) => void;
  onOpenOffers?: () => void;
}

export const CartDrawer: React.FC<CartDrawerProps> = ({
  openAuthModal,
  onOrderPlaced,
  onOpenOffers,
}) => {
  const {
    items,
    store,
    stores,
    storeGroups,
    feeBreakdown,
    multiStoreConfig,
    deliveryLocation,
    setDeliveryLocation,
    savedAddresses,
    loadingAddresses,
    refreshSavedAddresses,
    customerPhone,
    setCustomerPhone,
    secondaryPhone,
    appliedCoupon,
    stagedCoupon,
    applyCoupon,
    removeCoupon,
    clearStagedCoupon,
    subtotal,
    distanceKm,
    deliveryFee,
    gstAmount,
    discount,
    total,
    isTotalValid,
    isOpen,
    setIsOpen,
    setIsLocationModalOpen,
    removeItem,
    removeStore,
    updateQuantity,
    clearCart,
  } = useCart();

  const { user } = useAuth();
  const { t, lang } = useLanguage();

  // Navigation phase inside drawer: 'cart' -> 'checkout' -> 'confirmation'
  const [viewPhase, setViewPhase] = useState<'cart' | 'checkout' | 'confirmation'>('cart');

  // Input states
  const [couponInput, setCouponInput] = useState('');
  const [couponError, setCouponError] = useState<string | null>(null);
  const [isApplyingCoupon, setIsApplyingCoupon] = useState(false);
  const [stagedHintState, setStagedHintState] = useState<{
    key: string;
    message: string;
  } | null>(null);

  const stagedValidationKey =
    isOpen && stagedCoupon && !appliedCoupon && items.length > 0
      ? `${stagedCoupon}:${store?.id || ''}:${subtotal}`
      : null;

  // Check staged coupon status asynchronously when cart opens or subtotal changes
  useEffect(() => {
    if (!stagedValidationKey || !stagedCoupon) return;
    let cancelled = false;
    CatalogService.validateCoupon(stagedCoupon, store?.id, subtotal, user?.id).then(res => {
      if (cancelled) return;
      if (!res.valid && res.message) {
        setStagedHintState({ key: stagedValidationKey, message: res.message });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [stagedValidationKey, stagedCoupon, store?.id, subtotal, user?.id]);

  const stagedHint =
    stagedValidationKey && stagedHintState?.key === stagedValidationKey
      ? stagedHintState.message
      : null;

  const [phoneInput, setPhoneInput] = useState(customerPhone || (user?.phone ? user.phone.replace(/\D/g, '').slice(-10) : ''));
  const [phoneTouched, setPhoneTouched] = useState(false);

  const [deliveryNotes, setDeliveryNotes] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'cod' | 'cashfree'>('cod');
  const [cashfreeUnavailableNotice, setCashfreeUnavailableNotice] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [orderError, setOrderError] = useState<string | null>(null);
  const [confirmClearCart, setConfirmClearCart] = useState(false);
  const [placedOrder, setPlacedOrder] = useState<Order | null>(null);

  // Fetch authoritative saved addresses from food_addresses when Cart opens
  useEffect(() => {
    if (user?.id && isOpen) {
      refreshSavedAddresses();
    }
  }, [user?.id, isOpen, refreshSavedAddresses]);

  useEffect(() => {
    const derived = customerPhone || (user?.phone ? user.phone.replace(/\D/g, '').slice(-10) : '');
    if (!phoneInput && derived) {
      setPhoneInput(derived);
    }
  }, [customerPhone, user?.phone, phoneInput]);

  if (!isOpen) return null;

  const selectedSavedAddress =
    savedAddresses.find((a) => a.id === deliveryLocation?.addressId) || null;
  const hasValidSavedAddress = Boolean(
    user?.id &&
      selectedSavedAddress &&
      Number.isFinite(selectedSavedAddress.lat) &&
      Number.isFinite(selectedSavedAddress.lng)
  );
  const formattedSavedAddress = selectedSavedAddress
    ? formatFoodAddress(selectedSavedAddress)
    : '';
  const activeTagNormalized: 'Home' | 'Work' | 'Other' = (() => {
    const raw = (selectedSavedAddress?.label || deliveryLocation?.label || 'Home').toLowerCase();
    if (raw === 'work') return 'Work';
    if (raw === 'other') return 'Other';
    return 'Home';
  })();

  const cleanPhone = phoneInput.replace(/\D/g, '');
  const isPhoneValid = cleanPhone.length === 10;
  const isMultiStore = storeGroups.length > 1;
  const failedMinGroup = storeGroups.find((g) => !g.isMinSatisfied) || null;
  const storeMinOrder = failedMinGroup ? failedMinGroup.minRequired : store?.minOrder || 0;
  const isMinOrderSatisfied = !failedMinGroup;
  const canProceedToCheckout =
    items.length > 0 &&
    isMinOrderSatisfied &&
    isTotalValid &&
    (!user || !hasValidSavedAddress || isPhoneValid);

  const handleApplyCoupon = async (code: string) => {
    setCouponError(null);
    setIsApplyingCoupon(true);
    try {
      const res = await applyCoupon(code);
      if (!res.success) {
        setCouponError(res.message || 'Invalid coupon code');
      } else {
        setCouponInput('');
      }
    } catch {
      setCouponError('Unable to apply coupon. Please try again.');
    } finally {
      setIsApplyingCoupon(false);
    }
  };

  const handlePhoneChange = (val: string) => {
    const digits = val.replace(/\D/g, '').slice(0, 10);
    setPhoneInput(digits);
    setPhoneTouched(true);
    setCustomerPhone(digits);
  };


  const handleSelectAddrTag = (tag: 'Home' | 'Work' | 'Other') => {
    if (!user) {
      openAuthModal();
      return;
    }
    const match = savedAddresses.find(
      (a) => a.label?.toLowerCase() === tag.toLowerCase()
    );
    if (match) {
      setDeliveryLocation({
        lat: match.lat,
        lng: match.lng,
        address: formatFoodAddress(match),
        label: tag,
        addressId: match.id,
      });
    } else {
      setIsLocationModalOpen(true);
    }
  };

  const handleProceedToCheckout = () => {
    if (!user) {
      openAuthModal();
      return;
    }
    if (!hasValidSavedAddress || !selectedSavedAddress) {
      setIsLocationModalOpen(true);
      return;
    }
    if (!isPhoneValid) {
      setPhoneTouched(true);
      return;
    }
    if (!isMinOrderSatisfied) return;
    setViewPhase('checkout');
  };

  // Dynamically load Cashfree JS v3 Checkout SDK (via package or CDN fallback)
  const initCashfreeInstance = async (mode: 'sandbox' | 'production') => {
    try {
      const sdk = await loadCashfreeSdk({ mode });
      if (sdk && typeof sdk.checkout === 'function') {
        return sdk;
      }
    } catch {
      // Fallback to direct script tag if needed
    }
    if (typeof window !== 'undefined' && typeof window.Cashfree === 'function') {
      return window.Cashfree({ mode });
    }
    const loaded = await new Promise<boolean>((resolve) => {
      const script = document.createElement('script');
      script.src = 'https://sdk.cashfree.com/js/v3/cashfree.js';
      script.async = true;
      script.onload = () => resolve(true);
      script.onerror = () => resolve(false);
      document.body.appendChild(script);
    });
    if (loaded && typeof window !== 'undefined' && typeof window.Cashfree === 'function') {
      return window.Cashfree({ mode });
    }
    return null;
  };

  const handlePlaceOrder = async () => {
    if (!user) {
      openAuthModal();
      return;
    }
    if (items.length === 0) return;
    if (!hasValidSavedAddress || !selectedSavedAddress) {
      setOrderError(
        lang === 'ta'
          ? 'வரைபடத்தில் சேமிக்கப்பட்ட டெலிவரி முகவரியைத் தேர்ந்தெடுக்கவும்.'
          : 'Please select a saved delivery address pinned on the map before placing an order.'
      );
      setIsLocationModalOpen(true);
      return;
    }
    setOrderError(null);

    // ── UPI / Online Path via Authoritative Cashfree Edge Functions ────────
    if (paymentMethod === 'cashfree') {
      if (!CASHFREE_ENABLED) {
        setPaymentMethod('cod');
        setCashfreeUnavailableNotice(true);
        return;
      }
      setPlacing(true);
      try {
        // 1. Initial order placed with payment_status = 'pending' and status = 'pending'
        const initialOrder = await CatalogService.placeMultiStoreOrder({
          userId: user.id,
          storeGroups: storeGroups.map((g) => ({ store: g.store, items: g.items })),
          deliveryAddress: `${activeTagNormalized}: ${formattedSavedAddress}`,
          deliveryAddressId: selectedSavedAddress.id,
          deliveryLat: selectedSavedAddress.lat,
          deliveryLng: selectedSavedAddress.lng,
          customerName: selectedSavedAddress.name || user.name || user.email || 'Customer',
          customerPhone: cleanPhone,
          deliveryNotes: [
            selectedSavedAddress.secondary_phone || secondaryPhone
              ? `Alt Phone: +91 ${selectedSavedAddress.secondary_phone || secondaryPhone}`
              : '',
            deliveryNotes,
          ]
            .filter(Boolean)
            .join(' | '),
          paymentMethod: 'upi',
          appliedCouponId: discount > 0 ? appliedCoupon?.id : undefined,
          appliedCouponCode: discount > 0 ? appliedCoupon?.code : undefined,
          appliedCouponStoreId: discount > 0 ? appliedCoupon?.store_id : undefined,
        });

        // 2. Call Edge Function cashfree-create-order
        const { data: createData, error: createError } = await supabase.functions.invoke('cashfree-create-order', {
          body: {
            orderId: initialOrder.id,
            amount: initialOrder.total,
            receipt: initialOrder.id,
          },
        });

        if (createError || !createData || !createData.payment_session_id) {
          console.warn('[CartDrawer] Cashfree order creation notice:', createError || createData);
          setOrderError(
            lang === 'ta'
              ? 'ஆன்லைன் கட்டண சேவையை துவக்க முடியவில்லை. டெலிவரியில் பணம் செலுத்த தேர்வு செய்யலாம்.'
              : 'Could not initialize online payment gateway. Please choose Cash on Delivery or try again.'
          );
          setPlacing(false);
          return;
        }

        // 3. Load Cashfree Checkout SDK
        const cfMode: 'sandbox' | 'production' =
          createData.environment === 'PRODUCTION' || createData.environment === 'production'
            ? 'production'
            : 'sandbox';
        const cashfree = await initCashfreeInstance(cfMode);
        if (!cashfree) {
          setOrderError(
            lang === 'ta'
              ? 'கட்டண கேட்வேயை ஏற்ற முடியவில்லை. தயவுசெய்து உங்கள் இணைய இணைப்பைச் சரிபார்க்கவும்.'
              : 'Payment gateway could not be loaded. Please check your connection or choose Cash on Delivery.'
          );
          setPlacing(false);
          return;
        }

        // 4. Open Cashfree Checkout modal
        const checkoutResult = await cashfree.checkout({
          paymentSessionId: createData.payment_session_id,
          redirectTarget: '_modal',
        });

        if (checkoutResult?.error) {
          setPlacing(false);
          setOrderError(
            lang === 'ta'
              ? 'பணம் செலுத்துதல் ரத்துசெய்யப்பட்டது. நீங்கள் மீண்டும் முயற்சிக்கலாம் அல்லது டெலிவரியில் பணம் செலுத்தலாம்.'
              : checkoutResult.error.message || 'Payment was cancelled or dismissed. You can try again or choose Cash on Delivery.'
          );
          return;
        }

        // 5. Authoritative server-side verification via cashfree-verify Edge Function
        const cfOrderId = createData.cashfree_order_id || createData.order_id;
        const { data: verifyData, error: verifyError } = await supabase.functions.invoke('cashfree-verify', {
          body: {
            order_id: initialOrder.id,
            cashfree_order_id: cfOrderId,
          },
        });

        if (verifyError || !verifyData || !verifyData.success) {
          console.warn('[CartDrawer] Payment verification rejected by server:', verifyError || verifyData);
          setOrderError(
            lang === 'ta'
              ? 'கட்டண சரிபார்ப்பு தோல்வியடைந்தது. தொகை பிடித்தம் செய்யப்பட்டிருந்தால் தானாகவே திருப்பித் தரப்படும்.'
              : 'Payment verification failed. If your account was debited, it will be refunded automatically.'
          );
          setPlacing(false);
          return;
        }

        // 6. Only upon server verification is the order marked paid and confirmed
        const paymentId = verifyData.cashfree_payment_id || cfOrderId;
        const verifiedOrder: Order = {
          ...initialOrder,
          payment_status: 'paid',
          status: 'confirmed',
          payment_ref: paymentId,
          cashfree_order_id: cfOrderId,
          cashfree_payment_id: paymentId,
        };

        CatalogService.saveActiveOrderLocal(verifiedOrder);
        confetti({ particleCount: 120, spread: 70, origin: { y: 0.6 } });
        setPlacedOrder(verifiedOrder);
        clearCart();
        setViewPhase('confirmation');

        if (onOrderPlaced) {
          onOrderPlaced(verifiedOrder);
        }
      } catch (err: any) {
        setOrderError(
          err?.message ||
            (lang === 'ta'
              ? 'ஆர்டர் செய்ய முடியவில்லை. மீண்டும் முயற்சிக்கவும்.'
              : 'Could not place order right now. Please try again.')
        );
      } finally {
        setPlacing(false);
      }
      return;
    }

    // ── Cash on Delivery Path ───────────────────────────────────────────────
    setPlacing(true);
    try {
      const order = await CatalogService.placeMultiStoreOrder({
        userId: user.id,
        storeGroups: storeGroups.map((g) => ({ store: g.store, items: g.items })),
        deliveryAddress: `${activeTagNormalized}: ${formattedSavedAddress}`,
        deliveryAddressId: selectedSavedAddress.id,
        deliveryLat: selectedSavedAddress.lat,
        deliveryLng: selectedSavedAddress.lng,
        customerName: selectedSavedAddress.name || user.name || user.email || 'Customer',
        customerPhone: cleanPhone,
        deliveryNotes: [
          selectedSavedAddress.secondary_phone || secondaryPhone
            ? `Alt Phone: +91 ${selectedSavedAddress.secondary_phone || secondaryPhone}`
            : '',
          deliveryNotes,
        ]
          .filter(Boolean)
          .join(' | '),
        paymentMethod: 'cod',
        appliedCouponId: discount > 0 ? appliedCoupon?.id : undefined,
        appliedCouponCode: discount > 0 ? appliedCoupon?.code : undefined,
        appliedCouponStoreId: discount > 0 ? appliedCoupon?.store_id : undefined,
      });

      confetti({ particleCount: 120, spread: 70, origin: { y: 0.6 } });
      setPlacedOrder(order);
      clearCart();
      setViewPhase('confirmation');

      if (onOrderPlaced) {
        onOrderPlaced(order);
      }
    } catch (err: any) {
      setOrderError(
        err?.message ||
          (lang === 'ta'
            ? 'ஆர்டர் செய்ய முடியவில்லை. மீண்டும் முயற்சிக்கவும்.'
            : 'Could not place order right now. Please try again.')
      );
    } finally {
      setPlacing(false);
    }
  };

  const domain = items[0]?.domain || 'food';
  const isGrocery = domain === 'grocery';

  return (
    <div className="cart-drawer-backdrop" onClick={() => setIsOpen(false)}>
      <div className="cart-drawer-card" onClick={e => e.stopPropagation()}>
        {/* Top Handle bar on mobile matching Android */}
        <div className="cart-drawer-mobile-handle" />

        {/* ─── PHASE 1: CART REVIEW ─── */}
        {viewPhase === 'cart' && (
          <>
            {/* Header */}
            <div className="cart-header-row">
              <div className="cart-header-left">
                <button
                  className="cart-icon-btn"
                  onClick={() => setIsOpen(false)}
                  title="Close Cart"
                >
                  <ArrowLeft size={20} color="#0F172A" />
                </button>
                <div className="cart-header-title-box">
                  <h3 className="cart-header-title">{t('cart.title')}</h3>
                  {items.length > 0 && (
                    <span className="cart-item-count-chip">
                      {items.length} {items.length === 1 ? 'ITEM' : 'ITEMS'}
                    </span>
                  )}
                </div>
              </div>

              {items.length > 0 && (
                confirmClearCart ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <button
                      type="button"
                      className="cart-clear-btn"
                      style={{ backgroundColor: '#FEF2F2', fontWeight: 800 }}
                      onClick={() => {
                        clearCart();
                        setConfirmClearCart(false);
                      }}
                    >
                      {lang === 'ta' ? 'உறுதிப்படுத்து' : 'Clear All'}
                    </button>
                    <button
                      type="button"
                      className="cart-clear-btn"
                      style={{ color: '#64748B' }}
                      onClick={() => setConfirmClearCart(false)}
                    >
                      {lang === 'ta' ? 'ரத்து' : 'Cancel'}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="cart-clear-btn"
                    onClick={() => setConfirmClearCart(true)}
                    title="Clear Cart"
                  >
                    <Trash2 size={16} />
                    <span>{lang === 'ta' ? 'அழி' : 'Clear'}</span>
                  </button>
                )
              )}
            </div>

            {items.length === 0 ? (
              <div className="cart-empty-view">
                <div className="cart-empty-icon-wrap">
                  <ShoppingBag size={48} color="#9E00B5" />
                </div>
                <h4 className="cart-empty-title">
                  {t('cart.empty_title') || (lang === 'ta' ? 'கூடை காலியாக உள்ளது' : 'Cart is empty')}
                </h4>
                <p className="cart-empty-desc">
                  {lang === 'ta'
                    ? 'உங்கள் கூடையில் பொருட்கள் எதுவும் இல்லை. சிறந்த உணவகங்கள் அல்லது மளிகைக் கடைகளை ஆராயுங்கள்!'
                    : 'Your cart is empty. Explore top restaurants and grocery stores to add delicious items!'}
                </p>
                <button
                  className="cart-empty-browse-btn"
                  onClick={() => setIsOpen(false)}
                >
                  {lang === 'ta' ? 'பொருட்களை உலாவுக' : 'Browse Stores & Items'}
                </button>
              </div>
            ) : (
              <div className="cart-scroll-content">
                {/* Store Header / Multi-Store Route & Savings Banner */}
                {isMultiStore ? (
                  <div className="cart-ms-banner">
                    <div className="cart-ms-banner-top">
                      <span className="cart-ms-badge">
                        <Sparkles size={13} aria-hidden="true" />
                        <span>
                          {lang === 'ta'
                            ? `${storeGroups.length}-கடை கூட்டு டெலிவரி`
                            : `${storeGroups.length}-Stop Multi-Store Delivery`}
                        </span>
                      </span>
                      {feeBreakdown.multiStoreSavings > 0 && (
                        <span className="cart-ms-save-pill">
                          {lang === 'ta'
                            ? `₹${Math.round(feeBreakdown.multiStoreSavings)} சேமிப்பு`
                            : `Save ₹${Math.round(feeBreakdown.multiStoreSavings)}`}
                        </span>
                      )}
                    </div>
                    <div className="cart-ms-route-line">
                      {feeBreakdown.orderedStops.map((st, idx) => (
                        <React.Fragment key={st.id}>
                          <span className="cart-ms-stop-tag">
                            {idx + 1}. {st.name}
                          </span>
                          <ArrowRight size={12} className="cart-ms-arrow" aria-hidden="true" />
                        </React.Fragment>
                      ))}
                      <span className="cart-ms-stop-tag you">{lang === 'ta' ? 'நீங்கள்' : 'You'}</span>
                    </div>
                    <span className="cart-ms-route-meta">
                      {feeBreakdown.optimalRouteKm} km optimal route • {feeBreakdown.deliveryTime}
                    </span>
                  </div>
                ) : (
                  <>
                    <div className="cart-store-card">
                      <div className="cart-store-icon-wrap">
                        {isGrocery ? (
                          <ShoppingBag size={20} color="#9E00B5" />
                        ) : (
                          <UtensilsCrossed size={20} color="#9E00B5" />
                        )}
                      </div>
                      <div className="cart-store-info">
                        <span className="cart-store-name">
                          {store?.name || items[0]?.storeName || 'Quickora Merchant'}
                        </span>
                        <span className="cart-store-sub">
                          {isGrocery ? 'Grocery Essentials' : 'Instant Food Delivery'} • {feeBreakdown.deliveryTime}
                        </span>
                      </div>
                    </div>
                    {multiStoreConfig.enabled && stores.length < multiStoreConfig.maxStores && (
                      <div className="cart-ms-tip-pill">
                        <Sparkles size={13} aria-hidden="true" />
                        <span>
                          {lang === 'ta'
                            ? `அருகிலுள்ள மேலும் ${multiStoreConfig.maxStores - stores.length} கடைகளை +₹${multiStoreConfig.extraStopFee}/கடை கட்டணத்தில் இதே ஆர்டரில் சேர்க்கலாம்!`
                            : `Add up to ${multiStoreConfig.maxStores - stores.length} more nearby stores in this order for just +₹${multiStoreConfig.extraStopFee}/stop!`}
                        </span>
                      </div>
                    )}
                  </>
                )}

                {/* Offer Guidance / Savings Banner matching Android savingsBanner */}
                {discount > 0 ? (
                  <div className="cart-savings-banner applied">
                    <Sparkles size={16} color="#9E00B5" />
                    <span className="cart-savings-txt">
                      {lang === 'ta' ? `இந்த ஆர்டரில் ₹${discount} கூப்பன் தள்ளுபடி!` : `You are saving ₹${discount} with your coupon!`}
                    </span>
                  </div>
                ) : (
                  <div className="cart-savings-banner">
                    <Tag size={15} color="#9E00B5" />
                    <span className="cart-savings-txt">
                      {lang === 'ta' ? 'கூப்பன் தள்ளுபடியைப் பெற கீழே தேர்வு செய்க' : 'Select a coupon code below to unlock savings!'}
                    </span>
                  </div>
                )}

                {/* Items Section — Grouped cleanly per Store */}
                <div className="cart-section-box">
                  <h4 className="cart-section-title">
                    {isMultiStore
                      ? lang === 'ta'
                        ? `கூடையில் உள்ளவை (${storeGroups.length} கடைகள்)`
                        : `Items in Cart (${storeGroups.length} Stores)`
                      : lang === 'ta'
                      ? 'கூடையில் உள்ளவை'
                      : 'Items in Cart'}
                  </h4>

                  <div className="cart-ms-groups">
                    {storeGroups.map((group, groupIdx) => {
                      const stopIndex = Math.max(
                        1,
                        feeBreakdown.orderedStops.findIndex((s) => s.id === group.store.id) + 1
                      );
                      return (
                        <div key={group.store.id} className={`cart-ms-group ${isMultiStore ? 'multi' : ''}`}>
                          {isMultiStore && (
                            <div className="cart-ms-group-head">
                              <div className="cart-ms-group-title">
                                <span className="cart-ms-stop-num">Stop {stopIndex || groupIdx + 1}</span>
                                <strong>{group.store.name}</strong>
                                <span className="cart-ms-domain-tag">
                                  {group.store.domain === 'grocery' ? 'Grocery' : 'Food'}
                                </span>
                              </div>
                              <div className="cart-ms-group-right">
                                <span className="cart-ms-group-sub">₹{group.subtotal.toFixed(0)}</span>
                                <button
                                  type="button"
                                  className="cart-ms-remove-store"
                                  onClick={() => removeStore(group.store.id)}
                                  aria-label={`Remove ${group.store.name}`}
                                  title={`Remove ${group.store.name}`}
                                >
                                  <Trash2 size={13} />
                                </button>
                              </div>
                            </div>
                          )}

                          {!group.isMinSatisfied && (
                            <div className="cart-ms-min-warn">
                              <AlertTriangle size={13} aria-hidden="true" />
                              <span>
                                {lang === 'ta'
                                  ? `${group.store.name}-ல் இன்னும் ₹${Math.ceil(group.minRequired - group.subtotal)} சேர்க்கவும் (குறைந்தபட்சம் ₹${group.minRequired})`
                                  : `Add ₹${Math.ceil(group.minRequired - group.subtotal)} more from ${group.store.name} (min ₹${group.minRequired})`}
                              </span>
                            </div>
                          )}

                          <div className="cart-items-list">
                            {group.items.map(cartItem => {
                              const itemTotal = cartItem.item.price * cartItem.quantity;
                              const hasDiscount = cartItem.item.originalPrice && cartItem.item.originalPrice > cartItem.item.price;

                              return (
                                <div key={cartItem.item.id} className="cart-item-row">
                                  <div className="cart-item-img-wrap">
                                    {cartItem.item.imageUrl ? (
                                      <img
                                        src={cartItem.item.imageUrl}
                                        alt={cartItem.item.name}
                                        className="cart-item-img"
                                      />
                                    ) : (
                                      <div className="cart-item-img-placeholder">
                                        <UtensilsCrossed size={18} color="#94A3B8" />
                                      </div>
                                    )}
                                  </div>

                                  <div className="cart-item-details">
                                    <div className="cart-veg-badge-wrap">
                                      <span
                                        className={'cart-veg-badge ' + (cartItem.item.isVeg ? 'veg' : 'non-veg')}
                                        title={cartItem.item.isVeg ? 'Vegetarian' : 'Non-Vegetarian'}
                                      >
                                        <span className="cart-veg-dot" />
                                      </span>
                                    </div>
                                    <span className="cart-item-name">{cartItem.item.name}</span>
                                    {cartItem.item.unit && (
                                      <span className="cart-item-unit">{cartItem.item.unit}</span>
                                    )}
                                    <div className="cart-item-price-wrap">
                                      <span className="cart-item-price">₹{itemTotal}</span>
                                      {hasDiscount && (
                                        <span className="cart-item-old-price">
                                          ₹{(cartItem.item.originalPrice || 0) * cartItem.quantity}
                                        </span>
                                      )}
                                    </div>
                                  </div>

                                  <div className="cart-qty-stepper">
                                    <button
                                      className="cart-qty-btn"
                                      onClick={() => {
                                        if (cartItem.quantity === 1) {
                                          removeItem(cartItem.item.id);
                                        } else {
                                          updateQuantity(cartItem.item.id, -1);
                                        }
                                      }}
                                      aria-label="Decrease quantity"
                                    >
                                      {cartItem.quantity === 1 ? (
                                        <Trash2 size={13} color="#EF4444" />
                                      ) : (
                                        <Minus size={13} />
                                      )}
                                    </button>
                                    <span className="cart-qty-num">{cartItem.quantity}</span>
                                    <button
                                      className="cart-qty-btn"
                                      onClick={() => updateQuantity(cartItem.item.id, 1)}
                                      aria-label="Increase quantity"
                                    >
                                      <Plus size={13} />
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Coupon Section matching Android appliedCouponCard & couponInputRow */}
                <div className="cart-section-box">
                  <h4 className="cart-section-title">
                    {lang === 'ta' ? 'கூப்பன்கள் மற்றும் சலுகைகள்' : 'Coupons & Offers'}
                  </h4>

                  {appliedCoupon ? (
                    <div className="cart-applied-coupon-card">
                      <div className="cart-applied-coupon-left">
                        <div className="cart-coupon-icon-circle">
                          <Tag size={16} color="#166534" />
                        </div>
                        <div>
                          <span className="cart-applied-coupon-code">{appliedCoupon.code}</span>
                          <span className="cart-applied-coupon-saved">
                            {discount > 0
                              ? lang === 'ta'
                                ? `₹${discount} சேமிக்கப்பட்டது!`
                                : `₹${discount} saved with this coupon!`
                              : appliedCoupon.min_order_amount && subtotal < appliedCoupon.min_order_amount
                              ? lang === 'ta'
                                ? `தள்ளுபடி பெற இன்னும் ₹${Math.ceil(appliedCoupon.min_order_amount - subtotal)} சேர்க்கவும்`
                                : `Add ₹${Math.ceil(appliedCoupon.min_order_amount - subtotal)} more to unlock this discount`
                              : lang === 'ta'
                              ? 'கூப்பன் இணைக்கப்பட்டது'
                              : 'Coupon attached to order'}
                          </span>
                        </div>
                      </div>
                      <button
                        className="cart-remove-coupon-btn"
                        onClick={removeCoupon}
                      >
                        {lang === 'ta' ? 'நீக்கு' : 'Remove'}
                      </button>
                    </div>
                  ) : (
                    <>
                      {/* Live Promo Code Input (Authoritatively verified against Supabase) */}
                      <form
                        className="cart-coupon-input-row"
                        onSubmit={e => {
                          e.preventDefault();
                          if (couponInput.trim()) {
                            handleApplyCoupon(couponInput);
                          }
                        }}
                      >
                        <input
                          type="text"
                          className="cart-coupon-input"
                          placeholder={lang === 'ta' ? 'கூப்பன் குறியீடு' : 'Promo or coupon code'}
                          value={couponInput}
                          onChange={e => {
                            setCouponInput(e.target.value);
                            setCouponError(null);
                          }}
                        />
                        <button
                          type="submit"
                          className="cart-apply-btn"
                          disabled={!couponInput.trim() || isApplyingCoupon}
                        >
                          {isApplyingCoupon ? '...' : lang === 'ta' ? 'பயன்படுத்து' : 'Apply'}
                        </button>
                      </form>

                      {couponError && (
                        <p className="cart-coupon-error-txt">{couponError}</p>
                      )}

                      {stagedCoupon && (
                        <div
                          style={{
                            marginTop: '10px',
                            padding: '10px 12px',
                            borderRadius: '10px',
                            background: '#FBF0FD',
                            border: '1px dashed #9E00B5',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: '8px',
                            fontSize: '12px',
                            color: '#7C008E',
                          }}
                        >
                          <div>
                            <strong>{stagedCoupon}</strong>{' '}
                            {stagedHint
                              ? `— ${stagedHint}`
                              : lang === 'ta'
                              ? '— ஆர்டர் தயார் ஆனதும் தானாகப் பயன்படுத்தப்படும்'
                              : '— Ready to auto-apply when eligible'}
                          </div>
                          <button
                            type="button"
                            onClick={clearStagedCoupon}
                            style={{
                              background: 'transparent',
                              border: 'none',
                              color: '#9E00B5',
                              fontWeight: 700,
                              cursor: 'pointer',
                              fontSize: '11px',
                            }}
                          >
                            {lang === 'ta' ? 'நீக்கு' : 'Clear'}
                          </button>
                        </div>
                      )}

                      {onOpenOffers && (
                        <button
                          type="button"
                          className="cart-browse-coupons-btn"
                          onClick={() => {
                            setIsOpen(false);
                            onOpenOffers();
                          }}
                        >
                          <Tag size={14} color="#9E00B5" />
                          <span>
                            {lang === 'ta'
                              ? 'கிடைக்கும் சலுகைகளைக் காண்க'
                              : 'View Available Offers & Coupons'}
                          </span>
                          <ChevronRight size={15} color="#94A3B8" style={{ marginLeft: 'auto' }} />
                        </button>
                      )}
                    </>
                  )}
                </div>

                {/* Customer Phone Verification (shown when signed in) */}
                {user && (
                  <div className="cart-section-box">
                    <h4 className="cart-section-title">
                      {lang === 'ta' ? 'தொடர்பு தொலைபேசி எண்' : 'Contact Phone Number'}
                    </h4>
                    <div className={'cart-phone-input-row ' + (phoneTouched && !isPhoneValid ? 'error' : '')}>
                      <div className="cart-phone-prefix">
                        <span>+91</span>
                      </div>
                      <input
                        id="cart-contact-phone"
                        name="contactPhone"
                        type="tel"
                        inputMode="numeric"
                        maxLength={10}
                        className="cart-phone-input"
                        placeholder="10-digit mobile number"
                        value={phoneInput}
                        onChange={e => handlePhoneChange(e.target.value)}
                        onBlur={() => setPhoneTouched(true)}
                      />
                      {isPhoneValid && (
                        <CheckCircle2 size={16} color="#16A34A" />
                      )}
                    </div>
                    {phoneTouched && !isPhoneValid && (
                      <p className="cart-field-error-txt">
                        {lang === 'ta' ? 'சரியான 10-இலக்க மொபைல் எண்ணை உள்ளிடுக' : 'Please enter a valid 10-digit Indian phone number.'}
                      </p>
                    )}
                  </div>
                )}

                {/* Delivery Location Section matching Android locationBox */}
                <div className="cart-section-box">
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '8px',
                      marginBottom: '10px',
                    }}
                  >
                    <h4 className="cart-section-title" style={{ marginBottom: 0 }}>
                      {lang === 'ta' ? 'டெலிவரி முகவரி' : 'Delivery Location'}
                    </h4>
                    <button
                      type="button"
                      onClick={() => setIsLocationModalOpen(true)}
                      style={{
                        fontSize: '11.5px',
                        fontWeight: 700,
                        color: '#9E00B5',
                        background: '#FBF0FD',
                        border: '1px solid rgba(158, 0, 181, 0.25)',
                        borderRadius: '9999px',
                        padding: '4px 10px',
                        cursor: 'pointer',
                      }}
                    >
                      {lang === 'ta' ? 'மாற்று / வரைபடம்' : 'Change / Pick on Map'}
                    </button>
                  </div>
                  <div className="cart-address-tags-row">
                    {(['Home', 'Work', 'Other'] as const).map(tag => {
                      const hasTagSaved = savedAddresses.some(
                        (a) => a.label?.toLowerCase() === tag.toLowerCase()
                      );
                      const isTagActive = hasValidSavedAddress && activeTagNormalized === tag;
                      return (
                        <button
                          key={tag}
                          type="button"
                          className={'cart-addr-tag ' + (isTagActive ? 'active' : '')}
                          onClick={() => handleSelectAddrTag(tag)}
                          title={
                            hasTagSaved
                              ? `Use saved ${tag} address`
                              : `Add ${tag} address on map`
                          }
                        >
                          {tag}
                          {!hasTagSaved ? ' +' : ''}
                        </button>
                      );
                    })}
                  </div>

                  {loadingAddresses && user ? (
                    <div
                      className="cart-location-input-wrap"
                      style={{ justifyContent: 'flex-start', height: 'auto', padding: '12px 14px' }}
                    >
                      <MapPin size={18} color="#9E00B5" />
                      <span style={{ fontSize: '13px', color: '#64748B' }}>
                        {lang === 'ta' ? 'சேமிக்கப்பட்ட முகவரிகளை ஏற்றுகிறது...' : 'Loading saved addresses...'}
                      </span>
                    </div>
                  ) : hasValidSavedAddress && selectedSavedAddress ? (
                    <div
                      onClick={() => setIsLocationModalOpen(true)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setIsLocationModalOpen(true);
                        }
                      }}
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: '10px',
                        padding: '12px 14px',
                        borderRadius: '12px',
                        backgroundColor: '#FAF5FF',
                        border: '1.5px solid rgba(158, 0, 181, 0.25)',
                        cursor: 'pointer',
                      }}
                    >
                      <MapPin size={18} color="#9E00B5" style={{ marginTop: '2px', flexShrink: 0 }} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', marginBottom: '3px' }}>
                          <span style={{ fontSize: '12.5px', fontWeight: 700, color: '#0F172A' }}>
                            {selectedSavedAddress.name}
                          </span>
                          <span
                            style={{
                              fontSize: '10px',
                              fontWeight: 700,
                              color: '#15803D',
                              background: '#DCFCE7',
                              padding: '1px 7px',
                              borderRadius: '9999px',
                            }}
                          >
                            {lang === 'ta' ? 'வரைபட முகவரி' : 'Pinned on Map'}
                          </span>
                        </div>
                        <p style={{ margin: 0, fontSize: '13px', color: '#334155', lineHeight: 1.4 }}>
                          {formattedSavedAddress}
                        </p>
                      </div>
                      <ChevronRight size={16} color="#9E00B5" style={{ marginTop: '2px', flexShrink: 0 }} />
                    </div>
                  ) : (
                    <div
                      style={{
                        padding: '12px 14px',
                        borderRadius: '12px',
                        backgroundColor: '#FFFBEB',
                        border: '1px dashed #F59E0B',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '10px',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                        <AlertTriangle size={16} color="#D97706" style={{ marginTop: '2px', flexShrink: 0 }} />
                        <span style={{ fontSize: '12.5px', color: '#92400E', lineHeight: 1.4 }}>
                          {!user
                            ? lang === 'ta'
                              ? 'உள்நுழைந்து வரைபடத்தில் டெலிவரி முகவரியை சேமித்த பிறகே ஆர்டர் செய்ய முடியும்.'
                              : 'Sign in and pin your delivery address on the map to place an order.'
                            : lang === 'ta'
                            ? 'சேமிக்கப்பட்ட டெலிவரி முகவரி இல்லை. ஆர்டர் செய்ய வரைபடத்தில் உங்கள் இடத்தைத் தேர்ந்தெடுத்து சேமிக்கவும்.'
                            : 'No saved delivery address selected. Pin your location on the map and save your address to continue.'}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          if (!user) openAuthModal();
                          else setIsLocationModalOpen(true);
                        }}
                        style={{
                          alignSelf: 'flex-start',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                          padding: '8px 14px',
                          borderRadius: '10px',
                          border: 'none',
                          backgroundColor: '#9E00B5',
                          color: '#FFFFFF',
                          fontSize: '12.5px',
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        <MapPin size={14} />
                        <span>
                          {!user
                            ? lang === 'ta'
                              ? 'உள்நுழைந்து முகவரி சேர்'
                              : 'Sign In & Select Address'
                            : lang === 'ta'
                            ? 'வரைபடத்தில் முகவரி தேர்ந்தெடுக்கவும்'
                            : 'Pick & Save Address on Map'}
                        </span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Modern Receipt Card matching Android receiptCard */}
                <div className="cart-section-box">
                  <div className="cart-receipt-card">
                    <h4 className="cart-receipt-title">{t('cart.bill_details')}</h4>

                    <div className="cart-receipt-row">
                      <span className="cart-receipt-label">{t('cart.item_total')}</span>
                      <span className="cart-receipt-val">₹{subtotal.toFixed(2)}</span>
                    </div>

                    {discount > 0 && (
                      <div className="cart-receipt-row discount">
                        <span className="cart-receipt-label green">
                          {appliedCoupon ? `Coupon Discount (${appliedCoupon.code})` : 'Offer Savings'}
                        </span>
                        <span className="cart-receipt-val green">-₹{discount.toFixed(2)}</span>
                      </div>
                    )}

                    <div className="cart-receipt-row">
                      <span className="cart-receipt-label">
                        {feeBreakdown.primaryIncludedKm === 0
                          ? `${t('cart.delivery_fee')} (Base ₹${feeBreakdown.primaryBaseFee})`
                          : `${t('cart.delivery_fee')} (${feeBreakdown.primaryIncludedKm} km base)`}
                      </span>
                      <span className="cart-receipt-val">₹{feeBreakdown.primaryBaseFee.toFixed(2)}</span>
                    </div>

                    {isMultiStore && feeBreakdown.extraStopFeeTotal > 0 && (
                      <div className="cart-receipt-row">
                        <span className="cart-receipt-label">
                          Extra Store Pickup ({feeBreakdown.stopCount - 1} {feeBreakdown.stopCount - 1 === 1 ? 'stop' : 'stops'} · +{((feeBreakdown.stopCount - 1) * feeBreakdown.extraStopIncludedKm).toFixed(0)} km)
                        </span>
                        <span className="cart-receipt-val">+₹{feeBreakdown.extraStopFeeTotal.toFixed(2)}</span>
                      </div>
                    )}

                    {feeBreakdown.extraKm > 0 && (
                      <div className="cart-receipt-row">
                        <span className="cart-receipt-label muted">
                          {feeBreakdown.primaryIncludedKm === 0
                            ? `Road Distance (${feeBreakdown.extraKm.toFixed(1)} km × ₹${feeBreakdown.perKmRate})`
                            : `Extra Distance (${feeBreakdown.extraKm.toFixed(1)} km × ₹${feeBreakdown.perKmRate})`}
                        </span>
                        <span className="cart-receipt-val muted">+₹{feeBreakdown.extraDistanceFee.toFixed(2)}</span>
                      </div>
                    )}

                    {isMultiStore && feeBreakdown.multiStoreSavings > 0 && (
                      <div className="cart-receipt-row discount">
                        <span className="cart-receipt-label green">Multi-Store Delivery Savings</span>
                        <span className="cart-receipt-val green">Saved ₹{feeBreakdown.multiStoreSavings.toFixed(0)}</span>
                      </div>
                    )}

                    {feeBreakdown.customerSurgeFee > 0 && (
                      <div className="cart-receipt-row">
                        <span className="cart-receipt-label" style={{ color: '#B45309', fontWeight: 600 }}>
                          {formatSurgeLabel(feeBreakdown.surgeType)}
                        </span>
                        <span className="cart-receipt-val" style={{ color: '#B45309', fontWeight: 600 }}>
                          +₹{feeBreakdown.customerSurgeFee.toFixed(2)}
                        </span>
                      </div>
                    )}

                    {gstAmount > 0 && (
                      <div className="cart-receipt-row">
                        <span className="cart-receipt-label muted">GST on Delivery ({feeBreakdown.gstPercentage}%)</span>
                        <span className="cart-receipt-val muted">₹{gstAmount.toFixed(2)}</span>
                      </div>
                    )}

                    {/* Dashed divider matching Android receiptDivider */}
                    <div className="cart-receipt-dashed-divider" />

                    <div className="cart-receipt-row total">
                      <span className="cart-receipt-total-label">{t('cart.to_pay')}</span>
                      <span className="cart-receipt-total-val">
                        {isTotalValid ? `₹${total.toFixed(2)}` : '--'}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Minimum Order Warning matching Android minOrderWarning */}
                {!isMinOrderSatisfied && failedMinGroup && (
                  <div className="cart-min-order-warning">
                    <AlertTriangle size={16} color="#B45309" />
                    <span className="cart-min-order-txt">
                      {isMultiStore
                        ? `Minimum for ${failedMinGroup.store.name} is ₹${failedMinGroup.minRequired}. Add ₹${Math.ceil(failedMinGroup.minRequired - failedMinGroup.subtotal)} more to proceed.`
                        : `Minimum order is ₹${storeMinOrder}. Add ₹${(storeMinOrder - subtotal).toFixed(2)} more to proceed.`}
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Sticky Floating Checkout Button matching Android checkoutBtn */}
            {items.length > 0 && (
              <div className="cart-footer-bar">
                {user && !hasValidSavedAddress && (
                  <p
                    style={{
                      margin: '0 0 8px',
                      fontSize: '12px',
                      fontWeight: 600,
                      color: '#B45309',
                      textAlign: 'center',
                    }}
                  >
                    {lang === 'ta'
                      ? 'தொடர மேலே வரைபடத்தில் டெலிவரி முகவரியைத் தேர்ந்தெடுத்து சேமிக்கவும்.'
                      : 'Please pick and save your delivery address on the map above to checkout.'}
                  </p>
                )}
                <button
                  className={'cart-proceed-btn ' + (!canProceedToCheckout ? 'disabled' : '')}
                  disabled={!canProceedToCheckout}
                  onClick={handleProceedToCheckout}
                >
                  <div className="cart-proceed-btn-left">
                    <span className="cart-proceed-btn-total">
                      {isTotalValid ? `₹${total.toFixed(2)}` : '--'}
                    </span>
                    <span className="cart-proceed-btn-sub">{t('cart.total_payable')}</span>
                  </div>

                  <div className="cart-proceed-btn-right">
                    <span className="cart-proceed-btn-txt">
                      {!user
                        ? lang === 'ta'
                          ? 'ஆர்டர் செய்ய உள்நுழைக'
                          : 'Sign In to Checkout'
                        : !hasValidSavedAddress
                        ? lang === 'ta'
                          ? 'டெலிவரி முகவரி தேர்ந்தெடுக்கவும்'
                          : 'Select Delivery Address'
                        : t('cart.proceed_checkout')}
                    </span>
                    <ArrowRight size={18} color="#FFFFFF" />
                  </div>
                </button>
              </div>
            )}
          </>
        )}

        {/* ─── PHASE 2: CHECKOUT SCREEN matching Android checkout.tsx ─── */}
        {viewPhase === 'checkout' && (
          <>
            <div className="cart-header-row">
              <button
                className="cart-icon-btn"
                onClick={() => setViewPhase('cart')}
                title="Back to Cart"
              >
                <ArrowLeft size={20} color="#0F172A" />
              </button>
              <h3 className="cart-header-title">{lang === 'ta' ? 'செக்அவுட்' : 'Checkout'}</h3>
              <div style={{ width: 36 }} />
            </div>

            <div className="cart-scroll-content">
              {/* Delivery Destination Card */}
              <div className="cart-section-box">
                <h4 className="cart-section-title">
                  {lang === 'ta' ? 'டெலிவரி செல்லும் இடம்' : 'Delivery To'}
                </h4>
                <div className="checkout-location-card">
                  <div className="checkout-location-icon">
                    <MapPin size={22} color="#9E00B5" />
                  </div>
                  <div className="checkout-location-info">
                    <span className="checkout-location-tag">
                      {activeTagNormalized}
                      {selectedSavedAddress?.name ? ` • ${selectedSavedAddress.name}` : ''}
                    </span>
                    <p className="checkout-location-txt">
                      {hasValidSavedAddress
                        ? formattedSavedAddress
                        : lang === 'ta'
                        ? 'சரியான டெலிவரி முகவரியைத் தேர்ந்தெடுக்கவும்'
                        : 'Select a saved map address'}
                    </p>
                    <span className="checkout-location-phone">Phone: +91 {cleanPhone}</span>
                  </div>
                  <button
                    className="checkout-change-link"
                    onClick={() => setIsLocationModalOpen(true)}
                  >
                    {lang === 'ta' ? 'மாற்று' : 'Change'}
                  </button>
                </div>
              </div>

              {/* Instructions Box matching Android inputBox */}
              <div className="cart-section-box">
                <h4 className="cart-section-title">
                  {domain === 'food'
                    ? (lang === 'ta' ? 'சமையல் குறிப்புகள்' : 'Cooking Instructions')
                    : (lang === 'ta' ? 'டெலிவரி குறிப்புகள்' : 'Delivery Instructions')}
                </h4>
                <div className="checkout-instructions-box">
                  {domain === 'food' ? (
                    <ChefHat size={18} color="#64748B" />
                  ) : (
                    <ShoppingBag size={18} color="#64748B" />
                  )}
                  <input
                    type="text"
                    className="checkout-instructions-input"
                    placeholder={
                      domain === 'food'
                        ? lang === 'ta'
                          ? 'எ.கா. காரம் குறைவாக, வாசலில் வைக்கவும்...'
                          : 'e.g. Less spicy, extra sauce, leave at door...'
                        : lang === 'ta'
                        ? 'எ.கா. வந்தவுடன் அழைக்கவும், கேட்டில் வைக்கவும்...'
                        : 'e.g. Call on arrival, leave at gate...'
                    }
                    value={deliveryNotes}
                    onChange={e => setDeliveryNotes(e.target.value)}
                  />
                </div>
              </div>

              {/* Payment Methods matching Android paymentContainer */}
              <div className="cart-section-box">
                <h4 className="cart-section-title">
                  {lang === 'ta' ? 'கட்டண முறைகள்' : 'Payment Options'}
                </h4>
                <div className="checkout-payment-container">
                  {/* UPI / Online Option */}
                  <div
                    className={'checkout-pay-option ' + (CASHFREE_ENABLED && paymentMethod === 'cashfree' ? 'active' : '')}
                    role="button"
                    tabIndex={0}
                    aria-disabled={!CASHFREE_ENABLED}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        if (!CASHFREE_ENABLED) {
                          setPaymentMethod('cod');
                          setCashfreeUnavailableNotice(true);
                        } else {
                          setCashfreeUnavailableNotice(false);
                          setPaymentMethod('cashfree');
                        }
                      }
                    }}
                    onClick={() => {
                      if (!CASHFREE_ENABLED) {
                        setPaymentMethod('cod');
                        setCashfreeUnavailableNotice(true);
                        return;
                      }
                      setCashfreeUnavailableNotice(false);
                      setPaymentMethod('cashfree');
                    }}
                    style={
                      !CASHFREE_ENABLED
                        ? {
                            opacity: 0.62,
                            cursor: 'not-allowed',
                            backgroundColor: '#F8FAFC',
                            borderColor: '#E2E8F0',
                          }
                        : undefined
                    }
                  >
                    <div className="checkout-pay-icon-box">
                      <CreditCard size={20} color={CASHFREE_ENABLED && paymentMethod === 'cashfree' ? '#9E00B5' : '#94A3B8'} />
                    </div>
                    <div className="checkout-pay-info">
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                        <span className="checkout-pay-title" style={!CASHFREE_ENABLED ? { color: '#64748B' } : undefined}>
                          Cashfree UPI &amp; Cards (GPay / PhonePe / Paytm)
                        </span>
                        {!CASHFREE_ENABLED && (
                          <span
                            style={{
                              fontSize: '10px',
                              fontWeight: 700,
                              color: '#B45309',
                              backgroundColor: '#FEF3C7',
                              padding: '2px 7px',
                              borderRadius: '9999px',
                            }}
                          >
                            {lang === 'ta' ? 'தற்போது இல்லை' : 'UNAVAILABLE'}
                          </span>
                        )}
                      </div>
                      <span className="checkout-pay-sub">
                        {!CASHFREE_ENABLED
                          ? lang === 'ta'
                            ? 'தற்போது கிடைக்கவில்லை — டெலிவரியில் பணம் செலுத்தவும்'
                            : 'Currently unavailable — please use Cash on Delivery'
                          : 'Pay instantly via Cashfree Payments Gateway'}
                      </span>
                    </div>
                    <div className={'checkout-radio-circle ' + (CASHFREE_ENABLED && paymentMethod === 'cashfree' ? 'selected' : '')}>
                      {CASHFREE_ENABLED && paymentMethod === 'cashfree' && <div className="checkout-radio-dot" />}
                    </div>
                  </div>

                  {cashfreeUnavailableNotice && !CASHFREE_ENABLED && (
                    <div
                      role="status"
                      style={{
                        padding: '9px 12px',
                        borderRadius: '10px',
                        backgroundColor: '#FFFBEB',
                        border: '1px solid #FDE68A',
                        color: '#92400E',
                        fontSize: '12px',
                        fontWeight: 600,
                        display: 'flex',
                        alignItems: 'center',
                        gap: '7px',
                      }}
                    >
                      <AlertTriangle size={14} color="#D97706" style={{ flexShrink: 0 }} />
                      <span>
                        {lang === 'ta'
                          ? 'ஆன்லைன் கட்டணம் தற்போது கிடைக்கவில்லை. தயவுசெய்து டெலிவரியில் பணம் செலுத்தவும் (Cash on Delivery).'
                          : 'Online payment is currently unavailable. Please use Cash on Delivery.'}
                      </span>
                    </div>
                  )}

                  {/* Cash on Delivery Option */}
                  <div
                    className={'checkout-pay-option ' + (paymentMethod === 'cod' ? 'active' : '')}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setCashfreeUnavailableNotice(false);
                        setPaymentMethod('cod');
                      }
                    }}
                    onClick={() => {
                      setCashfreeUnavailableNotice(false);
                      setPaymentMethod('cod');
                    }}
                  >
                    <div className="checkout-pay-icon-box">
                      <Banknote size={20} color={paymentMethod === 'cod' ? '#9E00B5' : '#64748B'} />
                    </div>
                    <div className="checkout-pay-info">
                      <span className="checkout-pay-title">{t('cart.cod')}</span>
                      <span className="checkout-pay-sub">Pay cash or scan QR at your doorstep</span>
                    </div>
                    <div className={'checkout-radio-circle ' + (paymentMethod === 'cod' ? 'selected' : '')}>
                      {paymentMethod === 'cod' && <div className="checkout-radio-dot" />}
                    </div>
                  </div>
                </div>
              </div>

              {/* Final Bill Recap */}
              <div className="cart-section-box">
                <div className="cart-receipt-card">
                  <h4 className="cart-receipt-title">
                    {lang === 'ta' ? 'இறுதிக் கட்டண விவரம்' : 'Final Bill'}
                  </h4>

                  <div className="cart-receipt-row">
                    <span className="cart-receipt-label">Items Total ({items.length})</span>
                    <span className="cart-receipt-val">₹{subtotal.toFixed(2)}</span>
                  </div>

                  {discount > 0 && (
                    <div className="cart-receipt-row discount">
                      <span className="cart-receipt-label green">Discount Savings</span>
                      <span className="cart-receipt-val green">-₹{discount.toFixed(2)}</span>
                    </div>
                  )}

                  <div className="cart-receipt-row">
                    <span className="cart-receipt-label">
                      {!feeBreakdown.isPricingReady
                        ? 'Delivery Fee (Fetching live rate...)'
                        : isMultiStore
                        ? `Multi-Store Delivery (${storeGroups.length} stops · ~${distanceKm.toFixed(1)} km)`
                        : feeBreakdown.extraKm > 0
                        ? `Delivery Fee (₹${feeBreakdown.primaryBaseFee} for ${feeBreakdown.primaryIncludedKm} km + ${feeBreakdown.extraKm.toFixed(1)} km × ₹${feeBreakdown.perKmRate})`
                        : `Delivery Fee (~${distanceKm.toFixed(1)} km)`}
                    </span>
                    <span className="cart-receipt-val">
                      {!feeBreakdown.isPricingReady
                        ? '...'
                        : feeBreakdown.feeSubtotal === 0
                        ? 'FREE'
                        : `₹${feeBreakdown.feeSubtotal.toFixed(2)}`}
                    </span>
                  </div>

                  {feeBreakdown.customerSurgeFee > 0 && (
                    <div className="cart-receipt-row">
                      <span className="cart-receipt-label" style={{ color: '#B45309', fontWeight: 600 }}>
                        {formatSurgeLabel(feeBreakdown.surgeType)}
                      </span>
                      <span className="cart-receipt-val" style={{ color: '#B45309', fontWeight: 600 }}>
                        +₹{feeBreakdown.customerSurgeFee.toFixed(2)}
                      </span>
                    </div>
                  )}

                  {gstAmount > 0 && (
                    <div className="cart-receipt-row">
                      <span className="cart-receipt-label muted">GST ({feeBreakdown.gstPercentage}%)</span>
                      <span className="cart-receipt-val muted">₹{gstAmount.toFixed(2)}</span>
                    </div>
                  )}

                  <div className="cart-receipt-dashed-divider" />

                  <div className="cart-receipt-row total">
                    <span className="cart-receipt-total-label">Grand Total</span>
                    <span className="cart-receipt-total-val">₹{total.toFixed(2)}</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Place Order CTA matching Android placeBtn */}
            <div className="cart-footer-bar">
              {orderError && (
                <div
                  role="alert"
                  style={{
                    marginBottom: '8px',
                    padding: '8px 12px',
                    borderRadius: '10px',
                    backgroundColor: '#FEF2F2',
                    border: '1px solid #FECACA',
                    color: '#B91C1C',
                    fontSize: '12px',
                    fontWeight: 600,
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                  }}
                >
                  <AlertTriangle size={14} />
                  <span>{orderError}</span>
                </div>
              )}
              <button
                className="checkout-place-btn"
                disabled={placing || !hasValidSavedAddress}
                onClick={handlePlaceOrder}
              >
                {placing ? (
                  <span className="checkout-placing-txt">Confirming with Store...</span>
                ) : (
                  <>
                    <div className="checkout-place-left">
                      <span className="checkout-place-total">₹{total.toFixed(2)}</span>
                      <span className="checkout-place-sub">
                        {paymentMethod === 'cashfree' ? 'PAY VIA CASHFREE' : 'CASH ON DELIVERY'}
                      </span>
                    </div>
                    <div className="checkout-place-right">
                      <span className="checkout-place-btn-txt">
                        {paymentMethod === 'cashfree' ? 'Pay Now' : 'Place Order'}
                      </span>
                      <ChevronRight size={20} color="#AEF500" />
                    </div>
                  </>
                )}
              </button>
            </div>
          </>
        )}

        {/* ─── PHASE 3: ORDER CONFIRMATION matching Android order-confirmation.tsx ─── */}
        {viewPhase === 'confirmation' && placedOrder && (
          <div className="cart-confirmation-container">
            <div className="confirmation-header-section">
              <div className="confirmation-badge-circle">
                <CheckCircle2 size={54} color="#FFFFFF" />
              </div>
              <h3 className="confirmation-title">
                {lang === 'ta' ? 'ஆர்டர் உறுதி செய்யப்பட்டது!' : 'Order Confirmed!'}
              </h3>
              <p className="confirmation-desc">
                Your order #{placedOrder.id.slice(-6).toUpperCase()} is placed with{' '}
                <strong>{placedOrder.store_name || store?.name || 'the store'}</strong>. Sit tight!
              </p>

              <div className={`confirmation-payment-chip ${placedOrder.payment_status === 'paid' ? 'paid' : placedOrder.payment_method === 'cod' ? 'cod' : 'pending'}`}>
                {placedOrder.payment_status === 'paid' ? (
                  <>
                    <ShieldCheck size={15} color="#FFFFFF" />
                    <span>PAID ONLINE (UPI / CASHFREE)</span>
                  </>
                ) : placedOrder.payment_method === 'cod' ? (
                  <>
                    <Banknote size={15} color="#FFFFFF" />
                    <span>CASH ON DELIVERY</span>
                  </>
                ) : (
                  <>
                    <AlertTriangle size={15} color="#FFFFFF" />
                    <span>PAYMENT PENDING</span>
                  </>
                )}
              </div>
            </div>

            {/* Delivery Partner Mini Card */}
            <div className="confirmation-delivery-card">
              <div className="confirmation-delivery-icon">
                <ShoppingBag size={20} color="#9E00B5" aria-hidden="true" />
              </div>
              <div className="confirmation-delivery-info">
                <span className="confirmation-delivery-name">
                  {placedOrder.driver_name || 'Assigning nearby Quickora Partner'}
                </span>
                <span className="confirmation-delivery-sub">
                  Estimated Arrival: <strong>{feeBreakdown.deliveryTime}</strong>
                </span>
              </div>
            </div>

            {/* Order Items Receipt Summary */}
            <div className="confirmation-items-card">
              <h5 className="confirmation-section-title">Order Items</h5>
              <div className="confirmation-items-list">
                {placedOrder.items.map((it: any) => (
                  <div key={it.id} className="confirmation-item-row">
                    <div className="confirmation-item-name-box">
                      <span className="confirmation-qty-tag">{it.quantity}x</span>
                      <span className="confirmation-item-name">{it.name}</span>
                    </div>
                    <span className="confirmation-item-price">₹{it.price * it.quantity}</span>
                  </div>
                ))}
              </div>

              <div className="confirmation-divider" />

              <div className="confirmation-bill-row">
                <span>Subtotal</span>
                <span>₹{placedOrder.subtotal.toFixed(2)}</span>
              </div>
              {placedOrder.discount ? (
                <div className="confirmation-bill-row green">
                  <span>Discount</span>
                  <span>-₹{placedOrder.discount.toFixed(2)}</span>
                </div>
              ) : null}
              <div className="confirmation-bill-row">
                <span>Delivery Charge</span>
                <span>₹{placedOrder.delivery_fee.toFixed(2)}</span>
              </div>
              <div className="confirmation-bill-row total">
                <span>Total Paid / Payable</span>
                <span>₹{placedOrder.total.toFixed(2)}</span>
              </div>
            </div>

            {/* Actions */}
            <div className="confirmation-actions-box">
              <button
                className="confirmation-track-btn"
                onClick={() => {
                  setIsOpen(false);
                  if (onOrderPlaced) onOrderPlaced(placedOrder);
                }}
              >
                Track Live Order <ArrowRight size={16} />
              </button>
              <button
                className="confirmation-home-btn"
                onClick={() => {
                  setPlacedOrder(null);
                  setViewPhase('cart');
                  setIsOpen(false);
                }}
              >
                Back to Stores
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
