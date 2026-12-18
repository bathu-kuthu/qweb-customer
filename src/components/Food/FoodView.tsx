import React, { useState, useMemo, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLanguage } from '../../context/LanguageContext';
import { useAuth } from '../../context/AuthContext';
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
  Check,
  Copy,
  Heart,
  ChevronRight,
  ChevronDown,
  RotateCcw,
  ShieldCheck,
  Radio,
  CakeSlice,
  CupSoda,
  Fish,
  Sparkles,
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
        alt=""
        aria-hidden="true"
        className="food-pill-img"
        onError={() => setImgFailed(true)}
      />
    );
  }

  const lower = category.name.toLowerCase();
  if (category.id === 'all') return <Flame size={15} aria-hidden="true" />;
  if (lower.includes('biriyani') || lower.includes('biryani') || lower.includes('meat') || lower.includes('chicken') || lower.includes('mutton') || lower.includes('starter')) {
    return <Drumstick size={15} aria-hidden="true" />;
  }
  if (lower.includes('dosa') || lower.includes('parotta') || lower.includes('naan') || lower.includes('tandoor')) {
    return <Wheat size={15} aria-hidden="true" />;
  }
  if (lower.includes('sea') || lower.includes('fish')) {
    return <Fish size={15} aria-hidden="true" />;
  }
  if (lower.includes('drink') || lower.includes('mojito')) {
    return <CupSoda size={15} aria-hidden="true" />;
  }
  if (lower.includes('ice') || lower.includes('dessert') || lower.includes('pastry') || lower.includes('snack')) {
    return <CakeSlice size={15} aria-hidden="true" />;
  }
  if (lower.includes('veg') || lower.includes('soup') || lower.includes('gravy')) {
    return <Soup size={15} aria-hidden="true" />;
  }
  return <Utensils size={15} aria-hidden="true" />;
};

const QUICK_CRAVINGS = [
  { label: 'Biriyani', labelTa: 'பிரியாணி', query: 'biriyani' },
  { label: 'Chicken 65', labelTa: 'சிக்கன் 65', query: 'chicken 65' },
  { label: 'Dosa & Roast', labelTa: 'தோசை & ரோஸ்ட்', query: 'roast' },
  { label: 'Parotta', labelTa: 'பரோட்டா', query: 'parotta' },
  { label: 'Tandoori & Grill', labelTa: 'தந்தூரி', query: 'tandoori' },
  { label: 'Pastry & Waffles', labelTa: 'பேஸ்ட்ரி & வாஃபிள்', query: 'pastry' },
];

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
  initialSearchQuery = '',
}) => {
  const { lang } = useLanguage();
  const { user } = useAuth();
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
  const [activeMetaFilter, setActiveMetaFilter] = useState<'all' | 'under25' | 'flat30' | 'rating4'>('all');
  const [sortBy, setSortBy] = useState<'fastest' | 'rating' | 'distance'>('fastest');
  const [selectedStore, setSelectedStore] = useState<Store | null>(null);
  const [copiedPromo, setCopiedPromo] = useState(false);

  const userLat = deliveryLocation?.lat || 11.3530;
  const userLng = deliveryLocation?.lng || 77.1610;

  // React Query powered instant SWR fetching (also auto-prefetched on login!)
  const {
    data: stores = [],
    isLoading: storesLoading,
    isFetching: storesFetching,
    error: storesError,
    refetch: refetchStores,
  } = useQuery<Store[]>({
    queryKey: ['food-stores', userLat, userLng, user?.id || 'guest'],
    queryFn: () => CatalogService.fetchLiveStores('food', userLat, userLng, false),
    initialData: () => {
      const cached = CatalogService.getCachedStores('food');
      return cached.length > 0 ? cached : undefined;
    },
    staleTime: 60_000,
  });

  const { data: rawCategories = [] } = useQuery<CategoryItem[]>({
    queryKey: ['food-categories'],
    queryFn: () => CatalogService.fetchLiveCategories('food'),
    initialData: () => {
      const cached = CatalogService.getCachedCategories('food');
      return cached.length > 0 ? cached : undefined;
    },
    staleTime: 120_000,
  });

  const { data: foodPromos = [] } = useQuery<OfferItem[]>({
    queryKey: ['food-offers'],
    queryFn: () => OfferService.getActiveOffers('food'),
    initialData: () => {
      const cached = OfferService.getCachedOffers('food');
      return cached.length > 0 ? cached : undefined;
    },
    staleTime: 120_000,
  });

  // Only show food categories that either exist in active kitchens OR match popular food groups (never duplicate "All")
  const categories = useMemo<CategoryItem[]>(() => {
    const allChip: CategoryItem = { id: 'all', name: 'All', nameTa: 'அனைத்தும்', icon: '', domain: 'all' };
    const cleanCats = rawCategories.filter((c) => c.id !== 'all' && c.name.toLowerCase() !== 'all');
    if (stores.length === 0) {
      return [allChip, ...cleanCats.slice(0, 8)];
    }
    const activeCatSet = new Set<string>();
    stores.forEach((s) => {
      (s.categoryTags || []).forEach((tag) => activeCatSet.add(tag.toLowerCase()));
    });
    const matchedLive =
      activeCatSet.size > 0
        ? cleanCats.filter((c) => activeCatSet.has(c.name.toLowerCase()))
        : cleanCats.slice(0, 10);
    return [allChip, ...(matchedLive.length > 0 ? matchedLive : cleanCats.slice(0, 8))];
  }, [rawCategories, stores]);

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

  // Filtered & sorted stores with dish-level & category-level matching
  const filteredAndSortedStores = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();

    const result = stores.filter((store) => {
      if (q) {
        const matchesName =
          store.name.toLowerCase().includes(q) || (store.nameTa && store.nameTa.toLowerCase().includes(q));
        const matchesCuisine =
          store.cuisine?.toLowerCase().includes(q) || (store.cuisineTa && store.cuisineTa.toLowerCase().includes(q));
        const matchesAddr = store.address?.toLowerCase().includes(q);
        const matchesCat = (store.categoryTags || []).some((t) => t.toLowerCase().includes(q));
        const matchesDish = (store.dishNames || []).some((d) => d.toLowerCase().includes(q));
        if (!matchesName && !matchesCuisine && !matchesAddr && !matchesCat && !matchesDish) {
          return false;
        }
      }

      if (selectedCategory !== 'all') {
        const catLower = selectedCategory.toLowerCase();
        const matchesCatTag = (store.categoryTags || []).some((t) => t.toLowerCase().includes(catLower));
        const matchesCuisine = store.cuisine && store.cuisine.toLowerCase().includes(catLower);
        const matchesName = store.name.toLowerCase().includes(catLower);
        const matchesDish = (store.dishNames || []).some((d) => d.toLowerCase().includes(catLower));
        if (!matchesCatTag && !matchesCuisine && !matchesName && !matchesDish) return false;
      }

      if (vegOnly && !store.isPureVeg) return false;

      if (activeMetaFilter === 'under25') {
        const mins = store.deliveryTimeMins || parseInt(store.deliveryTime || '30', 10);
        if (mins > 25) return false;
      } else if (activeMetaFilter === 'flat30') {
        if ((store.deliveryFee ?? 30) > 30) return false;
      } else if (activeMetaFilter === 'rating4') {
        if ((store.rating || 0) < 4.5) return false;
      }

      return true;
    });

    result.sort((a, b) => {
      if (sortBy === 'fastest') return (a.deliveryTimeMins || 20) - (b.deliveryTimeMins || 20);
      if (sortBy === 'rating') return (b.rating || 4.8) - (a.rating || 4.8);
      if (sortBy === 'distance') return (a.distanceKm ?? 1) - (b.distanceKm ?? 1);
      return 0;
    });

    return result;
  }, [stores, searchQuery, selectedCategory, vegOnly, activeMetaFilter, sortBy]);

  const cartStoreName = cartItems.length > 0 ? cartItems[0].item.storeName : 'Restaurant';
  const shortAddress =
    deliveryLocation?.address && deliveryLocation.address.trim()
      ? deliveryLocation.address.split(',')[0].trim()
      : 'Punjai Puliyampatti';

  if (selectedStore) {
    return <StoreMenuView store={selectedStore} onBack={() => setSelectedStore(null)} />;
  }

  const loading = storesLoading && stores.length === 0;
  const errorMsg = storesError ? 'Unable to load restaurants right now. Please check your connection.' : null;

  return (
    <div className="food-view-root">
      {/* ── Sticky Clean Header ── */}
      <section className="food-context-bar" aria-label="Restaurant discovery header">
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
              aria-label={lang === 'ta' ? 'பின் செல்ல' : 'Go back'}
            >
              <ArrowLeft size={19} aria-hidden="true" />
            </button>

            <div className="food-titles-block">
              <div className="food-title-row">
                <h1 className="food-main-heading">
                  {lang === 'ta' ? 'உணவகங்கள்' : 'Restaurants'}
                </h1>
                <span className="food-live-count-chip">
                  {stores.length > 0
                    ? lang === 'ta'
                      ? `${stores.length} திறந்துள்ளது`
                      : `${stores.length} Open`
                    : storesFetching
                      ? 'Syncing...'
                      : 'Nearby'}
                </span>
              </div>
              <button
                type="button"
                className="food-location-inline-btn"
                onClick={() => setIsLocationModalOpen(true)}
                aria-label="Change delivery location"
              >
                <MapPin size={12} className="text-[#9E00B5] shrink-0" aria-hidden="true" />
                <span className="food-location-inline-text">{shortAddress}</span>
                <ChevronDown size={12} className="text-[#9E00B5] shrink-0" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="food-dispatch-indicator-pill hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#F3E8FA] text-[#7C008E] text-xs font-bold">
            <Zap size={13} className="text-[#9E00B5]" aria-hidden="true" />
            <span>Hyper-Local Dispatch</span>
          </div>
        </div>
      </section>

      {/* ── Main Content Container ── */}
      <div className="food-content-container">
        {/* Search & Filter Controls */}
        <section className="food-controls-deck" aria-label="Search and filters">
          <div className="food-search-row">
            <div className="food-search-input-wrap">
              <Search size={18} className="food-search-icon" aria-hidden="true" />
              <input
                type="search"
                className="food-search-input"
                placeholder={
                  lang === 'ta'
                    ? 'பிரியாணி, தோசை, உணவகங்கள் தேடு...'
                    : 'Search biryani, chicken 65, hotels...'
                }
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                aria-label="Search restaurants or dishes"
              />
              {searchQuery && (
                <button
                  type="button"
                  className="food-search-clear-btn"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                >
                  <X size={15} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>

          {/* Real Category Pills + Pure Veg */}
          <div className="food-cuisine-strip" role="tablist" aria-label="Food categories">
            {categories.map((cat) => {
              const isActive =
                selectedCategory.toLowerCase() === cat.name.toLowerCase() ||
                (selectedCategory === 'all' && cat.id === 'all');

              return (
                <button
                  key={cat.id || cat.name}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  className={`food-cuisine-pill ${isActive ? 'active' : ''}`}
                  onClick={() => setSelectedCategory(cat.id === 'all' ? 'all' : cat.name)}
                >
                  <FoodCategoryPillIcon category={cat} />
                  <span>{lang === 'ta' && cat.nameTa ? cat.nameTa : cat.name}</span>
                </button>
              );
            })}
          </div>

          {/* Quick Meta Filters Strip */}
          <div className="food-meta-filters-strip">
            <button
              type="button"
              className={`food-veg-toggle-chip ${vegOnly ? 'active' : ''}`}
              onClick={() => setVegOnly(!vegOnly)}
              aria-pressed={vegOnly}
            >
              <span className="food-veg-square" aria-hidden="true">
                <span className="food-veg-dot" />
              </span>
              <span>{lang === 'ta' ? 'சுத்த சைவம்' : 'Pure Veg'}</span>
            </button>

            <button
              type="button"
              className={`food-meta-filter-btn ${activeMetaFilter === 'under25' ? 'active' : ''}`}
              onClick={() => setActiveMetaFilter(activeMetaFilter === 'under25' ? 'all' : 'under25')}
              aria-pressed={activeMetaFilter === 'under25'}
            >
              <Clock size={14} aria-hidden="true" />
              <span>{lang === 'ta' ? '25 நிமிடத்திற்குள்' : 'Under 25m'}</span>
            </button>

            <button
              type="button"
              className={`food-meta-filter-btn ${activeMetaFilter === 'flat30' ? 'active' : ''}`}
              onClick={() => setActiveMetaFilter(activeMetaFilter === 'flat30' ? 'all' : 'flat30')}
              aria-pressed={activeMetaFilter === 'flat30'}
            >
              <Truck size={14} aria-hidden="true" />
              <span>₹30 Flat</span>
            </button>

            <button
              type="button"
              className={`food-meta-filter-btn ${activeMetaFilter === 'rating4' ? 'active' : ''}`}
              onClick={() => setActiveMetaFilter(activeMetaFilter === 'rating4' ? 'all' : 'rating4')}
              aria-pressed={activeMetaFilter === 'rating4'}
            >
              <Star size={14} fill="#F59E0B" color="#F59E0B" aria-hidden="true" />
              <span>4.5+ Rated</span>
            </button>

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
                <X size={13} aria-hidden="true" />
                <span>{lang === 'ta' ? 'அழி' : 'Reset'}</span>
              </button>
            )}
          </div>
        </section>

        {/* ── Live Promotional Banner OR Quick Cravings Strip ── */}
        {foodPromos.length > 0 ? (() => {
          const activeFoodPromo = foodPromos[0];
          const promoStore = activeFoodPromo.storeId
            ? stores.find((s) => s.id === activeFoodPromo.storeId)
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
                  >
                    {copiedPromo ? (
                      <>
                        <Check size={14} aria-hidden="true" />
                        <span>COPIED &amp; ACTIVATED!</span>
                      </>
                    ) : (
                      <>
                        <Copy size={14} aria-hidden="true" />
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
        })() : (
          <section className="food-cravings-strip" aria-label="Quick Dish Shortcuts">
            <div className="food-cravings-label">
              <Sparkles size={14} className="text-[#9E00B5]" aria-hidden="true" />
              <span>{lang === 'ta' ? 'பிடித்த உணவுகள்:' : 'Popular Cravings:'}</span>
            </div>
            <div className="food-cravings-scroll">
              {QUICK_CRAVINGS.map((craving) => {
                const isSelected = searchQuery.toLowerCase() === craving.query;
                return (
                  <button
                    key={craving.query}
                    type="button"
                    className={`food-craving-chip ${isSelected ? 'active' : ''}`}
                    onClick={() => setSearchQuery(isSelected ? '' : craving.query)}
                  >
                    {lang === 'ta' ? craving.labelTa : craving.label}
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* ── Section Title & Sort Dropdown ── */}
        <div className="food-section-header-row">
          <div className="food-section-heading">
            <span className="food-live-dot" aria-hidden="true" />
            <span>{lang === 'ta' ? 'அருகிலுள்ள உணவகங்கள்' : 'Nearby Kitchens & Hotels'}</span>
            <span className="food-section-count">
              {loading
                ? '(Loading...)'
                : `(${filteredAndSortedStores.length})`}
            </span>
          </div>

          <div className="food-sort-wrap">
            <label htmlFor="food-sort-select" className="food-sort-label">
              {lang === 'ta' ? 'வரிசை:' : 'Sort:'}
            </label>
            <select
              id="food-sort-select"
              className="food-sort-select"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'fastest' | 'rating' | 'distance')}
            >
              <option value="fastest">Fastest</option>
              <option value="rating">Top Rated</option>
              <option value="distance">Nearest</option>
            </select>
          </div>
        </div>

        {/* ── Restaurant Cards Grid ── */}
        {loading ? (
          <div className="food-catalog-grid" aria-busy="true" aria-label="Loading restaurants">
            {[1, 2, 3].map((i) => (
              <div key={i} className="food-card food-card-skeleton">
                <div className="food-card-img-wrap food-skeleton-shimmer" />
                <div className="food-card-body">
                  <div className="food-skeleton-line w-3/4 h-5" />
                  <div className="food-skeleton-line w-1/2 h-4 mt-2" />
                  <div className="food-skeleton-line w-full h-4 mt-3" />
                </div>
              </div>
            ))}
          </div>
        ) : errorMsg && stores.length === 0 ? (
          <div className="food-craving-banner text-center py-10 flex flex-col items-center" role="alert">
            <ShoppingBag size={42} className="text-[#9E00B5] mb-2" aria-hidden="true" />
            <h3 className="text-lg font-bold text-[#1B1B20]">
              {lang === 'ta' ? 'உணவகங்களை ஏற்ற முடியவில்லை' : 'Could not load restaurants'}
            </h3>
            <p className="text-sm text-[#64748B] max-w-sm mt-1">{errorMsg}</p>
            <button
              type="button"
              className="food-explore-midnight-btn mt-4 inline-flex items-center gap-2"
              onClick={() => void refetchStores()}
            >
              <RotateCcw size={16} aria-hidden="true" />
              <span>{lang === 'ta' ? 'மீண்டும் முயற்சி' : 'Retry'}</span>
            </button>
          </div>
        ) : filteredAndSortedStores.length === 0 ? (
          <div className="food-craving-banner text-center py-10 flex flex-col items-center">
            <ShoppingBag size={42} className="text-[#9E00B5] mb-2" aria-hidden="true" />
            <h3 className="text-lg font-bold text-[#1B1B20]">
              {lang === 'ta' ? 'உணவகங்கள் எதுவும் கிடைக்கவில்லை' : 'No restaurants matched your filters'}
            </h3>
            <p className="text-sm text-[#64748B] max-w-sm mt-1">
              {lang === 'ta'
                ? 'வேறு உணவு பெயர் அல்லது அனைத்து வகைகளையும் முயற்சிக்கவும்.'
                : 'Try clearing a filter or searching another dish like biryani, dosa, or fries.'}
            </p>
            <button
              type="button"
              className="food-explore-midnight-btn mt-4 inline-flex items-center gap-2"
              onClick={() => {
                setSearchQuery('');
                setSelectedCategory('all');
                setVegOnly(false);
                setActiveMetaFilter('all');
                void refetchStores();
              }}
            >
              <RotateCcw size={16} aria-hidden="true" />
              <span>{lang === 'ta' ? 'அனைத்தையும் காட்டு' : 'Show All Restaurants'}</span>
            </button>
          </div>
        ) : (
          <div className="food-catalog-grid">
            {filteredAndSortedStores.map((store) => {
              const isFav = isStoreInWishlist(store.id);
              const isClosed = store.is_active === false || store.isActive === false;
              const mins = store.deliveryTimeMins || parseInt(store.deliveryTime || '20', 10);
              const fee = store.deliveryFee != null ? `₹${store.deliveryFee} delivery` : '₹30 flat';
              const dist = store.distanceKm != null ? `${store.distanceKm} km` : '1.2 km';

              // Matched dish highlight if user searched by dish name
              const q = searchQuery.toLowerCase().trim();
              const matchedDish =
                q && store.dishNames
                  ? store.dishNames.find((d) => d.toLowerCase().includes(q))
                  : undefined;

              const dishPreview =
                store.dishNames && store.dishNames.length > 0
                  ? store.dishNames.slice(0, 3).join(' • ')
                  : store.cuisine;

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
                  aria-label={`Open ${store.name} menu`}
                >
                  {/* Card Cover Image */}
                  <div className="food-card-img-wrap">
                    <img
                      src={store.imageUrl}
                      alt={store.name}
                      className="food-card-img"
                      loading="lazy"
                    />
                    <div className="food-card-img-gradient" aria-hidden="true" />

                    {/* Top-Left ETA Pill */}
                    <div className={mins <= 22 ? 'food-speed-badge' : 'food-scheduled-badge'}>
                      <Clock size={12} aria-hidden="true" />
                      <span>{mins} MINS</span>
                    </div>

                    {/* Bottom-Left Compact Meta Tag */}
                    <div className="food-offer-tag">
                      <span className="food-offer-tag-txt">
                        {matchedDish
                          ? `Serves ${matchedDish}`
                          : store.offers && store.offers.length > 0
                            ? store.offers[0]
                            : store.dishCount
                              ? `${store.dishCount} Dishes • ${fee}`
                              : fee}
                      </span>
                    </div>

                    {/* Top-Right Accessible Wishlist Heart (44x44 touch target) */}
                    <button
                      type="button"
                      className={`food-wishlist-heart-btn ${isFav ? 'active' : ''}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleStoreWishlist(store.id);
                      }}
                      aria-label={isFav ? `Remove ${store.name} from favorites` : `Save ${store.name} to favorites`}
                      aria-pressed={isFav}
                    >
                      <Heart
                        size={18}
                        fill={isFav ? '#EF4444' : 'none'}
                        color={isFav ? '#EF4444' : '#334155'}
                        aria-hidden="true"
                      />
                    </button>
                  </div>

                  {/* Card Body */}
                  <div className="food-card-body">
                    <div className="food-card-title-row">
                      <h2 className="food-card-name" title={store.name}>
                        {lang === 'ta' && store.nameTa ? store.nameTa : store.name}
                      </h2>
                      <div className="food-card-rating-chip" aria-label={`Rated ${Number(store.rating || 4.8).toFixed(1)} stars`}>
                        <span>{Number(store.rating || 4.8).toFixed(1)}</span>
                        <Star size={11} fill="#131F00" color="#131F00" aria-hidden="true" />
                      </div>
                    </div>

                    <p className="food-card-cuisines" title={dishPreview}>
                      {dishPreview}
                    </p>

                    <div className="food-card-telemetry-row">
                      <span className="food-telemetry-item food-telemetry-fee">{fee}</span>
                      <span className="food-dot-sep" aria-hidden="true">•</span>
                      <span className="food-telemetry-item">
                        <MapPin size={12} className="text-[#64748B]" aria-hidden="true" />
                        <span>{dist}</span>
                      </span>
                      {store.isPureVeg && (
                        <>
                          <span className="food-dot-sep" aria-hidden="true">•</span>
                          <span className="food-telemetry-veg">Pure Veg</span>
                        </>
                      )}
                    </div>

                    <div className="food-card-bottom-row">
                      <span className="food-open-status">
                        <span className={`food-open-dot ${isClosed ? 'closed' : ''}`} aria-hidden="true" />
                        <span>{isClosed ? (lang === 'ta' ? 'மூடப்பட்டுள்ளது' : 'Closed') : (lang === 'ta' ? 'இப்போது திறந்துள்ளது' : 'Open Now')}</span>
                      </span>
                      <span className="food-view-menu-pill">
                        <span>{lang === 'ta' ? 'மெனு பார்க்க' : 'View Menu'}</span>
                        <ChevronRight size={14} aria-hidden="true" />
                      </span>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* ── Bottom Trust Strip ── */}
        <section className="food-craving-banner" aria-label="Quickora delivery guarantee">
          <div className="food-craving-top-row">
            <div>
              <span className="food-craving-tag">Quickora Speed Network</span>
              <h3 className="food-craving-heading">
                {lang === 'ta' ? 'சூடான உணவு, நேரடி டெலிவரி!' : 'Hot meals packed & delivered fast'}
              </h3>
            </div>
            <div className="food-craving-actions-row">
              <button
                type="button"
                className="food-explore-midnight-btn"
                onClick={() => {
                  setSelectedCategory('all');
                  setVegOnly(false);
                  setActiveMetaFilter('all');
                  setSearchQuery('');
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
              >
                {lang === 'ta' ? 'மேலே செல்ல' : 'Back to Top'}
              </button>
            </div>
          </div>

          <div className="food-craving-checks-row">
            <div className="food-craving-check-item">
              <ShieldCheck size={16} className="text-[#9E00B5]" aria-hidden="true" />
              <span>Spill-Proof Insulated Bags</span>
            </div>
            <div className="food-craving-check-item">
              <Radio size={16} className="text-[#9E00B5]" aria-hidden="true" />
              <span>Live Rider Tracking</span>
            </div>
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
            <span>CART</span>
            <span>•</span>
            <span className="food-hud-price">₹{cartSubtotal.toFixed(0)}</span>
            <span>•</span>
            <span className="truncate max-w-[120px]">{cartStoreName}</span>
          </div>
          <ChevronRight size={18} className="text-[#AEF500]" aria-hidden="true" />
        </aside>
      )}
    </div>
  );
};
