import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useCart } from '../../context/CartContext';
import { useAuth } from '../../context/AuthContext';
import { useWishlist } from '../../context/WishlistContext';
import { DomainType, Store } from '../../types';
import { TrendingService } from '../../services/trendingService';
import { CatalogService } from '../../services/catalogService';
import { OfferService, OfferItem } from '../../services/offerService';
import {
  Car,
  Package,
  Search,
  SlidersHorizontal,
  ArrowRight,
  Clock,
  Star,
  MapPin,
  ChevronDown,
  Bell,
  Home as HomeIcon,
  ShoppingBag,
  Tag,
  ShoppingCart,
  X,
  Zap,
} from 'lucide-react';
import './HomeView.css';

interface HomeViewProps {
  setDomain: (d: DomainType) => void;
  openAuthModal: () => void;
  openNotifications: () => void;
  openProfile: () => void;
  onSelectStore: (store: Store) => void;
  activeOrder?: any;
  onTrackOrder?: () => void;
  onOpenOffers?: (domain?: 'all' | 'food' | 'grocery') => void;
  onSelectTransportMode?: (mode: 'taxi' | 'parcel') => void;
}

export const HomeView: React.FC<HomeViewProps> = ({
  setDomain,
  openAuthModal,
  openNotifications,
  openProfile,
  onSelectStore,
  activeOrder,
  onTrackOrder,
  onOpenOffers,
  onSelectTransportMode,
}) => {
  const { lang } = useLanguage();
  const { user } = useAuth();
  const {
    deliveryLocation,
    setIsOpen: setCartOpen,
    totalItems,
    setIsLocationModalOpen,
  } = useCart();
  const { isStoreInWishlist, toggleStoreWishlist } = useWishlist();

  // Search State
  const [searchQuery, setSearchQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Dynamic Trending Stores from Database (pre-seeded with local catalog while live DB resolves)
  const [trendingRestaurants, setTrendingRestaurants] = useState<Store[]>(() =>
    CatalogService.getStores('food')
  );
  const [trendingGroceries, setTrendingGroceries] = useState<Store[]>(() =>
    CatalogService.getStores('grocery')
  );
  const [isLoadingStores, setIsLoadingStores] = useState(true);

  // Dynamic Database Banners / Promotions
  const [livePromos, setLivePromos] = useState<OfferItem[]>([]);
  const [currentPromoIdx, setCurrentPromoIdx] = useState(0);

  // Profile Avatar failure fallback state
  const [avatarLoadFailed, setAvatarLoadFailed] = useState(false);

  // 1. Fetch real stores using Dynamic Trending algorithm & live offers
  useEffect(() => {
    let isMounted = true;
    setIsLoadingStores(true);

    const lat = deliveryLocation?.lat || 11.3530;
    const lng = deliveryLocation?.lng || 77.1610;

    Promise.all([
      TrendingService.getTrendingStores('food', lat, lng),
      TrendingService.getTrendingStores('grocery', lat, lng),
      OfferService.getActiveOffers('all'),
    ])
      .then(([foodList, groceryList, offersList]) => {
        if (!isMounted) return;
        setTrendingRestaurants(foodList);
        setTrendingGroceries(groceryList);
        if (offersList && offersList.length > 0) {
          setLivePromos(offersList);
        }
      })
      .catch(err => {
        console.warn('[HomeView] Data fetch notice:', err);
      })
      .finally(() => {
        if (isMounted) setIsLoadingStores(false);
      });

    return () => {
      isMounted = false;
    };
  }, [deliveryLocation?.lat, deliveryLocation?.lng]);

  // 2. Auto-rotate banners every 5 seconds if multiple active banners exist
  useEffect(() => {
    if (livePromos.length <= 1) return;
    const timer = setInterval(() => {
      setCurrentPromoIdx(prev => (prev + 1) % livePromos.length);
    }, 5000);
    return () => clearInterval(timer);
  }, [livePromos.length]);

  // Active Promo Banner
  const activePromo = useMemo(() => {
    if (livePromos.length > 0) {
      return livePromos[currentPromoIdx % livePromos.length];
    }
    // Database fallback based on actual promotions schema
    return {
      id: 'c2e72d6c-b249-40c9-8062-a303895852c2',
      code: 'INSTANT50',
      title: 'INSTANT50',
      subtitle: 'Add 500 worth food order and get Rs.50 instant Discount.',
      description: 'Minimum order amount of ₹500 applies. Fast delivery guaranteed.',
      discountTxt: '₹50 FLAT OFF',
      minOrderAmount: 500,
      storeId: '0abf6b68-f50f-4a08-9805-3819630b32b4',
      imageUrl: '/assets/banners/food_promo_banner.png',
      domain: 'food' as const,
      isActive: true,
    };
  }, [livePromos, currentPromoIdx]);

  // Filtered Top Restaurants
  const displayRestaurants = useMemo(() => {
    if (!searchQuery.trim()) return trendingRestaurants.slice(0, 3);
    const q = searchQuery.toLowerCase();
    return trendingRestaurants
      .filter(
        s =>
          s.name.toLowerCase().includes(q) ||
          (s.nameTa && s.nameTa.toLowerCase().includes(q)) ||
          (s.cuisine && s.cuisine.toLowerCase().includes(q))
      )
      .slice(0, 6);
  }, [trendingRestaurants, searchQuery]);

  // Filtered Top Grocery Stores
  const displayGroceryStores = useMemo(() => {
    if (!searchQuery.trim()) return trendingGroceries.slice(0, 3);
    const q = searchQuery.toLowerCase();
    return trendingGroceries
      .filter(
        s =>
          s.name.toLowerCase().includes(q) ||
          (s.nameTa && s.nameTa.toLowerCase().includes(q)) ||
          (s.cuisine && s.cuisine.toLowerCase().includes(q))
      )
      .slice(0, 6);
  }, [trendingGroceries, searchQuery]);

  // Current Delivery Address
  const currentAddress =
    deliveryLocation?.address || 'Punjai Puliyampatti, Tamil Nadu';

  // Handle clicking a restaurant/grocery card
  const handleStoreClick = (store: Store) => {
    // Record genuine store visit with session deduplication
    TrendingService.recordStoreVisit(store.id);
    onSelectStore(store);
  };

  return (
    <div className="quickora-home-portal">
      {/* ── Scrollable Main Content Viewport ── */}
      <main className="home-main-scrollable">
        <div className="home-content-stack">
          {/* Search & Filter Bar */}
          <div className="home-search-bar-wrap">
            <div className="home-search-box">
              <span className="material-symbols-outlined text-slate-400 text-[22px] mr-3 select-none">
                search
              </span>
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
                  if (e.key === 'Enter') {
                    setDomain('food');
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
                    <span className="material-symbols-outlined text-[18px]">close</span>
                  </button>
                )}
                <button
                  type="button"
                  className="search-filter-icon-btn"
                  onClick={() => (onOpenOffers ? onOpenOffers('all') : setDomain('food'))}
                  aria-label="Filters"
                  title="Filter"
                >
                  <span className="material-symbols-outlined text-[20px]">tune</span>
                </button>
              </div>
            </div>
          </div>

          {/* ── 3. HERO PROMOTIONAL BANNER ── */}
          <div className="home-hero-banner-card">
            {/* Left Content */}
            <div className="hero-banner-left">
              <span className="hero-special-badge">
                <span className="material-symbols-outlined text-[14px]">auto_awesome</span>
                <span>SPECIAL OFFER</span>
              </span>

              <h2 className="hero-banner-title">{activePromo.code || 'INSTANT50'}</h2>

              <p className="hero-banner-subtitle">
                {activePromo.description ||
                  activePromo.subtitle ||
                  'Minimum order amount of ₹500 applies. Fast delivery guaranteed.'}
              </p>

              <button
                type="button"
                className="hero-banner-cta-btn"
                onClick={() => {
                  if (activePromo.storeId) {
                    const matched = trendingRestaurants.find(r => r.id === activePromo.storeId);
                    if (matched) {
                      onSelectStore(matched);
                      return;
                    }
                  }
                  setDomain(activePromo.domain === 'grocery' ? 'grocery' : 'food');
                }}
              >
                <span>{lang === 'ta' ? 'இப்போதே ஆர்டர் செய்' : 'Order Now'}</span>
                <span className="material-symbols-outlined text-[16px]">arrow_forward</span>
              </button>
            </div>

            {/* Right Translucent Coupon Voucher */}
            <div className="hero-banner-right">
              <div className="hero-voucher-card">
                <div className="hero-voucher-icon-box">
                  <span className="material-symbols-outlined text-[20px]">bolt</span>
                </div>
                <div className="hero-voucher-text-stack">
                  <span className="hero-voucher-discount-val">50% OFF</span>
                  <span className="hero-voucher-code-sub">
                    USE: {activePromo.code || 'INSTANT50'}
                  </span>
                </div>
              </div>
            </div>
          </div>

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
                onKeyDown={e =>
                  e.key === 'Enter' &&
                  (onSelectTransportMode
                    ? onSelectTransportMode('taxi')
                    : setDomain('transport'))
                }
              >
                <div className="transport-card-left-group">
                  <div className="transport-icon-squircle taxi-squircle">
                    <span className="material-symbols-outlined text-[24px]">directions_car</span>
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
                  <span className="material-symbols-outlined text-[18px]">arrow_forward</span>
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
                onKeyDown={e =>
                  e.key === 'Enter' &&
                  (onSelectTransportMode
                    ? onSelectTransportMode('parcel')
                    : setDomain('transport'))
                }
              >
                <div className="transport-card-left-group">
                  <div className="transport-icon-squircle parcel-squircle">
                    <span className="material-symbols-outlined text-[24px]">local_shipping</span>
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
                  <span className="material-symbols-outlined text-[18px]">arrow_forward</span>
                </div>
              </div>
            </div>
          </section>

          {/* ── 5. Dynamic Top Restaurants (Daily Trending IST) ── */}
          <section className="home-section-container">
            <div className="section-headline-row">
              <div>
                <h3 className="section-main-heading">
                  {lang === 'ta' ? 'சிறந்த உணவகங்கள்' : 'Top Restaurants'}
                </h3>
                <p className="section-subtext">
                  Handpicked culinary favorites near your location
                </p>
              </div>
              <button
                type="button"
                className="section-see-all-link"
                onClick={() => setDomain('food')}
              >
                <span>{lang === 'ta' ? 'அனைத்தும்' : 'See all'}</span>
                <span className="material-symbols-outlined text-[16px]">arrow_forward</span>
              </button>
            </div>

            <div className="stores-cards-grid">
              {displayRestaurants.map((store, idx) => {
                const discountTag =
                  store.offers && store.offers.length > 0
                    ? store.offers[0]
                    : idx === 0
                      ? '30% OFF UP TO ₹75'
                      : idx === 1
                        ? 'FLAT ₹100 OFF'
                        : 'HEALTHY CHOICE';

                const badgeColorClass =
                  idx === 0
                    ? 'badge-purple'
                    : idx === 1
                      ? 'badge-purple'
                      : 'badge-green';

                const perkText =
                  idx === 0
                    ? 'Free delivery above ₹299'
                    : idx === 1
                      ? 'Trending today'
                      : 'Organic certified';

                const perkIcon =
                  idx === 0
                    ? 'electric_bolt'
                    : idx === 1
                      ? 'local_fire_department'
                      : 'eco';

                const priceRating = idx === 1 ? '₹₹₹' : '₹₹';

                const deliveryTimeStr =
                  store.deliveryTime ||
                  (idx === 0 ? '20–25 min' : idx === 1 ? '25–30 min' : '15–20 min');

                const fallbackImg =
                  idx === 0
                    ? 'https://images.unsplash.com/photo-1568901346375-23c9450c58cd?w=600&auto=format&fit=crop&q=80'
                    : idx === 1
                      ? 'https://images.unsplash.com/photo-1513104890138-7c749659a591?w=600&auto=format&fit=crop&q=80'
                      : 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?w=600&auto=format&fit=crop&q=80';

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
                        onError={e => {
                          (e.target as HTMLImageElement).src = fallbackImg;
                        }}
                      />
                      <span className={`store-tag-badge ${badgeColorClass}`}>
                        {discountTag}
                      </span>
                      <div className="store-time-pill">
                        <span className="material-symbols-outlined text-[14px]">schedule</span>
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
                            <span
                              className="material-symbols-outlined rating-star-icon"
                              style={{ fontVariationSettings: "'FILL' 1" }}
                            >
                              star
                            </span>
                            <span className="rating-num-val">{store.rating || 4.8}</span>
                            <span className="rating-count-val">
                              ({store.ratingCount ? `${store.ratingCount}` : '120+'})
                            </span>
                          </div>
                        </div>
                        <p className="store-cuisine-str">
                          {lang === 'ta' && store.cuisineTa
                            ? store.cuisineTa
                            : store.cuisine || store.description || 'Artisanal burgers, sides & beverages'}
                        </p>
                      </div>

                      <div className="store-card-footer-line">
                        <span className="footer-perk-item">
                          <span className="material-symbols-outlined text-[16px]">{perkIcon}</span>
                          <span>{perkText}</span>
                        </span>
                        <span className="footer-price-level">{priceRating}</span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* ── 6. Dynamic Top Grocery Stores (Daily Trending IST) ── */}
          <section className="home-section-container">
            <div className="section-headline-row">
              <div>
                <h3 className="section-main-heading">
                  {lang === 'ta' ? 'சிறந்த மளிகைக் கடைகள்' : 'Top Grocery Stores'}
                </h3>
                <p className="section-subtext">
                  Fresh essentials delivered in under 20 minutes
                </p>
              </div>
              <button
                type="button"
                className="section-see-all-link"
                onClick={() => setDomain('grocery')}
              >
                <span>{lang === 'ta' ? 'அனைத்தும்' : 'See all'}</span>
                <span className="material-symbols-outlined text-[16px]">arrow_forward</span>
              </button>
            </div>

            <div className="stores-cards-grid">
              {displayGroceryStores.map((store, idx) => {
                const expressTag =
                  store.offers && store.offers.length > 0
                    ? store.offers[0]
                    : idx === 0
                      ? '12 MIN EXPRESS'
                      : idx === 1
                        ? '18 MIN EXPRESS'
                        : '10 MIN EXPRESS';

                const fallbackName =
                  idx === 0
                    ? 'Fresh Mart Supermarket'
                    : idx === 1
                      ? "Nature's Basket Organics"
                      : 'Quickora Daily Express';

                const fallbackDesc =
                  idx === 0
                    ? 'Wide selection of local produce & pantry'
                    : idx === 1
                      ? 'Imported artisanal goods & farm fresh eggs'
                      : 'Household cleaning, drinks & quick staples';

                const chips =
                  idx === 0
                    ? ['Fruits & Veggies', 'Dairy', 'Bakery']
                    : idx === 1
                      ? ['Organic Only', 'Gourmet Cheese', 'Snacks']
                      : ['Household', 'Beverages', 'Personal Care'];

                const fallbackImg =
                  idx === 0
                    ? 'https://images.unsplash.com/photo-1542838132-92c53300491e?w=600&auto=format&fit=crop&q=80'
                    : idx === 1
                      ? 'https://images.unsplash.com/photo-1578916171728-46686eac8d58?w=600&auto=format&fit=crop&q=80'
                      : 'https://images.unsplash.com/photo-1583258292688-d0213dc5a3a8?w=600&auto=format&fit=crop&q=80';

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
                        alt={store.name || fallbackName}
                        className="store-featured-img"
                        loading="lazy"
                        onError={e => {
                          (e.target as HTMLImageElement).src = fallbackImg;
                        }}
                      />
                      <span className="store-tag-badge badge-express-grocery">
                        <span className="material-symbols-outlined text-[13px] text-[#9E00B5]">bolt</span>
                        <span>{expressTag}</span>
                      </span>
                    </div>

                    <div className="store-card-body-content">
                      <div>
                        <div className="store-header-line">
                          <h4 className="store-title-text">
                            {(lang === 'ta' && store.nameTa) ? store.nameTa : (store.name || fallbackName)}
                          </h4>
                          <span className="material-symbols-outlined text-slate-400 text-[20px]">
                            chevron_right
                          </span>
                        </div>
                        <p className="store-cuisine-str">
                          {(lang === 'ta' && store.cuisineTa)
                            ? store.cuisineTa
                            : (store.cuisine || store.description || fallbackDesc)}
                        </p>
                        <div className="grocery-tags-cluster">
                          {chips.map(chip => (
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

          {/* ── 7. Live Delivery Activity Micro-Bar ── */}
          <div className="live-delivery-micro-bar">
            <div className="micro-bar-left-side">
              <div className="micro-bar-icon-box">
                <span className="material-symbols-outlined text-[22px]">two_wheeler</span>
              </div>
              <div className="micro-bar-text-stack">
                <span className="micro-bar-title">Need a package picked up right now?</span>
                <span className="micro-bar-sub">Nearby courier available in ~4 minutes</span>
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
              Create Delivery
            </button>
          </div>
        </div>
      </main>

      {/* ── 8. Fixed Bottom Navigation Bar ── */}
      <nav className="home-fixed-bottom-nav" aria-label="Bottom Navigation">
        <div className="bottom-nav-inner-container">
          {/* 1. Home */}
          <button
            type="button"
            className="bottom-nav-link-btn active"
            onClick={() => {
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            aria-label="Home"
          >
            <span className="material-symbols-outlined text-[22px]">home</span>
            <span className="bottom-nav-label-txt">{lang === 'ta' ? 'முகப்பு' : 'Home'}</span>
          </button>

          {/* 2. Cart */}
          <button
            type="button"
            className="bottom-nav-link-btn inactive"
            onClick={() => setCartOpen(true)}
            aria-label="Cart"
          >
            <div className="bottom-nav-icon-relative">
              <span className="material-symbols-outlined text-[22px]">shopping_bag</span>
              {totalItems > 0 && (
                <span className="bottom-cart-count-pill">{totalItems}</span>
              )}
            </div>
            <span className="bottom-nav-label-txt">{lang === 'ta' ? 'கூடை' : 'Cart'}</span>
          </button>

          {/* 3. Offers */}
          <button
            type="button"
            className="bottom-nav-link-btn inactive"
            onClick={() => (onOpenOffers ? onOpenOffers('all') : setDomain('food'))}
            aria-label="Offers"
          >
            <span className="material-symbols-outlined text-[22px]">local_offer</span>
            <span className="bottom-nav-label-txt">{lang === 'ta' ? 'சலுகைகள்' : 'Offers'}</span>
          </button>

          {/* 4. Orders */}
          <button
            type="button"
            className="bottom-nav-link-btn inactive"
            onClick={() => {
              if (activeOrder && onTrackOrder) {
                onTrackOrder();
              } else {
                setDomain('orders');
              }
            }}
            aria-label="Orders"
          >
            <div className="bottom-nav-icon-relative">
              <span className="material-symbols-outlined text-[22px]">receipt_long</span>
              {activeOrder && <span className="bottom-active-dot" />}
            </div>
            <span className="bottom-nav-label-txt">{lang === 'ta' ? 'ஆர்டர்கள்' : 'Orders'}</span>
          </button>
        </div>
      </nav>
    </div>
  );
};

export default HomeView;
