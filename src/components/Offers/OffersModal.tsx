import React, { useState, useEffect, useCallback } from 'react';
import { OfferService, OfferItem } from '../../services/offerService';
import { CatalogService } from '../../services/catalogService';
import { useLanguage } from '../../context/LanguageContext';
import { useCart } from '../../context/CartContext';
import { Store } from '../../types';
import {
  X,
  Tag,
  Copy,
  Check,
  RefreshCw,
  AlertCircle,
  ShoppingBag,
  ExternalLink,
  UtensilsCrossed,
} from 'lucide-react';

interface OffersModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialDomain?: 'food' | 'grocery' | 'all';
  onSelectStore?: (store: Store) => void;
  onNavigateDomain?: (domain: 'food' | 'grocery') => void;
}

export const OffersModal: React.FC<OffersModalProps> = ({
  isOpen,
  onClose,
  initialDomain = 'all',
  onSelectStore,
  onNavigateDomain,
}) => {
  const { lang, t } = useLanguage();
  const {
    stageCoupon,
    stagedCoupon,
    items: cartItems,
    store: cartStore,
    setIsOpen: setCartOpen,
    appliedCoupon,
  } = useCart();

  const [domainFilter, setDomainFilter] = useState<'all' | 'food' | 'grocery'>(initialDomain);
  const [offers, setOffers] = useState<OfferItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<{ text: string; type: 'success' | 'info' | 'error' } | null>(null);

  const fetchOffers = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);

    try {
      const data = await OfferService.getActiveOffers(domainFilter);
      setOffers(data);
    } catch (err: any) {
      console.warn('[OffersModal] Failed to load offers:', err);
      setError(
        lang === 'ta'
          ? 'சலுகைகளை ஏற்றுவதில் பிழை ஏற்பட்டது. மீண்டும் முயற்சிக்கவும்.'
          : 'Failed to load offers. Please try again.'
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [domainFilter, lang]);

  useEffect(() => {
    if (isOpen) {
      fetchOffers();
    }
  }, [isOpen, fetchOffers]);

  if (!isOpen) return null;

  const showToast = (text: string, type: 'success' | 'info' | 'error' = 'success') => {
    setToastMsg({ text, type });
    setTimeout(() => {
      setToastMsg(null);
    }, 2800);
  };

  const handleCopyCode = (code: string) => {
    try {
      navigator.clipboard.writeText(code);
      setCopiedCode(code);
      showToast(
        lang === 'ta'
          ? `கூப்பன் குறியீடு '${code}' நகலெடுக்கப்பட்டது!`
          : `Coupon code '${code}' copied to clipboard!`,
        'success'
      );
      setTimeout(() => setCopiedCode(null), 2500);
    } catch {
      showToast(code, 'info');
    }
  };

  const handleNavigateToOfferStore = async (item: OfferItem) => {
    await stageCoupon(item.code, item.storeId);
    if (item.storeId && onSelectStore) {
      const store = await CatalogService.fetchStoreDetails(item.storeId);
      if (store) {
        onClose();
        onSelectStore(store);
        return;
      }
    }
    onClose();
    if (onNavigateDomain) {
      onNavigateDomain(item.domain === 'grocery' ? 'grocery' : 'food');
    }
  };

  const handleApplyCoupon = async (item: OfferItem) => {
    const code = item.code;
    const isForOtherStore = Boolean(
      cartItems.length > 0 && item.storeId && cartStore?.id && cartStore.id !== item.storeId
    );
    if (cartItems.length === 0 || isForOtherStore) {
      await stageCoupon(code, item.storeId);
      handleCopyCode(code);
      showToast(
        lang === 'ta'
          ? `குறியீடு '${code}' தயாராக உள்ளது! கடைக்குச் செல்கிறது...`
          : `Coupon '${code}' activated! Opening store...`,
        'success'
      );
      setTimeout(() => {
        handleNavigateToOfferStore(item);
      }, 450);
      return;
    }

    const res = await stageCoupon(code, item.storeId);
    if (res.success && !res.staged) {
      showToast(
        lang === 'ta'
          ? `கூப்பன் '${code}' கூடையில் பயன்படுத்தப்பட்டது!`
          : `Coupon '${code}' successfully applied to your cart!`,
        'success'
      );
      setTimeout(() => {
        onClose();
        setCartOpen(true);
      }, 500);
    } else if (res.staged) {
      showToast(
        res.message
          ? `${res.message} (${code} active when eligible!)`
          : `Coupon '${code}' staged for checkout!`,
        'info'
      );
      setTimeout(() => {
        onClose();
        setCartOpen(true);
      }, 650);
    } else {
      showToast(res.message || 'Could not apply coupon.', 'error');
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="offers-modal-sheet android-faithful"
        onClick={e => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
      >
        {/* Toast Badge */}
        {toastMsg && (
          <div className={`offers-toast-badge ${toastMsg.type}`}>
            <span>{toastMsg.text}</span>
          </div>
        )}

        {/* Modal Header matching Android styles.header */}
        <div className="offers-modal-header">
          <div className="offers-header-title-box">
            <Tag size={20} className="offers-header-icon" />
            <h3 className="offers-title">
              {lang === 'ta' ? 'சலுகைகள் & கூப்பன்கள்' : 'Offers & Vouchers'}
            </h3>
          </div>

          <div className="offers-header-actions">
            <button
              className={`offers-refresh-btn ${refreshing ? 'spinning' : ''}`}
              onClick={() => fetchOffers(true)}
              title={lang === 'ta' ? 'புதுப்பி' : 'Refresh'}
              aria-label="Refresh"
            >
              <RefreshCw size={16} />
            </button>
            <button
              className="offers-close-btn"
              onClick={onClose}
              aria-label="Close"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        {/* Domain Filter Pills */}
        <div className="offers-domain-pills-bar">
          <button
            className={`offers-domain-pill ${domainFilter === 'all' ? 'active' : ''}`}
            onClick={() => setDomainFilter('all')}
          >
            {lang === 'ta' ? 'அனைத்தும்' : 'All Deals'}
          </button>
          <button
            className={`offers-domain-pill ${domainFilter === 'food' ? 'active' : ''}`}
            onClick={() => setDomainFilter('food')}
          >
            <UtensilsCrossed size={13} style={{ marginRight: 4 }} />
            {lang === 'ta' ? 'உணவு' : 'Food'}
          </button>
          <button
            className={`offers-domain-pill ${domainFilter === 'grocery' ? 'active' : ''}`}
            onClick={() => setDomainFilter('grocery')}
          >
            <ShoppingBag size={13} style={{ marginRight: 4 }} />
            {lang === 'ta' ? 'மளிகை' : 'Grocery'}
          </button>
        </div>

        {/* Content Area */}
        <div className="offers-modal-content">
          {loading ? (
            <div className="offers-center-state">
              <div className="offers-loading-spinner" />
              <p className="offers-loading-txt">
                {lang === 'ta'
                  ? 'சலுகைகள் ஏற்றப்படுகின்றன...'
                  : 'Loading active offers & vouchers...'}
              </p>
            </div>
          ) : error ? (
            <div className="offers-center-state">
              <AlertCircle size={44} color="#EF4444" style={{ marginBottom: 12 }} />
              <p className="offers-error-txt">{error}</p>
              <button className="offers-retry-btn" onClick={() => fetchOffers(true)}>
                {t('common.retry') || 'Try Again'}
              </button>
            </div>
          ) : offers.length === 0 ? (
            <div className="offers-empty-state">
              <div className="offers-empty-icon-wrap">
                <Tag size={44} color="#94A3B8" />
              </div>
              <h4 className="offers-empty-title">
                {lang === 'ta' ? 'தற்போது சலுகைகள் எதுவும் இல்லை' : 'No Active Offers Right Now'}
              </h4>
              <p className="offers-empty-desc">
                {lang === 'ta'
                  ? 'புதிய பிரத்யேக சலுகைகள் மற்றும் தள்ளுபடி கூப்பன்களுக்கு விரைவில் மீண்டும் பார்க்கவும்.'
                  : 'Check back soon for new promotions, seasonal discounts, and restaurant vouchers.'}
              </p>
            </div>
          ) : (
            <div className="offers-cards-stack">
              {offers.map(item => {
                const isFood = item.domain !== 'grocery';
                const isAlreadyApplied = appliedCoupon?.code === item.code;
                const isStaged = !isAlreadyApplied && stagedCoupon === item.code;
                const isCopied = copiedCode === item.code;

                return (
                  <div
                    key={item.id}
                    className={`offer-voucher-card ${isFood ? 'food-theme' : 'grocery-theme'} ${
                      item.imageUrl ? 'has-bg-image' : ''
                    }`}
                  >
                    {item.imageUrl && (
                      <>
                        <img
                          src={item.imageUrl}
                          alt={item.title}
                          className="offer-card-bg-img"
                          loading="lazy"
                        />
                        <div className="offer-card-bg-scrim" aria-hidden="true" />
                      </>
                    )}
                    <div className="offer-card-main">
                      <div className="offer-text-col">
                        <div className="offer-top-badge-row">
                          <span className="offer-discount-badge">{item.discountTxt}</span>
                          {item.storeName && (
                            <span className="offer-store-pill">{item.storeName}</span>
                          )}
                          {item.minOrderAmount > 0 && (
                            <span className="offer-min-order-badge">
                              {lang === 'ta'
                                ? `குறைந்தபட்ச ஆர்டர் ₹${item.minOrderAmount}`
                                : `Min ₹${item.minOrderAmount}`}
                            </span>
                          )}
                        </div>

                        <h4 className="offer-title">{item.title}</h4>
                        <p className="offer-subtitle">{item.subtitle}</p>
                        {item.description && (
                          <p className="offer-desc">{item.description}</p>
                        )}

                        {/* Code box & action row */}
                        <div className="offer-actions-row">
                          {item.code ? (
                            <div
                              className="offer-code-pill"
                              onClick={() => handleCopyCode(item.code)}
                              title={lang === 'ta' ? 'நகலெடுக்க தட்டவும்' : 'Tap to copy'}
                            >
                              <span className="offer-code-text">{item.code}</span>
                              <button
                                className="offer-copy-btn"
                                aria-label="Copy code"
                                onClick={e => {
                                  e.stopPropagation();
                                  handleCopyCode(item.code);
                                }}
                              >
                                {isCopied ? (
                                  <Check size={14} color="#16A34A" />
                                ) : (
                                  <Copy size={14} color="#9E00B5" />
                                )}
                              </button>
                            </div>
                          ) : null}

                          {item.code ? (
                            <button
                              className={`offer-apply-btn ${isAlreadyApplied || isStaged ? 'applied' : ''}`}
                              onClick={() => handleApplyCoupon(item)}
                            >
                              {isAlreadyApplied
                                ? lang === 'ta'
                                  ? 'பயன்படுத்தப்பட்டது ✓'
                                  : 'Applied ✓'
                                : isStaged
                                ? lang === 'ta'
                                  ? 'செயலில் ✓'
                                  : 'Activated ✓'
                                : lang === 'ta'
                                ? 'பயன்படுத்து'
                                : 'Apply'}
                            </button>
                          ) : null}

                          {item.storeId && onSelectStore && (
                            <button
                              className="offer-shop-btn"
                              onClick={() => handleNavigateToOfferStore(item)}
                            >
                              <span>{lang === 'ta' ? 'கடைக்குச் செல்' : 'View Store'}</span>
                              <ExternalLink size={12} style={{ marginLeft: 4 }} />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
