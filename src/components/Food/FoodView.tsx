import React, { useState, useEffect, useMemo } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useCart } from '../../context/CartContext';
import { useWishlist } from '../../context/WishlistContext';
import { CatalogService, CategoryItem } from '../../services/catalogService';
import { OfferService, OfferItem } from '../../services/offerService';
import { Store, DomainType } from '../../types';
import { StoreMenuView } from './StoreMenuView';
import './FoodView.css';
import {
  ArrowLeft,
  MapPin,
  ShoppingBag,
  Search,
  X,
  Flame,
  Utensils,
  Soup,
  Wheat,
  Drumstick,
  Zap,
  Clock,
  Truck,
  Star,
  SlidersHorizontal,
  Check,
  Copy,
  Heart,
  ChevronRight,
  RotateCcw,
  Home,
  Car,
  User,
  ShieldCheck,
  Radio,
} from 'lucide-react';

const FoodCategoryPillIcon: React.FC<{ category: CategoryItem }> = ({ category }) => {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [category.icon]);

  if (category.id !== 'all' && category.icon && category.icon.startsWith('http') && !imgFailed) {
    return (
      <img
        src={category.icon}
        alt={category.name}
        className="food-pill-img"
        onError={() => setImgFailed(true)}
      />
    );
  }

  if (category.id === 'all') {
    return <Flame size={15} className="food-pill-icon" />;
  }
  const lower = category.name.toLowerCase();
  if (lower.includes('biryani')) {
    return <Drumstick size={15} className="food-pill-icon" />;
  }
  if (lower.includes('naan')) {
    return <Wheat size={15} className="food-pill-icon" />;
  }
  if (lower.includes('pure')) {
    return <Soup size={15} className="food-pill-icon" />;
  }
  return <Utensils size={15} className="food-pill-icon" />;
};

interface FoodViewProps {
  onBack?: () => void;
  onSelectStore?: (store: Store) => void;
  setDomain?: (domain: DomainType) => void;
  openAuthModal?: () => void;
  openNotifications?: () => void;
  openProfile?: () => void;
  initialSearchQuery?: string;
}

export const FoodView: React.FC<FoodViewProps> = ({
  onBack,
  onSelectStore,
  setDomain,
  openAuthModal,
  openNotifications,
  openProfile,
  initialSearchQuery = '',
}) => {
  const { lang, t } = useLanguage();
  const { isStoreInWishlist, toggleStoreWishlist } = useWishlist();
  const {
    deliveryLocation,
    setIsLocationModalOpen,
    totalItems,
    setIsOpen: openCartDrawer,
    subtotal: cartSubtotal,
    items: cartItems,
    stageCoupon,
  } = useCart();

  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [vegOnly, setVegOnly] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState(initialSearchQuery);
  const [activeMetaFilter, setActiveMetaFilter] = useState<'all' | 'under25' | 'freeDelivery' | 'rating4'>('all');
  const [sortBy, setSortBy] = useState<'fastest' | 'rating' | 'cost' | 'distance'>('fastest');
  const [selectedStore, setSelectedStore] = useState<Store | null>(null);
  const [copiedPromo, setCopiedPromo] = useState(false);

  const [categories, setCategories] = useState<CategoryItem[]>([
    { id: 'all', name: 'All', nameTa: 'அனைத்தும்', icon: '🔥', domain: 'all' },
    { id: 'biryani', name: 'Biryani & Claypot', nameTa: 'பிரியாணி', icon: '🍗', domain: 'food' },
    { id: 'tandoor', name: 'Naan & Tandoor', nameTa: 'நான் & தந்தூரி', icon: '🫓', domain: 'food' },
    { id: 'south_indian', name: 'South Indian & Meals', nameTa: 'தென்னிந்திய உணவு', icon: '🥞', domain: 'food' },
    { id: 'meat_grill', name: 'Meat & Quick Grill', nameTa: 'அசைவம் & கிரில்', icon: '🍖', domain: 'food' },
    { id: 'pure_veg', name: 'Pure Veg & Meals', nameTa: 'சுத்த சைவம்', icon: '🥗', domain: 'food' },
    { id: 'desserts', name: 'Desserts & Bakes', nameTa: 'இனிப்புகள்', icon: '🍰', domain: 'food' },
  ]);

  const [stores, setStores] = useState<Store[]>(() => CatalogService.getCachedStores('food'));
  const [foodPromos, setFoodPromos] = useState<OfferItem[]>(() => OfferService.getCachedOffers('food'));
  const [loading, setLoading] = useState<boolean>(() => CatalogService.getCachedStores('food').length === 0);
  const [error, setError] = useState<string | null>(null);

  const loadData = async () => {
    setLoading(true);
    setError(null);
    const lat = deliveryLocation?.lat || 11.3530;
    const lng = deliveryLocation?.lng || 77.1610;
    try {
      const [fetchedCats, fetchedStores, fetchedPromos] = await Promise.all([
        CatalogService.fetchLiveCategories('food'),
        CatalogService.fetchLiveStores('food', lat, lng),
        OfferService.getActiveOffers('food'),
      ]);

      if (fetchedCats && fetchedCats.length > 0) {
        setCategories([
          { id: 'all', name: 'All', nameTa: 'அனைத்தும்', icon: '🔥', domain: 'all' },
          ...fetchedCats,
        ]);
      }
      setStores(fetchedStores || []);
      setFoodPromos(fetchedPromos || []);
    } catch (err: any) {
      console.error('[FoodView] Error loading stores:', err);
      setError('Unable to load restaurants right now. Please check your connection.');
      setStores([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deliveryLocation?.lat, deliveryLocation?.lng]);

  const handleSelectStore = (store: Store) => {
    if (onSelectStore) {
      onSelectStore(store);
    } else {
      setSelectedStore(store);
    }
  };

  const handleCopyPromoCode = (code: string) => {
    navigator.clipboard?.writeText(code);
    stageCoupon(code);
    setCopiedPromo(true);
    setTimeout(() => setCopiedPromo(false), 2500);
  };

  // Filtered and Sorted Stores
  const filteredAndSortedStores = useMemo(() => {
    let result = stores.filter(store => {
      // 1. Search Query Filter
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchesName = store.name.toLowerCase().includes(q) || (store.nameTa && store.nameTa.includes(q));
        const matchesCuisine = store.cuisine?.toLowerCase().includes(q) || (store.cuisineTa && store.cuisineTa.includes(q));
        const matchesAddr = store.address?.toLowerCase().includes(q);
        if (!matchesName && !matchesCuisine && !matchesAddr) return false;
      }

      // 2. Category Filter
      if (selectedCategory !== 'all') {
        const catLower = selectedCategory.toLowerCase();
        const matchesCuisine = store.cuisine && store.cuisine.toLowerCase().includes(catLower);
        const matchesName = store.name.toLowerCase().includes(catLower);
        if (!matchesCuisine && !matchesName) return false;
      }

      // 3. Pure Veg Filter
      if (vegOnly && !store.isPureVeg) {
        return false;
      }

      // 4. Quick Meta Filter
      if (activeMetaFilter === 'under25') {
        const mins = store.deliveryTimeMins || parseInt(store.deliveryTime || '30', 10);
        if (mins > 25) return false;
      } else if (activeMetaFilter === 'freeDelivery') {
        const isFree = store.deliveryFee === 0 || (store.offers && store.offers.some(o => o.toLowerCase().includes('free delivery')));
        if (!isFree) return false;
      } else if (activeMetaFilter === 'rating4') {
        if ((store.rating || 0) < 4.0) return false;
      }

      return true;
    });

    // Sort order
    result.sort((a, b) => {
      if (sortBy === 'fastest') {
        return (a.deliveryTimeMins || 20) - (b.deliveryTimeMins || 20);
      }
      if (sortBy === 'rating') {
        return (b.rating || 4.5) - (a.rating || 4.5);
      }
      if (sortBy === 'cost') {
        return (a.deliveryFee ?? 30) - (b.deliveryFee ?? 30);
      }
      if (sortBy === 'distance') {
        return (a.distanceKm ?? 1) - (b.distanceKm ?? 1);
      }
      return 0;
    });

    return result;
  }, [stores, searchQuery, selectedCategory, vegOnly, activeMetaFilter, sortBy]);

  // First restaurant name in cart for HUD
  const cartStoreName = cartItems.length > 0 ? cartItems[0].item.storeName : 'Restaurant';

  // If a restaurant is selected locally, render StoreMenuView
  if (selectedStore) {
    return <StoreMenuView store={selectedStore} onBack={() => setSelectedStore(null)} />;
  }

  return (
    <div className="food-view-root">
      {/* ── Upper Context Bar (Mobile & Desktop) ── */}
      <section className="food-context-bar" aria-label="Restaurant page header">
        <div className="food-context-inner">
          <div className="food-header-left">
            <button
              type="button"
              className="food-back-circle-btn"
              onClick={() => {
                if (onBack) onBack();
                else if (setDomain) setDomain('home');
                else window.history.back();
              }}
              aria-label="Go back"
            >
              <ArrowLeft size={19} />
            </button>

            <div className="food-titles-block">
              <div className="food-title-row">
                <h1 className="food-main-heading">
                  {lang === 'ta' ? 'அனைத்து உணவகங்கள்' : 'All Restaurants'}
                </h1>
                <span className="food-live-count-chip">
                  {stores.length > 0 ? `${stores.length} Live Nearby` : 'Active Kitchens'}
                </span>
              </div>
              <p className="food-subtitle-desktop">
                <Zap size={13} className="text-[#9E00B5]" />
                <span>Dispatched with hyper-velocity from closest urban kitchens</span>
              </p>
            </div>
          </div>

          <div className="food-dispatch-indicator-pill hidden sm:inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#F0ECF4] text-[#847183] text-xs font-semibold">
            <Zap size={13} className="text-[#9E00B5]" />
            <span>Hyper-Dispatch Zone</span>
          </div>
        </div>
      </section>

      {/* ── Main Content Container ── */}
      <div className="food-content-container">
        {/* Search & Filter Controls */}
        <section className="food-controls-deck">
          {/* Search Bar */}
          <div className="food-search-row">
            <div className="food-search-input-wrap">
              <Search size={18} className="food-search-icon" />
              <input
                type="search"
                className="food-search-input"
                placeholder={
                  lang === 'ta'
                    ? 'உணவகங்கள், உணவுகள் தேடு...'
                    : 'Search restaurants & dishes...'
                }
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                aria-label="Search restaurants"
              />
              {searchQuery && (
                <button
                  type="button"
                  className="food-search-clear-btn"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                >
                  <X size={14} />
                </button>
              )}
            </div>
          </div>

          {/* Cuisine Pills Horizontal Scroll */}
          <div className="food-cuisine-strip">
            {categories.map((cat) => {
              const isActive =
                selectedCategory.toLowerCase() === cat.name.toLowerCase() ||
                (selectedCategory === 'all' && cat.id === 'all');

              return (
                <button
                  key={cat.id || cat.name}
                  type="button"
                  className={`food-cuisine-pill ${isActive ? 'active' : ''}`}
                  onClick={() => setSelectedCategory(cat.id === 'all' ? 'all' : cat.name)}
                >
                  <FoodCategoryPillIcon category={cat} />
                  <span>{lang === 'ta' && cat.nameTa ? cat.nameTa : cat.name}</span>
                </button>
              );
            })}

            {/* Pure Veg Toggle Chip */}
            <button
              type="button"
              className={`food-veg-toggle-chip ${vegOnly ? 'active' : ''}`}
              onClick={() => setVegOnly(!vegOnly)}
              aria-pressed={vegOnly}
            >
              <span className="food-veg-square">
                <span className="food-veg-dot" />
              </span>
              <span>{lang === 'ta' ? 'சுத்த சைவம்' : 'Pure Veg'}</span>
            </button>
          </div>

          {/* Quick Meta Filter Badges */}
          <div className="food-meta-filters-strip">
            <button
              type="button"
              className={`food-meta-filter-btn ${activeMetaFilter === 'under25' ? 'active' : ''}`}
              onClick={() => setActiveMetaFilter(activeMetaFilter === 'under25' ? 'all' : 'under25')}
            >
              <Zap size={14} className={activeMetaFilter === 'under25' ? 'text-[#9E00B5]' : 'text-[#AEF500]'} />
              <span>Under 25 mins</span>
            </button>

            <button
              type="button"
              className={`food-meta-filter-btn ${activeMetaFilter === 'freeDelivery' ? 'active' : ''}`}
              onClick={() => setActiveMetaFilter(activeMetaFilter === 'freeDelivery' ? 'all' : 'freeDelivery')}
            >
              <Truck size={14} className="text-[#9E00B5]" />
              <span>Free Delivery</span>
            </button>

            <button
              type="button"
              className={`food-meta-filter-btn ${activeMetaFilter === 'rating4' ? 'active' : ''}`}
              onClick={() => setActiveMetaFilter(activeMetaFilter === 'rating4' ? 'all' : 'rating4')}
            >
              <Star size={14} fill="#F59E0B" color="#F59E0B" />
              <span>Rating 4.0+</span>
            </button>

            {/* Active filter count clear */}
            {(activeMetaFilter !== 'all' || vegOnly || selectedCategory !== 'all' || searchQuery) && (
              <button
                type="button"
                className="food-meta-filter-btn active"
                onClick={() => {
                  setActiveMetaFilter('all');
                  setVegOnly(false);
                  setSelectedCategory('all');
                  setSearchQuery('');
                }}
              >
                <X size={13} />
                <span>Reset Filters</span>
              </button>
            )}
          </div>
        </section>

        {/* ── Live Promotional Ad Banner (Shown when live restaurant ads/offers exist) ── */}
        {foodPromos.length > 0 && (() => {
          const activeFoodPromo = foodPromos[0];
          const promoStore = activeFoodPromo.storeId
            ? stores.find(s => s.id === activeFoodPromo.storeId)
            : undefined;
          return (
            <section className="food-promo-banner" aria-label="Featured Food Promotion">
              {activeFoodPromo.imageUrl && (
                <>
                  <img
                    src={activeFoodPromo.imageUrl}
                    alt={activeFoodPromo.title}
                    className="food-promo-bg-img"
                  />
                  <div className="food-promo-bg-scrim" aria-hidden="true" />
                </>
              )}
              <div className="food-promo-left">
                <div className="food-promo-tags-row">
                  <span className="food-flash-deal-tag">
                    {activeFoodPromo.discountTxt || 'SPECIAL OFFER'}
                  </span>
                  {(activeFoodPromo.storeName || promoStore?.name) && (
                    <span className="food-timer-tag">
                      {activeFoodPromo.storeName || promoStore?.name}
                    </span>
                  )}
                </div>
                <h2 className="food-promo-title">{activeFoodPromo.title}</h2>
                <p className="food-promo-desc">{activeFoodPromo.subtitle || activeFoodPromo.description}</p>
                {activeFoodPromo.code && (
                  <button
                    type="button"
                    className="food-code-copy-btn"
                    onClick={() => handleCopyPromoCode(activeFoodPromo.code)}
                    title="Click to copy & activate coupon code"
                  >
                    {copiedPromo ? (
                      <>
                        <Check size={14} />
                        <span>COPIED &amp; ACTIVATED!</span>
                      </>
                    ) : (
                      <>
                        <Copy size={14} />
                        <span>USE CODE: {activeFoodPromo.code}</span>
                      </>
                    )}
                  </button>
                )}
              </div>

              {promoStore && (
                <div className="food-promo-right">
                  <button
                    type="button"
                    className="food-promo-visit-btn"
                    onClick={() => handleSelectStore(promoStore)}
                  >
                    Order Now →
                  </button>
                </div>
              )}
            </section>
          );
        })()}

        {/* ── Section Title & Sort Dropdown ── */}
        <div className="food-section-header-row">
          <div className="food-section-heading">
            <span className="food-live-dot" />
            <span>Curated Kitchens &amp; Outlets</span>
            <span className="text-xs text-gray-500 font-semibold">
              {loading && stores.length === 0
                ? '(Loading nearby...)'
                : `(${filteredAndSortedStores.length} ${filteredAndSortedStores.length === 1 ? 'Place' : 'Places'})`}
            </span>
          </div>

          <div className="food-sort-wrap">
            <span className="food-sort-label">Sort by:</span>
            <select
              className="food-sort-select"
              value={sortBy}
              onChange={(e: any) => setSortBy(e.target.value)}
              aria-label="Sort restaurants"
            >
              <option value="fastest">Fastest Delivery</option>
              <option value="rating">Highest Rated</option>
              <option value="cost">Lowest Delivery Fee</option>
              <option value="distance">Nearest Distance</option>
            </select>
          </div>
        </div>

        {/* ── Restaurant Cards Grid ── */}
        {loading && stores.length === 0 ? (
          <div className="food-catalog-grid">
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <div key={i} className="food-card animate-pulse">
                <div className="food-card-img-wrap bg-gray-200" />
                <div className="food-card-body">
                  <div className="h-5 bg-gray-200 rounded w-3/4 mb-2" />
                  <div className="h-4 bg-gray-200 rounded w-1/2 mb-3" />
                  <div className="h-4 bg-gray-200 rounded w-full" />
                </div>
              </div>
            ))}
          </div>
        ) : error && stores.length === 0 ? (
          <div className="food-craving-banner text-center py-12 flex flex-col items-center" role="alert">
            <ShoppingBag size={48} className="text-gray-400 mb-2" aria-hidden="true" />
            <h3 className="text-lg font-bold text-gray-800">
              {lang === 'ta' ? 'உணவகங்களை ஏற்ற முடியவில்லை' : 'Could not load restaurants'}
            </h3>
            <p className="text-sm text-gray-500 max-w-sm mt-1">{error}</p>
            <button
              type="button"
              className="food-explore-midnight-btn mt-4 inline-flex items-center gap-2"
              onClick={loadData}
            >
              <RotateCcw size={16} aria-hidden="true" />
              <span>{lang === 'ta' ? 'மீண்டும் முயற்சி' : 'Retry'}</span>
            </button>
          </div>
        ) : filteredAndSortedStores.length === 0 ? (
          <div className="food-craving-banner text-center py-12 flex flex-col items-center">
            <ShoppingBag size={48} className="text-gray-400 mb-2" />
            <h3 className="text-lg font-bold text-gray-800">
              {lang === 'ta' ? 'உணவகங்கள் எதுவும் கிடைக்கவில்லை' : 'No restaurants matched your filters'}
            </h3>
            <p className="text-sm text-gray-500 max-w-sm mt-1">
              Try adjusting your search keyword, reset the pure veg filter, or view all cuisines.
            </p>
            <button
              type="button"
              className="food-explore-midnight-btn mt-4 inline-flex items-center gap-2"
              onClick={() => {
                setSearchQuery('');
                setSelectedCategory('all');
                setVegOnly(false);
                setActiveMetaFilter('all');
                loadData();
              }}
            >
              <RotateCcw size={16} />
              <span>Reset All &amp; Reload</span>
            </button>
          </div>
        ) : (
          <div className="food-catalog-grid">
            {filteredAndSortedStores.map((store) => {
              const isFav = isStoreInWishlist(store.id);
              const isClosed = store.is_active === false || store.isActive === false;
              const mins = store.deliveryTimeMins || parseInt(store.deliveryTime || '20', 10);
              const fee = store.deliveryFee != null ? `₹${store.deliveryFee} delivery` : 'Free Delivery';
              const dist = store.distanceKm != null ? `${store.distanceKm} km` : '1.2 km';

              // Dispatch ribbon label based on properties
              const ribbonText = store.isPureVeg
                ? '100% PURE VEGETARIAN'
                : mins <= 15
                  ? 'HYPER DISPATCH ZONE'
                  : store.rating && store.rating >= 4.8
                    ? 'MUST-TRY BESTSELLER'
                    : 'POPULAR EVERYDAY';

              return (
                <article
                  key={store.id}
                  className={`food-card ${isClosed ? 'closed' : ''}`}
                  onClick={() => handleSelectStore(store)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleSelectStore(store);
                    }
                  }}
                  role="button"
                  tabIndex={0}
                >
                  {/* Image Bleed Header */}
                  <div className="food-card-img-wrap">
                    <img
                      src={
                        store.imageUrl ||
                        'https://images.unsplash.com/photo-1563379091339-03b21ab4a4f8?w=600&auto=format&fit=crop&q=80'
                      }
                      alt={store.name}
                      className="food-card-img"
                      loading="lazy"
                    />

                    {/* Speed Badge */}
                    {mins <= 20 ? (
                      <div className="food-speed-badge">
                        <Zap size={12} fill="#131F00" color="#131F00" />
                        <span>{mins} MINS</span>
                      </div>
                    ) : (
                      <div className="food-scheduled-badge">
                        <Clock size={12} />
                        <span>{mins} MINS</span>
                      </div>
                    )}

                    {/* Bottom-Left Offer Tag */}
                    <div className="food-offer-tag">
                      <Zap size={12} className="text-[#9E00B5] shrink-0" />
                      <span className="food-offer-tag-txt">
                        {store.offers && store.offers.length > 0
                          ? store.offers[0]
                          : 'Free delivery on orders above ₹199'}
                      </span>
                    </div>

                    {/* Wishlist Heart Toggle */}
                    <button
                      type="button"
                      className={`food-wishlist-heart-btn ${isFav ? 'active' : ''}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleStoreWishlist(store.id);
                      }}
                      aria-label="Save restaurant to favorites"
                    >
                      <Heart
                        size={18}
                        fill={isFav ? '#EF4444' : 'none'}
                        color={isFav ? '#EF4444' : '#524251'}
                      />
                    </button>
                  </div>

                  {/* Card Body */}
                  <div className="food-card-body">
                    <div className="food-card-title-row">
                      <h2 className="food-card-name" title={store.name}>
                        {lang === 'ta' && store.nameTa ? store.nameTa : store.name}
                      </h2>
                      <div className="food-card-rating-chip">
                        <span>{Number(store.rating || 4.8).toFixed(1)}</span>
                        <Star size={12} fill="#131F00" color="#131F00" />
                      </div>
                    </div>

                    <p className="food-card-cuisines" title={store.cuisine}>
                      {lang === 'ta' && store.cuisineTa ? store.cuisineTa : store.cuisine || 'South Indian & Multi-Cuisine'}
                    </p>

                    {/* Telemetry Row */}
                    <div className="food-card-telemetry-row">
                      <div className="food-telemetry-item">
                        <Clock size={13} className="text-[#9E00B5]" />
                        <span>{mins} mins</span>
                      </div>
                      <span className="food-dot-sep">•</span>
                      <div className="food-telemetry-item food-telemetry-fee">
                        <span>{fee}</span>
                      </div>
                      <span className="food-dot-sep">•</span>
                      <div className="food-telemetry-item text-gray-500 font-normal">
                        <MapPin size={13} />
                        <span>{dist}</span>
                      </div>
                    </div>

                    {/* Dispatch Ribbon */}
                    <div className="food-card-bottom-row">
                      <span className="food-dispatch-tag">{ribbonText}</span>
                      <ChevronRight size={15} className="food-card-arrow" />
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* ── Bottom Section: Craving Something Specific Banner ── */}
        <section className="food-craving-banner" aria-label="Logistics Fleet Commitment">
          <span className="food-craving-tag">Quickora Speed Network</span>
          <h3 className="food-craving-heading">Craving something specific?</h3>
          <p className="food-craving-desc">
            We maintain dedicated thermal carrier fleets operating within 10km of Sathyamangalam Highway.
            Your meal arrives fresh, insulated, and in less than 25 minutes.
          </p>

          <div className="food-craving-checks-row">
            <div className="food-craving-check-item">
              <ShieldCheck size={16} className="text-[#9E00B5]" />
              <span>100% Spill-Proof Packaging</span>
            </div>
            <div className="food-craving-check-item">
              <Radio size={16} className="text-[#9E00B5]" />
              <span>Live GPS Ping Every 2s</span>
            </div>
          </div>

          <div className="food-craving-actions-row">
            <button
              type="button"
              className="food-explore-midnight-btn"
              onClick={() => {
                setSelectedCategory('all');
                setSearchQuery('');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
            >
              {lang === 'ta' ? 'உணவகங்களைப் பார்க்க' : 'Browse Local Kitchens'}
            </button>
            <a
              href="mailto:support@quickora.net?subject=Suggest%20a%20Restaurant%20in%20Punjai%20Puliyampatti"
              className="food-suggest-restaurant-btn"
              style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
            >
              {lang === 'ta' ? 'உணவகம் பரிந்துரைக்க' : 'Suggest a Restaurant'}
            </a>
          </div>
        </section>
      </div>

      {/* ── Floating Fast Cart HUD ── */}
      {totalItems > 0 && (
        <aside
          className="food-cart-hud-floating"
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
          <div className="food-hud-count-circle">{totalItems}</div>
          <div className="food-hud-text-block">
            <span>CART READY</span>
            <span>•</span>
            <span className="food-hud-price">₹{cartSubtotal.toFixed(0)}</span>
            <span>•</span>
            <span className="truncate max-w-[120px]">{cartStoreName}</span>
          </div>
          <ChevronRight size={18} className="text-[#AEF500]" />
        </aside>
      )}
    </div>
  );
};
