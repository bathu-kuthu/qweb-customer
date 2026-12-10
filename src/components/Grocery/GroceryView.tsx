import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useCart } from '../../context/CartContext';
import { useWishlist } from '../../context/WishlistContext';
import { CatalogService, Promotion } from '../../services/catalogService';
import { TrendingService } from '../../services/trendingService';
import { Store, DomainType, CatalogItem } from '../../types';
import { isInsideServiceZone, ZONE_CENTER, ZONE_RADIUS_KM } from '../../utils/serviceZone';
import { StoreMenuView } from '../Food/StoreMenuView';
import './GroceryView.css';
import {
  ArrowLeft,
  Search,
  X,
  Clock,
  MapPin,
  Store as StoreIcon,
  Heart,
  Star,
  Zap,
  ChevronRight,
  ChevronDown,
  Sparkles,
  Tag,
  Copy,
  Check,
  ShoppingBag,
  ShieldCheck,
  AlertCircle,
} from 'lucide-react';

interface GroceryViewProps {
  onBack?: () => void;
  onSelectStore?: (store: Store) => void;
  setDomain?: (domain: DomainType) => void;
  openAuthModal?: () => void;
  openNotifications?: () => void;
  openProfile?: () => void;
  initialSearchQuery?: string;
}

export const GroceryView: React.FC<GroceryViewProps> = ({
  onBack,
  onSelectStore,
  setDomain,
  initialSearchQuery = '',
}) => {
  const { lang } = useLanguage();
  const {
    totalItems,
    subtotal: cartSubtotal,
    store: cartStore,
    setIsOpen: openCartDrawer,
    deliveryLocation,
    setIsLocationModalOpen,
    stageCoupon,
  } = useCart();
  const { isStoreInWishlist, toggleStoreWishlist } = useWishlist();

  // Internal store menu state (fallback when parent does not manage activeStoreForMenu)
  const [selectedStore, setSelectedStore] = useState<Store | null>(null);

  // Search & Filter state (persisted in sessionStorage across store navigation)
  const [searchQuery, setSearchQuery] = useState<string>(() => {
    if (initialSearchQuery) return initialSearchQuery;
    try {
      const saved = sessionStorage.getItem('quickora_grocery_filter_state');
      return saved ? JSON.parse(saved).searchQuery || '' : '';
    } catch {
      return '';
    }
  });
  const [debouncedSearch, setDebouncedSearch] = useState(() => searchQuery.trim());
  const [activeFilter, setActiveFilter] = useState<'all' | 'open' | 'fast' | 'free_delivery' | 'top_rated' | 'pure_veg'>(() => {
    try {
      const saved = sessionStorage.getItem('quickora_grocery_filter_state');
      return saved ? JSON.parse(saved).activeFilter || 'all' : 'all';
    } catch {
      return 'all';
    }
  });

  // Live Data States (seeded from SWR cache for 0ms store display!)
  const [stores, setStores] = useState<Store[]>(() => CatalogService.getCachedStores('grocery'));
  const [groceryItems, setGroceryItems] = useState<CatalogItem[]>(() =>
    CatalogService.getCachedItems(undefined, 'grocery')
  );
  const [promotions, setPromotions] = useState<Promotion[]>([]);
  const [currentPromoIndex, setCurrentPromoIndex] = useState(0);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(() => CatalogService.getCachedStores('grocery').length === 0);
  const [loadError, setLoadError] = useState<string | null>(null);

  const promoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Sync external initialSearchQuery updates (e.g. from Home search bar)
  useEffect(() => {
    if (initialSearchQuery !== undefined && initialSearchQuery.trim() !== '') {
      setSearchQuery(initialSearchQuery);
      setDebouncedSearch(initialSearchQuery.trim());
    }
  }, [initialSearchQuery]);

  // Persist search & filter state across StoreMenuView navigation
  useEffect(() => {
    try {
      sessionStorage.setItem(
        'quickora_grocery_filter_state',
        JSON.stringify({ searchQuery, activeFilter })
      );
    } catch {
      // Ignore storage errors
    }
  }, [searchQuery, activeFilter]);

  // Debounce search query (250ms)
  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedSearch(searchQuery.trim());
    }, 250);
    return () => clearTimeout(handler);
  }, [searchQuery]);

  // Load live grocery stores strictly from Supabase / CatalogService (fail closed on error)
  const loadGroceryStores = useCallback(async (forceFresh = false) => {
    const hasCoords =
      typeof deliveryLocation?.lat === 'number' &&
      typeof deliveryLocation?.lng === 'number' &&
      Number.isFinite(deliveryLocation.lat) &&
      Number.isFinite(deliveryLocation.lng);

    if (!hasCoords) {
      setStores([]);
      setGroceryItems([]);
      setLoading(false);
      return;
    }

    if (!forceFresh && CatalogService.getCachedStores('grocery').length === 0) {
      setLoading(true);
    }
    setLoadError(null);
    try {
      const hasValidDeliveryCoords =
        typeof deliveryLocation?.lat === 'number' &&
        Number.isFinite(deliveryLocation.lat) &&
        typeof deliveryLocation?.lng === 'number' &&
        Number.isFinite(deliveryLocation.lng) &&
        isInsideServiceZone(deliveryLocation.lat, deliveryLocation.lng);

      const userLat = hasValidDeliveryCoords ? deliveryLocation.lat : ZONE_CENTER.lat;
      const userLng = hasValidDeliveryCoords ? deliveryLocation.lng : ZONE_CENTER.lng;

      // Only fetch grocery catalog items when the user actually types a search query!
      // This eliminates the massive catalog_items join on initial Grocery store list open.
      const [fetchedStores, fetchedPromos, groceryFeeConfig] = await Promise.all([
        CatalogService.fetchLiveStores('grocery', userLat, userLng, forceFresh),
        CatalogService.fetchLivePromotions('grocery'),
        CatalogService.fetchDeliveryFeeConfig('grocery', false),
      ]);

      // Calculate accurate real-time distance and delivery fee using live 'grocery' config
      const mapped = (fetchedStores || [])
        .filter((s) => s.is_active !== false && s.isActive !== false)
        .map((s) => {
          const latNum = s.latitude != null ? Number(s.latitude) : NaN;
          const lngNum = s.longitude != null ? Number(s.longitude) : NaN;
          const hasStoreCoords =
            Number.isFinite(latNum) &&
            Number.isFinite(lngNum) &&
            (latNum !== 0 || lngNum !== 0);
          if (!hasStoreCoords) {
            return { ...s, distanceKm: undefined };
          }
          const dist = CatalogService.calculateDistance(userLat, userLng, latNum, lngNum);
          const feeInfo = CatalogService.calculateDeliveryFee(dist, groceryFeeConfig);
          return {
            ...s,
            distanceKm: dist,
            deliveryFee: feeInfo.deliveryFee,
            deliveryTime: feeInfo.deliveryTime || s.deliveryTime || '15-20 mins',
          };
        });

      setStores(mapped);
      setPromotions(fetchedPromos || []);
    } catch {
      if (CatalogService.getCachedStores('grocery').length === 0) {
        setLoadError(
          lang === 'ta'
            ? 'மளிகைக் கடைகளை ஏற்ற முடியவில்லை. மீண்டும் முயற்சிக்கவும்.'
            : 'Unable to load grocery stores right now. Please try again.'
        );
        setStores([]);
        setPromotions([]);
        setGroceryItems([]);
      }
    } finally {
      setLoading(false);
    }
  }, [deliveryLocation.lat, deliveryLocation.lng, lang]);

  useEffect(() => {
    void loadGroceryStores(false);
  }, [loadGroceryStores]);

  useEffect(() => {
    const onCatalogSync = () => {
      void loadGroceryStores(true);
      if (groceryItems.length > 0) {
        void CatalogService.fetchLiveItems(undefined, 'grocery', true).then((items) => {
          setGroceryItems(items || []);
        });
      }
    };
    window.addEventListener('quickora:catalog-sync', onCatalogSync);
    return () => window.removeEventListener('quickora:catalog-sync', onCatalogSync);
  }, [loadGroceryStores, groceryItems.length]);

  // Lazy-load grocery item search index only when the user actually searches
  useEffect(() => {
    if (!debouncedSearch || groceryItems.length > 0) return;
    let active = true;
    void CatalogService.fetchLiveItems(undefined, 'grocery').then((items) => {
      if (active && items && items.length > 0) {
        setGroceryItems(items);
      }
    });
    return () => {
      active = false;
    };
  }, [debouncedSearch, groceryItems.length]);

  // Clamp promo index when promotions array length changes
  const safePromoIndex = promotions.length > 0 ? currentPromoIndex % promotions.length : 0;

  // Auto-rotate promotional banners every 5 seconds (resets timer on manual dot click)
  useEffect(() => {
    if (promotions.length <= 1) return;

    promoTimerRef.current = setTimeout(() => {
      setCurrentPromoIndex((prev) => (prev + 1) % promotions.length);
    }, 5000);

    return () => {
      if (promoTimerRef.current) clearTimeout(promoTimerRef.current);
    };
  }, [promotions.length, safePromoIndex]);

  // Copy & stage promo coupon code with instant visual feedback
  const handleCopyCode = (code: string, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      navigator.clipboard?.writeText(code);
    } catch {
      // Fallback
    }
    stageCoupon(code);
    setCopiedCode(code);
    setTimeout(() => setCopiedCode(null), 2500);
  };

  // Filtered stores: keep active stores visible during discovery regardless of missing coords or unselected delivery pin;
  // checkout (`CatalogService.placeOrder`) enforces strict zone delivery validation.
  const eligibleStores = useMemo(() => {
    const hasCoords =
      typeof deliveryLocation?.lat === 'number' &&
      typeof deliveryLocation?.lng === 'number' &&
      Number.isFinite(deliveryLocation.lat) &&
      Number.isFinite(deliveryLocation.lng);

    const customerInZone = hasCoords && isInsideServiceZone(deliveryLocation.lat, deliveryLocation.lng);

    return stores.filter((store) => {
      if (store.is_active === false || store.isActive === false) {
        return false;
      }
      if (!customerInZone) {
        return true;
      }
      if (typeof store.distanceKm !== 'number' || !Number.isFinite(store.distanceKm)) {
        return true;
      }
      return store.distanceKm <= ZONE_RADIUS_KM;
    });
  }, [stores, deliveryLocation]);

  // Index grocery catalog items by storeId for item-level search
  const storeItemsMap = useMemo(() => {
    const map = new Map<string, CatalogItem[]>();
    for (const item of groceryItems) {
      if (!item.storeId) continue;
      const list = map.get(item.storeId) || [];
      list.push(item);
      map.set(item.storeId, list);
    }
    return map;
  }, [groceryItems]);

  const filteredStores = useMemo(() => {
    return eligibleStores.filter((store) => {
      // 2. Search query matches store name, Tamil name, specialties/cuisine, address, OR stocked grocery items
      const q = debouncedSearch.toLowerCase();
      const storeItems = storeItemsMap.get(store.id) || [];
      const matchesItem = q
        ? storeItems.some(
            (it) =>
              it.name.toLowerCase().includes(q) ||
              (it.nameTa && it.nameTa.toLowerCase().includes(q)) ||
              (it.category && it.category.toLowerCase().includes(q)) ||
              (it.description && it.description.toLowerCase().includes(q))
          )
        : false;

      const matchesSearch =
        !q ||
        store.name.toLowerCase().includes(q) ||
        (store.nameTa && store.nameTa.toLowerCase().includes(q)) ||
        (store.cuisine && store.cuisine.toLowerCase().includes(q)) ||
        (store.cuisineTa && store.cuisineTa.toLowerCase().includes(q)) ||
        (store.address && store.address.toLowerCase().includes(q)) ||
        matchesItem;

      if (!matchesSearch) return false;

      // 3. Quick filter chips
      if (activeFilter === 'open') {
        return store.is_active !== false && store.isActive !== false;
      }
      if (activeFilter === 'fast') {
        const timeMins = store.deliveryTimeMins || parseInt(store.deliveryTime || '20', 10);
        return timeMins <= 20;
      }
      if (activeFilter === 'free_delivery') {
        const hasFreeOffer = Boolean(
          store.offers && store.offers.some((o) => o.toLowerCase().includes('free delivery'))
        );
        return store.deliveryFee === 0 || hasFreeOffer;
      }
      if (activeFilter === 'top_rated') {
        return (store.rating || 0) >= 4.8;
      }
      if (activeFilter === 'pure_veg') {
        return Boolean(store.isPureVeg);
      }

      return true;
    });
  }, [eligibleStores, debouncedSearch, activeFilter, storeItemsMap]);

  const handleSelectStoreInternal = (store: Store) => {
    const isStoreOpen = store.is_active !== false && store.isActive !== false;
    if (!isStoreOpen) return;
    TrendingService.recordStoreVisit(store.id);
    if (onSelectStore) {
      onSelectStore(store);
    } else {
      setSelectedStore(store);
    }
  };

  const hasSelectedAddress = Boolean(deliveryLocation?.addressId && deliveryLocation?.address?.trim());
  const currentAddress = hasSelectedAddress
    ? deliveryLocation.address
    : lang === 'ta'
    ? 'டெலிவரி முகவரியைத் தேர்ந்தெடுக்கவும்'
    : 'Select delivery address';
  const activePromo = promotions[safePromoIndex] || promotions[0];

  // If a store menu is actively opened internally, render StoreMenuView with back handler
  if (selectedStore) {
    return <StoreMenuView store={selectedStore} onBack={() => setSelectedStore(null)} />;
  }

  return (
    <div className="grocery-view-root">
      {/* ── 1. Upper Context Header ── */}
      <section className="grocery-context-bar" aria-label="Grocery page context">
        <div className="grocery-context-inner">
          <div className="grocery-header-left">
            <button
              type="button"
              className="grocery-back-circle-btn"
              onClick={() => {
                if (onBack) onBack();
                else if (setDomain) setDomain('home');
                else window.history.back();
              }}
              aria-label="Go back"
              title="Back"
            >
              <ArrowLeft size={19} />
            </button>

            <div className="grocery-titles-block">
              <div className="grocery-title-row">
                <h1 className="grocery-main-heading">
                  {lang === 'ta' ? 'மளிகைக் கடைகள்' : 'Fresh Groceries'}
                </h1>
                <span className="grocery-live-count-chip">
                  {loading && stores.length === 0 ? 'Loading nearby stores...' : `${eligibleStores.length} Stores Available`}
                </span>
              </div>
              <p className="grocery-subtitle-desktop">
                <Zap size={13} className="text-[#9E00B5]" />
                <span>Select a supermarket or local store to explore their fresh stock &amp; aisles</span>
              </p>
            </div>
          </div>

          {/* Delivery Location Capsule */}
          <div
            className="grocery-location-capsule"
            onClick={() => setIsLocationModalOpen(true)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => e.key === 'Enter' && setIsLocationModalOpen(true)}
            title={`Delivering to: ${currentAddress}`}
            aria-label={`Delivering to: ${currentAddress}`}
          >
            <MapPin size={15} className="text-[#9E00B5] flex-shrink-0" />
            <div className="grocery-loc-col">
              <span className="grocery-loc-label">DELIVERING TO</span>
              <span className="grocery-loc-address">{currentAddress}</span>
            </div>
            <ChevronDown size={14} className="text-gray-400 flex-shrink-0" />
          </div>
        </div>
      </section>

      {/* ── 2. Main Content Container ── */}
      <main className="grocery-content-container">
        {/* Promotional Banner Carousel (Rotating if multiple) */}
        {activePromo && (
          <section className="grocery-promo-banner-card" aria-label="Promotional Offer">
            <div className="grocery-promo-left">
              <div className="grocery-promo-badge">
                <Sparkles size={13} className="text-[#AEF500]" />
                <span>{activePromo.title}</span>
              </div>
              <h2 className="grocery-promo-title">{activePromo.subtitle}</h2>
              <p className="grocery-promo-desc">{activePromo.description}</p>

              {activePromo.code && (
                <div
                  className="grocery-voucher-capsule"
                  onClick={(e) => handleCopyCode(activePromo.code, e)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleCopyCode(activePromo.code, e as any);
                    }
                  }}
                  role="button"
                  tabIndex={0}
                  title="Click to copy coupon code"
                >
                  <Tag size={13} className="text-[#AEF500]" />
                  <span className="grocery-voucher-code">{activePromo.code}</span>
                  <span className="grocery-voucher-copy">
                    {copiedCode === activePromo.code ? (
                      <span className="flex items-center gap-1 text-[#AEF500]">
                        <Check size={12} /> Copied!
                      </span>
                    ) : (
                      <span className="flex items-center gap-1">
                        <Copy size={12} /> Copy
                      </span>
                    )}
                  </span>
                </div>
              )}
            </div>

            <div className="grocery-promo-right">
              {activePromo.imageUrl ? (
                <div className="grocery-promo-image-box">
                  <img
                    src={activePromo.imageUrl}
                    alt={activePromo.title}
                    className="grocery-promo-img"
                    loading="lazy"
                  />
                </div>
              ) : (
                <div className="grocery-bolt-box">
                  <Zap size={32} />
                </div>
              )}
            </div>

            {promotions.length > 1 && (
              <div className="grocery-promo-dots">
                {promotions.map((p, idx) => (
                  <button
                    key={p.id || idx}
                    type="button"
                    className={`grocery-dot-btn ${idx === safePromoIndex ? 'active' : ''}`}
                    onClick={() => setCurrentPromoIndex(idx)}
                    aria-label={`Go to slide ${idx + 1}`}
                  />
                ))}
              </div>
            )}
          </section>
        )}

        {/* Search & Filter Bar */}
        <section className="grocery-controls-deck" aria-label="Store search and filters">
          <div className="grocery-search-row">
            <div className="grocery-search-input-wrap">
              <Search size={18} className="grocery-search-icon" />
              <input
                type="search"
                className="grocery-search-input"
                placeholder={
                  lang === 'ta'
                    ? 'சூப்பர் மார்க்கெட் அல்லது மளிகைக் கடையைத் தேடவும்...'
                    : 'Search supermarket, grocery store, or neighborhood shop...'
                }
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                aria-label="Search grocery stores"
              />
              {searchQuery && (
                <button
                  type="button"
                  className="grocery-search-clear-btn"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                >
                  <X size={15} />
                </button>
              )}
            </div>
          </div>

          {/* Filter Chips Bar */}
          <div className="grocery-filter-chips-scroll" role="toolbar" aria-label="Filter stores">
            <button
              type="button"
              className={`grocery-filter-chip ${activeFilter === 'all' ? 'active' : ''}`}
              onClick={() => setActiveFilter('all')}
            >
              <span>{lang === 'ta' ? 'அனைத்து கடைகளும்' : 'All Stores'}</span>
              <span className="grocery-chip-count">{eligibleStores.length}</span>
            </button>

            <button
              type="button"
              className={`grocery-filter-chip ${activeFilter === 'open' ? 'active' : ''}`}
              onClick={() => setActiveFilter(activeFilter === 'open' ? 'all' : 'open')}
            >
              <span className="grocery-chip-dot green" />
              <span>{lang === 'ta' ? 'தற்போது திறந்துள்ளது' : 'Open Now'}</span>
            </button>

            <button
              type="button"
              className={`grocery-filter-chip ${activeFilter === 'fast' ? 'active' : ''}`}
              onClick={() => setActiveFilter(activeFilter === 'fast' ? 'all' : 'fast')}
            >
              <Clock size={13} />
              <span>{lang === 'ta' ? 'விரைவு டெலிவரி (≤20 நிமி)' : 'Fast (≤20 mins)'}</span>
            </button>

            <button
              type="button"
              className={`grocery-filter-chip ${activeFilter === 'free_delivery' ? 'active' : ''}`}
              onClick={() => setActiveFilter(activeFilter === 'free_delivery' ? 'all' : 'free_delivery')}
            >
              <ShieldCheck size={13} />
              <span>{lang === 'ta' ? 'இலவச டெலிவரி' : 'Free Delivery'}</span>
            </button>

            <button
              type="button"
              className={`grocery-filter-chip ${activeFilter === 'top_rated' ? 'active' : ''}`}
              onClick={() => setActiveFilter(activeFilter === 'top_rated' ? 'all' : 'top_rated')}
            >
              <Star size={13} fill="#F59E0B" color="#F59E0B" />
              <span>{lang === 'ta' ? 'சிறந்த மதிப்பீடு (4.8+)' : 'Top Rated (4.8+)'}</span>
            </button>

            <button
              type="button"
              className={`grocery-filter-chip ${activeFilter === 'pure_veg' ? 'active' : ''}`}
              onClick={() => setActiveFilter(activeFilter === 'pure_veg' ? 'all' : 'pure_veg')}
            >
              <span className="grocery-veg-indicator-chip" />
              <span>{lang === 'ta' ? 'சுத்த சைவம்' : 'Pure Veg'}</span>
            </button>
          </div>
        </section>

        {/* ── 3. Store Listing Section (Store-First Architecture) ── */}
        <section className="grocery-stores-section" aria-label="Available Grocery Stores">
          <div className="grocery-section-header">
            <div>
              <h2 className="grocery-section-title">
                {lang === 'ta' ? 'அருகிலுள்ள மளிகைக் கடைகள்' : 'Supermarkets & Stores Near You'}
              </h2>
              <span className="grocery-section-sub">
                {loading && stores.length === 0
                ? 'Finding live supermarkets serving your address...'
                : `${filteredStores.length} ${filteredStores.length === 1 ? 'store serves' : 'stores serve'} your selected address`}
              </span>
            </div>
          </div>

          {loading && stores.length === 0 ? (
            <div className="grocery-stores-grid">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="grocery-store-skeleton-card animate-pulse">
                  <div className="skeleton-store-img" />
                  <div className="p-4 space-y-3">
                    <div className="skeleton-line w-3/4 h-5" />
                    <div className="skeleton-line w-1/2 h-3" />
                    <div className="skeleton-line w-full h-8 rounded-lg mt-3" />
                  </div>
                </div>
              ))}
            </div>
          ) : loadError ? (
            <div className="grocery-empty-state">
              <div className="grocery-empty-icon-box">
                <AlertCircle size={48} className="text-[#9E00B5]" />
              </div>
              <h3 className="grocery-empty-title">
                {lang === 'ta' ? 'இணைப்புச் சிக்கல்' : 'Unable to Load Stores'}
              </h3>
              <p className="grocery-empty-sub">{loadError}</p>
              <button
                type="button"
                className="grocery-reset-btn"
                onClick={() => loadGroceryStores()}
              >
                {lang === 'ta' ? 'மீண்டும் முயற்சிக்கவும்' : 'Retry'}
              </button>
            </div>
          ) : filteredStores.length === 0 ? (
            <div className="grocery-empty-state">
              <div className="grocery-empty-icon-box">
                {eligibleStores.length === 0 ? (
                  <AlertCircle size={48} className="text-[#9E00B5]" />
                ) : (
                  <StoreIcon size={48} className="text-[#9E00B5]" />
                )}
              </div>
              <h3 className="grocery-empty-title">
                {eligibleStores.length === 0
                  ? 'No grocery stores serve this delivery address'
                  : 'No grocery stores match your filters'}
              </h3>
              <p className="grocery-empty-sub">
                {eligibleStores.length === 0
                  ? `We currently serve locations within ${ZONE_RADIUS_KM} km of our partner stores in Punjai Puliyampatti. Please select an address in our delivery zone.`
                  : `We couldn't find stores matching "${searchQuery || activeFilter}". Try clearing your search or switching filters.`}
              </p>
              {eligibleStores.length === 0 ? (
                <button
                  type="button"
                  className="grocery-reset-btn"
                  onClick={() => setIsLocationModalOpen(true)}
                >
                  <MapPin size={15} />
                  <span>Change Delivery Address</span>
                </button>
              ) : (
                <button
                  type="button"
                  className="grocery-reset-btn"
                  onClick={() => {
                    setSearchQuery('');
                    setActiveFilter('all');
                  }}
                >
                  Reset Filters
                </button>
              )}
            </div>
          ) : (
            <div className="grocery-stores-grid">
              {filteredStores.map((store) => {
                const isFav = isStoreInWishlist(store.id);
                const isOpen = store.is_active !== false && store.isActive !== false;
                const minOrder = store.minOrder ? `Min ₹${store.minOrder}` : null;
                const offersText = store.offers && store.offers.length > 0 ? store.offers[0] : null;

                return (
                  <article
                    key={store.id}
                    className={`grocery-store-premium-card ${!isOpen ? 'is-closed' : ''}`}
                    onClick={() => handleSelectStoreInternal(store)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => e.key === 'Enter' && handleSelectStoreInternal(store)}
                  >
                    {/* Store Image Banner */}
                    <div className="grocery-store-img-wrap">
                      <img
                        src={
                          store.imageUrl ||
                          'https://images.unsplash.com/photo-1578916171728-46686eac8d58?w=800&auto=format&fit=crop&q=80'
                        }
                        alt={store.name}
                        className="grocery-store-img"
                        loading="lazy"
                        decoding="async"
                      />

                      {/* Status Overlay Badge (Open/Closed) */}
                      <div className="grocery-store-badges-row">
                        <span className={`grocery-status-chip ${isOpen ? 'open' : 'closed'}`}>
                          <span className="grocery-status-dot" />
                          <span>{isOpen ? 'OPEN NOW' : 'CLOSED'}</span>
                        </span>

                        <span className="grocery-speed-chip">
                          <Clock size={11} />
                          <span>{store.deliveryTime || '15 mins'}</span>
                        </span>
                      </div>

                      {/* Wishlist Heart Button */}
                      <button
                        type="button"
                        className={`grocery-store-fav-btn ${isFav ? 'active' : ''}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleStoreWishlist(store.id);
                        }}
                        aria-label="Save store to wishlist"
                      >
                        <Heart
                          size={17}
                          fill={isFav ? '#EF4444' : 'none'}
                          color={isFav ? '#EF4444' : '#524251'}
                        />
                      </button>

                      {/* Store Offer Pill on Image */}
                      {offersText && (
                        <div className="grocery-store-offer-tag">
                          <Tag size={12} className="text-[#AEF500]" />
                          <span>{offersText}</span>
                        </div>
                      )}
                    </div>

                    {/* Store Body Information */}
                    <div className="grocery-store-body">
                      <div className="grocery-store-title-row">
                        <div className="grocery-store-name-col">
                          <h3 className="grocery-store-name" title={store.name}>
                            {lang === 'ta' && store.nameTa ? store.nameTa : store.name}
                          </h3>
                          <span className="grocery-store-address" title={store.address}>
                            {store.address || 'Punjai Puliyampatti'}
                          </span>
                        </div>

                        {/* Rating Pill */}
                        <div className="grocery-store-rating-pill">
                          <Star size={12} fill="#131F00" color="#131F00" />
                          <span className="font-extrabold">{Number(store.rating || 4.8).toFixed(1)}</span>
                          {store.ratingCount && (
                            <span className="grocery-rating-count">({store.ratingCount})</span>
                          )}
                        </div>
                      </div>

                      {/* Store Specialties / Categories summary */}
                      <p className="grocery-store-specialties">
                        {store.cuisine || 'Fresh Groceries, Fruits, Vegetables & Daily Essentials'}
                      </p>

                      {/* Store Telemetry Row */}
                      <div className="grocery-store-telemetry-row">
                        <div className="grocery-telemetry-chip">
                          <MapPin size={12} className="text-[#9E00B5]" />
                          <span>{store.distanceKm != null ? `${store.distanceKm.toFixed(1)} km` : 'Nearby'}</span>
                        </div>

                        <span className="grocery-telemetry-separator">•</span>

                        <div className="grocery-telemetry-chip">
                          <span className="font-semibold text-[#9E00B5]">
                            {store.deliveryFee != null && store.deliveryFee > 0
                              ? `₹${store.deliveryFee} Delivery`
                              : 'Free Delivery'}
                          </span>
                        </div>

                        {minOrder && (
                          <>
                            <span className="grocery-telemetry-separator">•</span>
                            <div className="grocery-telemetry-chip text-gray-500">
                              <span>{minOrder}</span>
                            </div>
                          </>
                        )}
                      </div>

                      {/* Store CTA Footer */}
                      <div className="grocery-store-footer">
                        <span className="grocery-store-cta-text">
                          {!isOpen
                            ? lang === 'ta'
                              ? 'தற்போது மூடப்பட்டுள்ளது'
                              : 'Currently Closed'
                            : lang === 'ta'
                            ? 'கடையைத் திறந்து பொருட்களைப் பார்க்கவும்'
                            : 'Enter Store & Browse Aisles'}
                        </span>
                        <div className="grocery-store-cta-circle">
                          <ChevronRight size={16} />
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </main>

      {/* ── 4. Floating Fast Cart HUD (When Cart Has Items) ── */}
      {totalItems > 0 && (
        <aside
          className="grocery-cart-hud-floating"
          onClick={() => openCartDrawer(true)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              openCartDrawer(true);
            }
          }}
          role="button"
          tabIndex={0}
          aria-label="Open Cart Drawer"
        >
          <div className="grocery-hud-count-circle">{totalItems}</div>
          <div className="grocery-hud-text-block">
            <span>CART READY</span>
            {cartStore?.name && (
              <span className="grocery-hud-store-name">({cartStore.name})</span>
            )}
            <span>•</span>
            <span className="grocery-hud-price">₹{cartSubtotal.toFixed(0)}</span>
          </div>
          <ChevronRight size={18} className="text-[#AEF500]" />
        </aside>
      )}
    </div>
  );
};

export default GroceryView;
