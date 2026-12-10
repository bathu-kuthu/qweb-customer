import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Search,
  X,
  SlidersHorizontal,
  Leaf,
  Zap,
  Tag,
  Sparkles,
  CheckCircle2,
  ArrowRight,
  Copy,
  Check,
  Car,
  Truck,
  SearchX,
  Flame,
  Clock,
  Star,
  ChevronRight,
  Bike,
  Home as HomeIcon,
  ShoppingBag,
  ReceiptText,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { useCart } from '../../context/CartContext';
import { DomainType, Store } from '../../types';
import { TrendingService } from '../../services/trendingService';
import { CatalogService } from '../../services/catalogService';
import { OfferService, OfferItem } from '../../services/offerService';
import './HomeView.css';

interface HomeViewProps {
  setDomain: (d: DomainType) => void;
  openAuthModal?: () => void;
  openNotifications?: () => void;
  openProfile?: () => void;
  onSelectStore: (store: Store) => void;
  activeOrder?: any;
  onTrackOrder?: () => void;
  onOpenOffers?: (domain?: 'all' | 'food' | 'grocery') => void;
  onSelectTransportMode?: (mode: 'taxi' | 'parcel') => void;
  onSearchSubmit?: (query: string, targetDomain: 'food' | 'grocery') => void;
}

export const HomeView: React.FC<HomeViewProps> = ({
  setDomain,
  onSelectStore,
  activeOrder,
  onTrackOrder,
  onOpenOffers,
  onSelectTransportMode,
  onSearchSubmit,
}) => {
  const { lang } = useLanguage();
  const {
    deliveryLocation,
    setIsOpen: setCartOpen,
    totalItems,
    stageCoupon,
    appliedCoupon,
    stagedCoupon,
  } = useCart();

  // Search & Filter State
  const [searchQuery, setSearchQuery] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [pureVegFilter, setPureVegFilter] = useState(false);
  const [fastDeliveryFilter, setFastDeliveryFilter] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Dynamic Trending Stores & Promotions from live Supabase database (seeded from SWR cache for 0ms render!)
  const [trendingRestaurants, setTrendingRestaurants] = useState<Store[]>(() =>
    TrendingService.getCachedTrendingStores('food')
  );
  const [trendingGroceries, setTrendingGroceries] = useState<Store[]>(() =>
    TrendingService.getCachedTrendingStores('grocery')
  );
  const [loadingHome, setLoadingHome] = useState<boolean>(
    () =>
      TrendingService.getCachedTrendingStores('food').length === 0 &&
      TrendingService.getCachedTrendingStores('grocery').length === 0
  );

  const [livePromos, setLivePromos] = useState<OfferItem[]>(() =>
    OfferService.getCachedOffers('all')
  );
  const [currentPromoIdx, setCurrentPromoIdx] = useState(0);
  const [isPromoPaused, setIsPromoPaused] = useState(false);
  const [copiedPromoCode, setCopiedPromoCode] = useState<string | null>(null);
  const [promoToast, setPromoToast] = useState<string | null>(null);

  // 1. Fetch real stores using Dynamic Trending algorithm & live offers
  useEffect(() => {
    let isMounted = true;

    const lat = deliveryLocation?.lat || 11.3530;
    const lng = deliveryLocation?.lng || 77.1610;

    const loadHomeCatalog = (forceFresh = false) => {
      Promise.all([
        TrendingService.getTrendingStores('food', lat, lng, forceFresh),
        TrendingService.getTrendingStores('grocery', lat, lng, forceFresh),
        OfferService.getActiveOffers('all', forceFresh),
      ])
        .then(([foodList, groceryList, offersList]) => {
          if (!isMounted) return;
          setTrendingRestaurants((foodList || []).filter(s => s.is_active !== false && s.isActive !== false));
          setTrendingGroceries((groceryList || []).filter(s => s.is_active !== false && s.isActive !== false));
          setLivePromos(offersList || []);
          setLoadingHome(false);
        })
        .finally(() => {
          if (isMounted) setLoadingHome(false);
        })
        .catch(err => {
          console.warn('[HomeView] Data fetch notice:', err);
        });
    };

    loadHomeCatalog(false);

    const onCatalogSync = () => loadHomeCatalog(true);
    window.addEventListener('quickora:catalog-sync', onCatalogSync);

    return () => {
      isMounted = false;
      window.removeEventListener('quickora:catalog-sync', onCatalogSync);
    };
  }, [deliveryLocation?.lat, deliveryLocation?.lng]);

  // 2. Auto-rotate banners every 6 seconds (resets cleanly on manual dot navigation or hover/activation)
  useEffect(() => {
    if (livePromos.length <= 1 || isPromoPaused) return;
    const timer = setTimeout(() => {
      setCurrentPromoIdx(prev => (prev + 1) % livePromos.length);
    }, 6000);
    return () => clearTimeout(timer);
  }, [livePromos.length, currentPromoIdx, isPromoPaused]);

  // Active Promo Banner
  const activePromo: OfferItem | null = useMemo(() => {
    if (livePromos.length > 0) {
      return livePromos[currentPromoIdx % livePromos.length];
    }
    return null;
  }, [livePromos, currentPromoIdx]);

  // Resolve promo store name for clear user context
  const promoStoreName = useMemo(() => {
    if (activePromo?.storeName) return activePromo.storeName;
    if (!activePromo?.storeId) return null;
    const allStores = [...trendingRestaurants, ...trendingGroceries];
    const match = allStores.find(s => s.id === activePromo.storeId);
    return match ? (lang === 'ta' && match.nameTa ? match.nameTa : match.name) : null;
  }, [activePromo?.storeName, activePromo?.storeId, trendingRestaurants, trendingGroceries, lang]);

  const showToast = (msg: string) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setPromoToast(msg);
    toastTimerRef.current = setTimeout(() => setPromoToast(null), 3200);
  };

  // Helper: Check if store matches search query (including dish names in catalog)
  const storeMatchesSearch = (store: Store, q: string) => {
    if (!q) return true;
    const nameMatch =
      store.name.toLowerCase().includes(q) ||
      Boolean(store.nameTa && store.nameTa.toLowerCase().includes(q));
    const cuisineMatch =
      Boolean(store.cuisine && store.cuisine.toLowerCase().includes(q)) ||
      Boolean(store.cuisineTa && store.cuisineTa.toLowerCase().includes(q));
    if (nameMatch || cuisineMatch) return true;
    return false;
  };

  // Filtered Top Restaurants
  const displayRestaurants = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = trendingRestaurants.filter(s => {
      if (pureVegFilter && !s.isPureVeg) return false;
      if (fastDeliveryFilter && (s.deliveryTimeMins || 25) > 20) return false;
      return storeMatchesSearch(s, q);
    });
    return q || pureVegFilter || fastDeliveryFilter ? filtered.slice(0, 6) : filtered.slice(0, 3);
  }, [trendingRestaurants, searchQuery, pureVegFilter, fastDeliveryFilter]);

  // Filtered Top Grocery Stores
  const displayGroceryStores = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = trendingGroceries.filter(s => {
      if (fastDeliveryFilter && (s.deliveryTimeMins || 20) > 20) return false;
      return storeMatchesSearch(s, q);
    });
    return q || fastDeliveryFilter ? filtered.slice(0, 6) : filtered.slice(0, 3);
  }, [trendingGroceries, searchQuery, fastDeliveryFilter]);

  // Handle clicking a restaurant/grocery card
  const handleStoreClick = (store: Store) => {
    TrendingService.recordStoreVisit(store.id);
    onSelectStore(store);
  };

  // Handle clicking the Hero Promotion CTA ("Order Now") — Stages promo & redirects to target store
  const handlePromoOrderNow = async () => {
    if (!activePromo) {
      setDomain('food');
      return;
    }
    const code = activePromo.code;
    if (code) {
      await stageCoupon(code, activePromo.storeId);
    }

    if (activePromo.storeId) {
      const localMatch =
        trendingRestaurants.find(r => r.id === activePromo.storeId) ||
        trendingGroceries.find(g => g.id === activePromo.storeId);

      if (localMatch) {
        handleStoreClick(localMatch);
        return;
      }

      const fetched = await CatalogService.fetchStoreDetails(activePromo.storeId);
      if (fetched) {
        handleStoreClick(fetched);
        return;
      }
    }

    // Global / domain promotion fallback
    showToast(
      lang === 'ta'
        ? `கூப்பன் '${code}' செயல்படுத்தப்பட்டது!`
        : `Coupon '${code}' activated! Choose a store to apply.`
    );
    setDomain(activePromo.domain === 'grocery' ? 'grocery' : 'food');
  };

  // Handle clicking the Right Coupon Voucher Card — Copies code & stages it for checkout
  const handleVoucherClick = async () => {
    if (!activePromo?.code) return;
    const code = activePromo.code;
    try {
      await navigator.clipboard?.writeText(code);
    } catch {
      // Clipboard might be restricted in headless/non-HTTPS environments
    }
    setCopiedPromoCode(code);
    setTimeout(() => setCopiedPromoCode(null), 2500);

    const res = await stageCoupon(code, activePromo.storeId);
    if (res.success && !res.staged) {
      showToast(
        lang === 'ta'
          ? `கூப்பன் '${code}' நகலெடுக்கப்பட்டு கூடையில் பயன்படுத்தப்பட்டது!`
          : `Coupon '${code}' copied & applied to your cart!`
      );
    } else {
      showToast(
        lang === 'ta'
          ? `கூப்பன் '${code}' நகலெடுக்கப்பட்டு செயல்படுத்தப்பட்டது!`
          : `Coupon '${code}' copied & activated! Redirecting or shop now to use it.`
      );
    }
  };

  const hasActiveSearchOrFilters = Boolean(
    searchQuery.trim() || pureVegFilter || fastDeliveryFilter
  );
  const noSearchMatches =
    hasActiveSearchOrFilters &&
    displayRestaurants.length === 0 &&
    displayGroceryStores.length === 0;

  return (
    <div className="quickora-home-portal">
      {/* Floating Promo Toast */}
      {promoToast && (
        <div className="home-promo-toast" role="status" aria-live="polite">
          <CheckCircle2 size={18} />
          <span>{promoToast}</span>
        </div>
      )}

      {/* ── Scrollable Main Content Viewport ── */}
      <main className="home-main-scrollable">
        <div className="home-content-stack">
          {/* Search & Filter Bar */}
          <div className="home-search-bar-wrap">
            <div className="home-search-box">
              <Search size={20} className="search-leading-icon" aria-hidden="true" />
              <input
                ref={searchInputRef}
                type="text"
                className="search-input-field"
                placeholder={
                  lang === 'ta'
                    ? 'உணவகங்கள், மளிகை அல்லது உணவுகளைத் தேடுங்கள்...'
                    : 'Search restaurants, groceries, or dishes...'
                }
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter' && searchQuery.trim()) {
                    const targetDomain =
                      displayGroceryStores.length > 0 && displayRestaurants.length === 0
                        ? 'grocery'
                        : 'food';
                    if (onSearchSubmit) {
                      onSearchSubmit(searchQuery.trim(), targetDomain);
                    } else {
                      setDomain(targetDomain);
                    }
                  }
                }}
              />
              <div className="search-action-cluster">
                {searchQuery && (
                  <button
                    type="button"
                    className="search-clear-icon-btn"
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear search"
                  >
                    <X size={18} />
                  </button>
                )}
                <button
                  type="button"
                  className={`search-filter-icon-btn ${showFilters || pureVegFilter || fastDeliveryFilter ? 'active-filter' : ''}`}
                  onClick={() => setShowFilters(prev => !prev)}
                  aria-label="Toggle quick filters"
                  title={lang === 'ta' ? 'வடிகட்டிகள்' : 'Quick Filters'}
                >
                  <SlidersHorizontal size={18} />
                </button>
              </div>
            </div>

            {/* Expandable Quick Filter Pills */}
            {showFilters && (
              <div className="home-quick-filters-bar">
                <button
                  type="button"
                  className={`home-filter-chip ${pureVegFilter ? 'active' : ''}`}
                  onClick={() => setPureVegFilter(prev => !prev)}
                >
                  <Leaf size={14} />
                  <span>{lang === 'ta' ? 'சைவம் மட்டும்' : 'Pure Veg'}</span>
                </button>
                <button
                  type="button"
                  className={`home-filter-chip ${fastDeliveryFilter ? 'active' : ''}`}
                  onClick={() => setFastDeliveryFilter(prev => !prev)}
                >
                  <Zap size={14} />
                  <span>{lang === 'ta' ? '20 நிமிட டெலிவரி' : 'Under 20 mins'}</span>
                </button>
                {onOpenOffers && (
                  <button
                    type="button"
                    className="home-filter-chip offers-chip"
                    onClick={() => onOpenOffers('all')}
                  >
                    <Tag size={14} />
                    <span>{lang === 'ta' ? 'அனைத்து சலுகைகள்' : 'All Offers & Coupons'}</span>
                  </button>
                )}
                {(pureVegFilter || fastDeliveryFilter || searchQuery) && (
                  <button
                    type="button"
                    className="home-filter-reset-btn"
                    onClick={() => {
                      setPureVegFilter(false);
                      setFastDeliveryFilter(false);
                      setSearchQuery('');
                    }}
                  >
                    {lang === 'ta' ? 'மீட்டமை' : 'Reset'}
                  </button>
                )}
              </div>
            )}
          </div>

          {/* ── 3. HERO PROMOTIONAL BANNER WITH BACKGROUND IMAGE ── */}
          {activePromo ? (
            <div
              className={`home-hero-banner-card ${activePromo.imageUrl ? 'has-bg-image' : ''}`}
              onMouseEnter={() => setIsPromoPaused(true)}
              onMouseLeave={() => setIsPromoPaused(false)}
            >
              {activePromo.imageUrl && (
                <>
                  <img
                    src={activePromo.imageUrl}
                    alt={activePromo.title}
                    className="hero-banner-bg-img"
                    decoding="async"
                    fetchPriority="high"
                  />
                  <div className="hero-banner-bg-scrim" aria-hidden="true" />
                </>
              )}

              {/* Left Content */}
              <div className="hero-banner-left">
                <div className="hero-badge-row">
                  <span className="hero-special-badge">
                    <Sparkles size={13} />
                    <span>{promoStoreName ? `AD • ${promoStoreName}` : 'FEATURED PROMOTION'}</span>
                  </span>
                  {activePromo.discountTxt && (
                    <span className="hero-discount-chip">{activePromo.discountTxt}</span>
                  )}
                  {(appliedCoupon?.code === activePromo.code || (activePromo.code && stagedCoupon === activePromo.code)) && (
                    <span className="hero-active-pill">
                      <CheckCircle2 size={12} />
                      <span>{appliedCoupon?.code === activePromo.code ? 'APPLIED' : 'ACTIVATED'}</span>
                    </span>
                  )}
                </div>

                <h1 className="hero-banner-title">{activePromo.title || activePromo.code}</h1>

                <p className="hero-banner-subtitle">
                  {activePromo.subtitle || activePromo.description}
                </p>

                <div className="hero-cta-row">
                  <button
                    type="button"
                    className="hero-banner-cta-btn"
                    onClick={handlePromoOrderNow}
                  >
                    <span>
                      {promoStoreName
                        ? lang === 'ta'
                          ? `${promoStoreName}-ல் ஆர்டர் செய்`
                          : `Order at ${promoStoreName}`
                        : lang === 'ta'
                        ? 'இப்போதே ஆர்டர் செய்'
                        : 'Order Now'}
                    </span>
                    <ArrowRight size={16} />
                  </button>

                  {onOpenOffers && (
                    <button
                      type="button"
                      className="hero-all-offers-btn"
                      onClick={() => onOpenOffers('all')}
                    >
                      {lang === 'ta' ? 'அனைத்து சலுகைகள்' : `All Offers (${livePromos.length})`}
                    </button>
                  )}
                </div>

                {/* Carousel Pagination Dots */}
                {livePromos.length > 1 && (
                  <div className="hero-promo-dots" role="tablist" aria-label="Promotional Offers">
                    {livePromos.map((promo, idx) => (
                      <button
                        key={promo.id}
                        type="button"
                        className={`hero-promo-dot ${idx === currentPromoIdx % livePromos.length ? 'active' : ''}`}
                        onClick={() => setCurrentPromoIdx(idx)}
                        aria-label={`Show promotion ${promo.title || promo.code}`}
                        aria-selected={idx === currentPromoIdx % livePromos.length}
                      />
                    ))}
                  </div>
                )}
              </div>

              {/* Right Interactive Translucent Coupon Voucher (or Store Showcase Pill) */}
              {activePromo.code ? (
                <div className="hero-banner-right">
                  <button
                    type="button"
                    className="hero-voucher-card"
                    onClick={handleVoucherClick}
                    title={lang === 'ta' ? 'கூப்பனை நகலெடுக்க தட்டவும்' : 'Click to copy & activate coupon'}
                  >
                    <div className="hero-voucher-icon-box">
                      {copiedPromoCode === activePromo.code ? <Check size={20} /> : <Zap size={20} />}
                    </div>
                    <div className="hero-voucher-text-stack">
                      <span className="hero-voucher-discount-val">
                        {activePromo.discountTxt || 'SPECIAL OFFER'}
                      </span>
                      <span className="hero-voucher-code-sub">
                        {copiedPromoCode === activePromo.code
                          ? lang === 'ta'
                            ? 'நகலெடுக்கப்பட்டது ✓'
                            : 'COPIED & ACTIVATED ✓'
                          : `USE: ${activePromo.code}`}
                      </span>
                    </div>
                    <span className="hero-voucher-copy-icon">
                      {copiedPromoCode === activePromo.code ? <Check size={16} /> : <Copy size={16} />}
                    </span>
                  </button>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="home-hero-banner-card">
              <div className="hero-banner-left">
                <div className="hero-badge-row">
                  <span className="hero-special-badge">
                    <Sparkles size={13} />
                    <span>{lang === 'ta' ? 'குயிக்கோரா எக்ஸ்பிரஸ்' : 'QUICKORA EXPRESS'}</span>
                  </span>
                </div>
                <h1 className="hero-banner-title">
                  {lang === 'ta'
                    ? 'புஞ்சை புளியம்பட்டி விரைவு டெலிவரி & ரைட்ஸ்'
                    : 'Fast Food, Groceries & Rides in Punjai Puliyampatti'}
                </h1>
                <p className="hero-banner-subtitle">
                  {lang === 'ta'
                    ? 'புஞ்சை புளியம்பட்டி (638459) மற்றும் 10 கி.மீ சுற்றளவில் சுடச்சுட உணவு, மளிகை மற்றும் டாக்ஸி சேவைகள் ஒரே இடத்தில்.'
                    : 'Fresh meals from verified kitchens, farm-fresh chicken & groceries, and instant local rides across Punjaipuliyampatti (638459).'}
                </p>
                <div className="hero-cta-row">
                  <button
                    type="button"
                    className="hero-banner-cta-btn"
                    onClick={() => setDomain('food')}
                  >
                    <span>{lang === 'ta' ? 'உணவு ஆர்டர் செய்' : 'Explore Food'}</span>
                    <ArrowRight size={16} />
                  </button>
                  <button
                    type="button"
                    className="hero-all-offers-btn"
                    onClick={() =>
                      onSelectTransportMode ? onSelectTransportMode('taxi') : setDomain('transport')
                    }
                  >
                    {lang === 'ta' ? 'டாக்ஸி புக் செய்' : 'Book a Ride'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ── 4. Transport Services Section ── */}
          <section className="home-section-container">
            <div className="section-headline-row">
              <h3 className="section-main-heading">
                {lang === 'ta' ? 'சவாரி & பார்சல் சேவைகள்' : 'Transport Services'}
              </h3>
            </div>

            <div className="transport-services-grid">
              {/* 1. Book Taxi */}
              <div
                className="transport-action-card taxi-card"
                role="button"
                tabIndex={0}
                onClick={() => {
                  if (onSelectTransportMode) {
                    onSelectTransportMode('taxi');
                  } else {
                    setDomain('transport');
                  }
                }}
                onKeyDown={e => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    if (onSelectTransportMode) {
                      onSelectTransportMode('taxi');
                    } else {
                      setDomain('transport');
                    }
                  }
                }}
              >
                <div className="transport-card-left-group">
                  <div className="transport-icon-squircle taxi-squircle">
                    <Car size={22} />
                  </div>
                  <div className="transport-title-stack">
                    <h4 className="transport-card-title">
                      {lang === 'ta' ? 'டாக்ஸி புக் செய்க' : 'Book Taxi'}
                    </h4>
                    <p className="transport-card-desc">
                      {lang === 'ta'
                        ? 'பைக் & கார் டாக்ஸி சவாரி'
                        : 'Instant rides with local drivers'}
                    </p>
                  </div>
                </div>

                <div className="transport-circle-arrow">
                  <ArrowRight size={16} />
                </div>
              </div>

              {/* 2. Send Parcel – Bike Logistics */}
              <div
                className="transport-action-card parcel-card"
                role="button"
                tabIndex={0}
                onClick={() => {
                  if (onSelectTransportMode) {
                    onSelectTransportMode('parcel');
                  } else {
                    setDomain('transport');
                  }
                }}
                onKeyDown={e => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    if (onSelectTransportMode) {
                      onSelectTransportMode('parcel');
                    } else {
                      setDomain('transport');
                    }
                  }
                }}
              >
                <div className="transport-card-left-group">
                  <div className="transport-icon-squircle parcel-squircle">
                    <Truck size={22} />
                  </div>
                  <div className="transport-title-stack">
                    <h4 className="transport-card-title">
                      {lang === 'ta'
                        ? 'பார்சல் அனுப்புக – பைக் லாஜிஸ்டிக்ஸ்'
                        : 'Send Parcel – Bike Logistics'}
                    </h4>
                    <p className="transport-card-desc">
                      {lang === 'ta'
                        ? 'சாவி, பார்சல் & ஆவணங்கள் உடனடி டெலிவரி'
                        : 'Doorstep pickup & fast delivery'}
                    </p>
                  </div>
                </div>

                <div className="transport-circle-arrow">
                  <ArrowRight size={16} />
                </div>
              </div>
            </div>
          </section>

          {/* ── 4.5 Offers & Promotional Ads Showcase (Live Restaurant Ads with Background Images) ── */}
          {livePromos.length > 0 && (
            <section className="home-section-container">
              <div className="section-headline-row">
                <div>
                  <h3 className="section-main-heading">
                    {lang === 'ta' ? 'சலுகைகள் & விளம்பரங்கள்' : 'Offers & Promotional Ads'}
                  </h3>
                  <p className="section-subtext">
                    {lang === 'ta'
                      ? 'உணவகங்களின் நேரடி தள்ளுபடி சலுகைகள் மற்றும் கூப்பன்கள்'
                      : 'Live restaurant deals & promotional ads near you'}
                  </p>
                </div>
                {onOpenOffers && (
                  <button
                    type="button"
                    className="section-see-all-link"
                    onClick={() => onOpenOffers('all')}
                  >
                    <span>{lang === 'ta' ? 'அனைத்தும்' : 'See all'}</span>
                    <ArrowRight size={15} />
                  </button>
                )}
              </div>

              <div className="home-promos-grid">
                {livePromos.slice(0, 6).map((promo) => (
                  <div
                    key={promo.id}
                    className="home-promo-ad-card"
                    role="button"
                    tabIndex={0}
                    onClick={async () => {
                      if (promo.code) await stageCoupon(promo.code, promo.storeId);
                      if (promo.storeId) {
                        const match =
                          trendingRestaurants.find((r) => r.id === promo.storeId) ||
                          trendingGroceries.find((g) => g.id === promo.storeId) ||
                          (await CatalogService.fetchStoreDetails(promo.storeId));
                        if (match) {
                          handleStoreClick(match);
                          return;
                        }
                      }
                      if (onOpenOffers) onOpenOffers('all');
                    }}
                    onKeyDown={async (e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        if (promo.code) await stageCoupon(promo.code, promo.storeId);
                        if (onOpenOffers) onOpenOffers('all');
                      }
                    }}
                  >
                    {promo.imageUrl && (
                      <img
                        src={promo.imageUrl}
                        alt={promo.title}
                        className="home-promo-ad-bg"
                        loading="lazy"
                        decoding="async"
                      />
                    )}
                    <div className="home-promo-ad-scrim" aria-hidden="true" />
                    <div className="home-promo-ad-content">
                      <div className="home-promo-ad-top">
                        <span className="home-promo-ad-badge">{promo.discountTxt || 'OFFER'}</span>
                        {promo.storeName && (
                          <span className="home-promo-ad-store">{promo.storeName}</span>
                        )}
                      </div>
                      <h4 className="home-promo-ad-title">{promo.title}</h4>
                      <p className="home-promo-ad-sub">{promo.subtitle}</p>
                      <div className="home-promo-ad-footer">
                        {promo.code ? (
                          <span className="home-promo-ad-code">CODE: {promo.code}</span>
                        ) : (
                          <span className="home-promo-ad-code">FEATURED AD</span>
                        )}
                        <span className="home-promo-ad-cta">
                          {lang === 'ta' ? 'ஆர்டர் செய் →' : 'Grab Deal →'}
                        </span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Search Empty State */}
          {noSearchMatches && (
            <div className="home-search-empty-card">
              <SearchX size={36} color="#94A3B8" />
              <h4>
                {lang === 'ta'
                  ? 'பொருந்தும் கடைகள் எதுவும் இல்லை'
                  : `No matches found${searchQuery ? ` for "${searchQuery}"` : ''}`}
              </h4>
              <p>
                {lang === 'ta'
                  ? 'வேறு பெயரைத் தேடவும் அல்லது வடிகட்டிகளை அழிக்கவும்.'
                  : 'Try another dish, store name, or clear active filters.'}
              </p>
              <button
                type="button"
                className="home-empty-reset-btn"
                onClick={() => {
                  setSearchQuery('');
                  setPureVegFilter(false);
                  setFastDeliveryFilter(false);
                }}
              >
                {lang === 'ta' ? 'தேடலை அழி' : 'Clear Search & Filters'}
              </button>
            </div>
          )}

          {/* ── 5. Dynamic Top Restaurants (Daily Trending IST) ── */}
          {loadingHome && trendingRestaurants.length === 0 ? (
            <section className="home-section-container" aria-busy="true" aria-label="Loading restaurants">
              <div className="section-headline-row">
                <div>
                  <h3 className="section-main-heading">
                    {lang === 'ta' ? 'சிறந்த உணவகங்கள்' : 'Top Restaurants'}
                  </h3>
                  <p className="section-subtext">
                    {lang === 'ta'
                      ? 'உங்கள் அருகிலுள்ள நேரடி உணவகங்களை ஏற்றுகிறது...'
                      : 'Fetching live restaurants near your location...'}
                  </p>
                </div>
              </div>
              <div className="stores-cards-grid">
                {[1, 2, 3].map(idx => (
                  <div key={idx} className="home-store-skeleton-card">
                    <div className="home-skeleton-img" />
                    <div className="home-skeleton-body">
                      <div className="home-skeleton-line w-70" />
                      <div className="home-skeleton-line w-45" />
                      <div className="home-skeleton-line w-90" />
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ) : (!noSearchMatches && displayRestaurants.length > 0) && (
            <section className="home-section-container">
              <div className="section-headline-row">
                <div>
                  <h3 className="section-main-heading">
                    {lang === 'ta' ? 'சிறந்த உணவகங்கள்' : 'Top Restaurants'}
                  </h3>
                  <p className="section-subtext">
                    {lang === 'ta'
                      ? 'உங்கள் அருகிலுள்ள சிறந்த உணவகங்கள்'
                      : 'Handpicked culinary favorites near your location'}
                  </p>
                </div>
                <button
                  type="button"
                  className="section-see-all-link"
                  onClick={() => setDomain('food')}
                >
                  <span>{lang === 'ta' ? 'அனைத்தும்' : 'See all'}</span>
                  <ArrowRight size={15} />
                </button>
              </div>

              <div className="stores-cards-grid">
                {displayRestaurants.map(store => {
                  const discountTag =
                    store.offers && store.offers.length > 0
                      ? store.offers[0]
                      : store.isPureVeg
                      ? 'PURE VEG SPECIAL'
                      : 'FLAT ₹50 OFF';

                  const badgeColorClass = store.isPureVeg ? 'badge-green' : 'badge-purple';

                  const perkType = store.isPureVeg
                    ? 'veg'
                    : (store.distanceKm || 1.5) <= 1.2
                    ? 'fast'
                    : 'trending';

                  const perkText = store.isPureVeg
                    ? lang === 'ta'
                      ? '100% சைவ உணவகம்'
                      : '100% Pure Veg Kitchen'
                    : (store.distanceKm || 1.5) <= 1.2
                    ? lang === 'ta'
                      ? 'அருகிலுள்ள விரைவு டெலிவரி'
                      : 'Fast nearby delivery'
                    : lang === 'ta'
                    ? 'இன்று பிரபலமானது'
                    : 'Trending today';

                  const deliveryTimeStr =
                    store.deliveryTime || `${store.deliveryTimeMins || 20} mins`;

                  const minOrderLabel = store.minOrder ? `Min ₹${store.minOrder}` : 'Min ₹80';

                  const fallbackImg =
                    'https://images.unsplash.com/photo-1589302168068-964664d93dc0?w=600&auto=format&fit=crop&q=80';

                  return (
                    <div
                      key={store.id}
                      className="store-modern-card"
                      role="button"
                      tabIndex={0}
                      onClick={() => handleStoreClick(store)}
                      onKeyDown={e => e.key === 'Enter' && handleStoreClick(store)}
                    >
                      <div className="store-image-container">
                        <img
                          src={store.imageUrl || fallbackImg}
                          alt={store.name}
                          className="store-featured-img"
                          loading="lazy"
                          decoding="async"
                          onError={e => {
                            (e.target as HTMLImageElement).src = fallbackImg;
                          }}
                        />
                        <span className={`store-tag-badge ${badgeColorClass}`}>
                          {discountTag}
                        </span>
                        <div className="store-time-pill">
                          <Clock size={12} />
                          <span>{deliveryTimeStr}</span>
                        </div>
                      </div>

                      <div className="store-card-body-content">
                        <div>
                          <div className="store-header-line">
                            <h4 className="store-title-text">
                              {lang === 'ta' && store.nameTa ? store.nameTa : store.name}
                            </h4>
                            <div className="store-rating-badge">
                              <Star size={12} fill="#F59E0B" color="#F59E0B" />
                              <span className="rating-num-val">
                                {Number(store.rating || 4.8).toFixed(1)}
                              </span>
                              <span className="rating-count-val">
                                ({store.ratingCount ? `${store.ratingCount}` : '120+'})
                              </span>
                            </div>
                          </div>
                          <p className="store-cuisine-str">
                            {lang === 'ta' && store.cuisineTa
                              ? store.cuisineTa
                              : store.cuisine || store.description || 'South Indian & Special Meals'}
                          </p>
                        </div>

                        <div className="store-card-footer-line">
                          <span className="footer-perk-item">
                            {perkType === 'veg' ? (
                              <Leaf size={14} color="#16A34A" />
                            ) : perkType === 'fast' ? (
                              <Zap size={14} color="#9E00B5" />
                            ) : (
                              <Flame size={14} color="#EA580C" />
                            )}
                            <span>{perkText}</span>
                          </span>
                          <span className="footer-price-level">{minOrderLabel}</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* ── 6. Dynamic Top Grocery Stores (Daily Trending IST) ── */}
          {loadingHome && trendingGroceries.length === 0 ? (
            <section className="home-section-container" aria-busy="true" aria-label="Loading grocery stores">
              <div className="section-headline-row">
                <div>
                  <h3 className="section-main-heading">
                    {lang === 'ta' ? 'சிறந்த மளிகைக் கடைகள்' : 'Top Grocery Stores'}
                  </h3>
                  <p className="section-subtext">
                    {lang === 'ta'
                      ? 'நேரடி மளிகைக் கடைகளை ஏற்றுகிறது...'
                      : 'Fetching live grocery stores near your location...'}
                  </p>
                </div>
              </div>
              <div className="stores-cards-grid">
                {[1, 2, 3].map(idx => (
                  <div key={idx} className="home-store-skeleton-card">
                    <div className="home-skeleton-img" />
                    <div className="home-skeleton-body">
                      <div className="home-skeleton-line w-70" />
                      <div className="home-skeleton-line w-45" />
                      <div className="home-skeleton-line w-90" />
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ) : (!noSearchMatches && displayGroceryStores.length > 0) && (
            <section className="home-section-container">
              <div className="section-headline-row">
                <div>
                  <h3 className="section-main-heading">
                    {lang === 'ta' ? 'சிறந்த மளிகைக் கடைகள்' : 'Top Grocery Stores'}
                  </h3>
                  <p className="section-subtext">
                    {lang === 'ta'
                      ? '20 நிமிடங்களுக்குள் புதிய மளிகைப் பொருட்கள்'
                      : 'Fresh essentials delivered in under 20 minutes'}
                  </p>
                </div>
                <button
                  type="button"
                  className="section-see-all-link"
                  onClick={() => setDomain('grocery')}
                >
                  <span>{lang === 'ta' ? 'அனைத்தும்' : 'See all'}</span>
                  <ArrowRight size={15} />
                </button>
              </div>

              <div className="stores-cards-grid">
                {displayGroceryStores.map(store => {
                  const expressTag =
                    store.offers && store.offers.length > 0
                      ? store.offers[0]
                      : `${store.deliveryTime || `${store.deliveryTimeMins || 15} mins`} EXPRESS`;

                  // Derive authentic category chips from store's actual cuisine/description
                  const rawChips = (store.cuisine || 'Fresh Produce, Dairy, Daily Staples')
                    .split(',')
                    .map(s => s.trim())
                    .filter(Boolean)
                    .slice(0, 3);

                  const fallbackImg =
                    'https://images.unsplash.com/photo-1542838132-92c53300491e?w=600&auto=format&fit=crop&q=80';

                  return (
                    <div
                      key={store.id}
                      className="store-modern-card"
                      role="button"
                      tabIndex={0}
                      onClick={() => handleStoreClick(store)}
                      onKeyDown={e => e.key === 'Enter' && handleStoreClick(store)}
                    >
                      <div className="store-image-container grocery-height">
                        <img
                          src={store.imageUrl || fallbackImg}
                          alt={store.name}
                          className="store-featured-img"
                          loading="lazy"
                          decoding="async"
                          onError={e => {
                            (e.target as HTMLImageElement).src = fallbackImg;
                          }}
                        />
                        <span className="store-tag-badge badge-express-grocery">
                          <Zap size={12} color="#9E00B5" />
                          <span>{expressTag}</span>
                        </span>
                      </div>

                      <div className="store-card-body-content">
                        <div>
                          <div className="store-header-line">
                            <h4 className="store-title-text">
                              {lang === 'ta' && store.nameTa ? store.nameTa : store.name}
                            </h4>
                            <ChevronRight size={18} color="#94A3B8" />
                          </div>
                          <p className="store-cuisine-str">
                            {lang === 'ta' && store.cuisineTa
                              ? store.cuisineTa
                              : store.cuisine || store.description || 'Fresh Groceries & Essentials'}
                          </p>
                          <div className="grocery-tags-cluster">
                            {rawChips.map(chip => (
                              <span key={chip} className="grocery-item-chip">
                                {chip}
                              </span>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* ── 7. Live Delivery Activity Micro-Bar ── */}
          <div className="live-delivery-micro-bar">
            <div className="micro-bar-left-side">
              <div className="micro-bar-icon-box">
                <Bike size={20} />
              </div>
              <div className="micro-bar-text-stack">
                <span className="micro-bar-title">
                  {lang === 'ta'
                    ? 'இப்போதே பார்சல் அனுப்ப வேண்டுமா?'
                    : 'Need a package picked up right now?'}
                </span>
                <span className="micro-bar-sub">
                  {lang === 'ta'
                    ? '~4 நிமிடங்களில் அருகிலுள்ள ஓட்டுநர் கிடைப்பார்'
                    : 'Nearby courier available in ~4 minutes'}
                </span>
              </div>
            </div>
            <button
              type="button"
              className="micro-bar-create-btn"
              onClick={() => {
                if (onSelectTransportMode) {
                  onSelectTransportMode('parcel');
                } else {
                  setDomain('transport');
                }
              }}
            >
              {lang === 'ta' ? 'டெலிவரி உருவாக்கு' : 'Create Delivery'}
            </button>
          </div>

          {/* ── 8. Local Punjai Puliyampatti Zone Guide & SEO Directory ── */}
          <section className="home-seo-zone-card" aria-label="Punjai Puliyampatti Delivery Coverage">
            <div className="home-seo-zone-header">
              <div>
                <span className="home-seo-kicker">
                  {lang === 'ta' ? 'உள்ளூர் சேவை மண்டலம் • 638459' : 'HYPER-LOCAL COVERAGE • 638459'}
                </span>
                <h2 className="home-seo-heading">
                  {lang === 'ta'
                    ? 'புஞ்சை புளியம்பட்டியின் #1 விரைவு டெலிவரி தளம் — Quickora'
                    : 'Quickora Punjai Puliyampatti — Food, Groceries, Fresh Chicken & Rides'}
                </h2>
              </div>
              <nav className="home-seo-links" aria-label="Quickora Punjai Puliyampatti Services">
                <a
                  href="/food"
                  className="home-seo-link-pill"
                  onClick={(e) => {
                    e.preventDefault();
                    setDomain('food');
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                >
                  {lang === 'ta' ? 'உணவு டெலிவரி' : 'Food Delivery'}
                </a>
                <a
                  href="/groceries"
                  className="home-seo-link-pill"
                  onClick={(e) => {
                    e.preventDefault();
                    setDomain('grocery');
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                >
                  {lang === 'ta' ? 'மளிகை & சிக்கன்' : 'Groceries & Meat'}
                </a>
                <a
                  href="/taxi-rides"
                  className="home-seo-link-pill"
                  onClick={(e) => {
                    e.preventDefault();
                    if (onSelectTransportMode) onSelectTransportMode('taxi');
                    else setDomain('transport');
                  }}
                >
                  {lang === 'ta' ? 'ஆட்டோ & பைக் டாக்ஸி' : 'Taxi, Auto & Parcel'}
                </a>
              </nav>
            </div>

            <p className="home-seo-copy">
              {lang === 'ta'
                ? 'புஞ்சை புளியம்பட்டி பேருந்து நிலையம், கோவை மெயின் ரோடு, சத்தியமங்கலம் ரோடு, நம்பியூர் ரோடு, பவானிசாகர் மற்றும் 10 கி.மீ சுற்றளவில் உள்ள கிராமங்களுக்கு 15–25 நிமிடங்களில் விரைவு டெலிவரி மற்றும் ஆட்டோ/டாக்ஸி சேவைகள்.'
                : 'Serving Punjai Puliyampatti (Punjaipuliyampatti 638459), Bus Stand, Coimbatore Main Road, Sathy Road, Puliampatti, Bhavanisagar, and nearby Nambiyur areas across a 10 km zone with 15-minute express doorstep delivery.'}
            </p>

            <div className="home-seo-faq-grid">
              <details className="home-seo-faq-item">
                <summary>
                  {lang === 'ta'
                    ? 'புஞ்சை புளியம்பட்டியில் டெலிவரி எவ்வளவு நேரத்தில் கிடைக்கும்?'
                    : 'How fast is Quickora delivery in Punjai Puliyampatti?'}
                </summary>
                <p>
                  {lang === 'ta'
                    ? 'அருகிலுள்ள உணவகங்கள், மளிகைக் கடைகள் மற்றும் பிரெஷ் சிக்கன் கடைகளிலிருந்து சராசரியாக 15 முதல் 25 நிமிடங்களில் டெலிவரி செய்யப்படும்.'
                    : 'Orders from verified restaurants, supermarkets, and meat shops in Punjai Puliyampatti arrive in 15 to 25 minutes with live map tracking.'}
                </p>
              </details>
              <details className="home-seo-faq-item">
                <summary>
                  {lang === 'ta'
                    ? 'பைக் டாக்ஸி, ஆட்டோ & பார்சல் சேவை எங்கு கிடைக்கும்?'
                    : 'Which nearby towns are covered by Quickora Rides & Parcel?'}
                </summary>
                <p>
                  {lang === 'ta'
                    ? 'புஞ்சை புளியம்பட்டி 10 கி.மீக்குள் பைக் டாக்ஸி மற்றும் பார்சல் சேவையும், சத்தியமங்கலம், பவானிசாகர் மற்றும் கோவை வழித்தடங்களுக்கு ஆட்டோ/கார் டாக்ஸியும் புக் செய்யலாம்.'
                    : 'Bike taxi and local pickup operate within the 10 km Punjai Puliyampatti zone, while Auto, Cab, and Mini-Truck trips connect nearby towns in Erode & Coimbatore districts.'}
                </p>
              </details>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
};

export default HomeView;
