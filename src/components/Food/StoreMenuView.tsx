import React, { useState, useEffect, useMemo } from 'react';
import { Store, CatalogItem } from '../../types';
import { CatalogService, extractPackSize } from '../../services/catalogService';
import { OfferService, OfferItem } from '../../services/offerService';
import { useLanguage } from '../../context/LanguageContext';
import { useCart } from '../../context/CartContext';
import { useWishlist } from '../../context/WishlistContext';
import {
  ArrowLeft,
  Star,
  Clock,
  Heart,
  Plus,
  Minus,
  ShoppingBag,
  TrendingUp,
  Percent,
  RotateCcw,
  Utensils,
  Check,
  Tag,
  Search,
  X,
  LayoutGrid,
  List
} from 'lucide-react';
import { DishDetailsModal } from '../DishDetailsModal';

function getGroceryCategoryEmoji(catName: string): string {
  const lower = catName.toLowerCase();
  if (lower.includes('veg') || lower.includes('green')) return '🥦';
  if (lower.includes('fruit')) return '🍎';
  if (lower.includes('dairy') || lower.includes('milk') || lower.includes('curd') || lower.includes('paneer')) return '🥛';
  if (lower.includes('rice') || lower.includes('grain') || lower.includes('staple') || lower.includes('atta') || lower.includes('flour')) return '🌾';
  if (lower.includes('pulse') || lower.includes('dal')) return '🫘';
  if (lower.includes('oil') || lower.includes('ghee') || lower.includes('masala') || lower.includes('spice')) return '🫙';
  if (lower.includes('snack') || lower.includes('munch') || lower.includes('biscuit') || lower.includes('bakery')) return '🍿';
  if (lower.includes('drink') || lower.includes('beverage') || lower.includes('juice') || lower.includes('tea') || lower.includes('coffee')) return '🧃';
  return '🛒';
}

interface StoreMenuViewProps {
  store: Store;
  onBack: () => void;
}

export const StoreMenuView: React.FC<StoreMenuViewProps> = ({ store, onBack }) => {
  const { lang } = useLanguage();
  const {
    items: cartItems,
    addItem,
    updateQuantity,
    setIsOpen,
    appliedCoupon,
    stagedCoupon,
    stageCoupon,
    discount,
  } = useCart();
  const { isStoreInWishlist, toggleStoreWishlist, isInWishlist, toggleWishlist } = useWishlist();

  const [groceryCols, setGroceryCols] = useState<2 | 3>(() => {
    try {
      return localStorage.getItem('quickora_menu_grid_cols') === '3' ? 3 : 2;
    } catch {
      return 2;
    }
  });
  const [foodLayoutMode, setFoodLayoutMode] = useState<'list' | 2 | 3>(() => {
    try {
      const saved = localStorage.getItem('quickora_food_layout_mode');
      if (saved === '2') return 2;
      if (saved === '3') return 3;
      return 'list';
    } catch {
      return 'list';
    }
  });

  const handleSelectGroceryCols = (cols: 2 | 3) => {
    setGroceryCols(cols);
    try {
      localStorage.setItem('quickora_menu_grid_cols', String(cols));
    } catch {
      // ignore storage quota error
    }
  };

  const handleSelectFoodLayout = (mode: 'list' | 2 | 3) => {
    setFoodLayoutMode(mode);
    try {
      localStorage.setItem('quickora_food_layout_mode', String(mode));
    } catch {
      // ignore storage quota error
    }
  };

  const [dishes, setDishes] = useState<CatalogItem[]>(() =>
    CatalogService.getCachedItems(store.id)
  );
  const [loading, setLoading] = useState<boolean>(
    () => CatalogService.getCachedItems(store.id).length === 0
  );
  const [error, setError] = useState<string | null>(null);
  const [storeUnavailable, setStoreUnavailable] = useState<boolean>(store.is_active === false || store.isActive === false);
  const [storePromo, setStorePromo] = useState<OfferItem | null>(null);
  const [promoFeedback, setPromoFeedback] = useState<string | null>(null);

  const [activeCategory, setActiveCategory] = useState<string>('all');
  const [vegOnly, setVegOnly] = useState<boolean>(false);
  const [menuSearchQuery, setMenuSearchQuery] = useState<string>('');
  const [debouncedMenuSearch, setDebouncedMenuSearch] = useState<string>('');
  const [selectedDish, setSelectedDish] = useState<CatalogItem | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedMenuSearch(menuSearchQuery);
    }, 200);
    return () => clearTimeout(timer);
  }, [menuSearchQuery]);

  const isFavoriteStore = isStoreInWishlist(store.id);

  // Resolve store-specific promotion if available
  useEffect(() => {
    let mounted = true;
    const domain = store.category === 'grocery' ? 'grocery' : 'food';
    const cachedOffers = OfferService.getCachedOffers(domain);
    if (cachedOffers.length > 0) {
      const matched = cachedOffers.find(o => o.storeId === store.id) || cachedOffers.find(o => !o.storeId) || null;
      setStorePromo(matched);
    }
    OfferService.getActiveOffers(domain).then(offers => {
      if (!mounted) return;
      const matched = offers.find(o => o.storeId === store.id) || offers.find(o => !o.storeId) || null;
      setStorePromo(matched);
    });
    return () => {
      mounted = false;
    };
  }, [store.id, store.category]);

  // Extract coupon code strictly from storePromo or store.offers (no hardcoded promo code fallback)
  const promoCode = useMemo(() => {
    if (storePromo?.code) return storePromo.code;
    const rawOffer = store.offers?.[0] || '';
    const match = rawOffer.match(/Code:\s*([A-Z0-9_-]+)/i);
    return match?.[1] ? match[1].toUpperCase() : null;
  }, [storePromo, store.offers]);

  // Only treat appliedCoupon as belonging to this store if it is platform-wide or matches store.id
  const storeApplicableCoupon = useMemo(() => {
    if (!appliedCoupon) return null;
    if (appliedCoupon.store_id && appliedCoupon.store_id !== store.id) return null;
    return appliedCoupon;
  }, [appliedCoupon, store.id]);

  const isPromoApplied = Boolean(storeApplicableCoupon);
  const isPromoStaged = !isPromoApplied && Boolean(promoCode) && stagedCoupon === promoCode;

  const handleActivateStorePromo = async () => {
    if (!promoCode) return;
    const res = await stageCoupon(promoCode, store.id);
    if (res.success && !res.staged) {
      setPromoFeedback(
        lang === 'ta'
          ? `கூப்பன் '${promoCode}' பயன்படுத்தப்பட்டது!`
          : `Coupon '${promoCode}' applied to your cart!`
      );
    } else if (res.staged) {
      setPromoFeedback(
        res.message
          ? `${promoCode} activated! ${res.message}`
          : lang === 'ta'
          ? `கூப்பன் '${promoCode}' தயாராக உள்ளது! பொருட்களைச் சேர்க்கவும்.`
          : `Coupon '${promoCode}' activated! Add items to unlock discount.`
      );
    } else {
      setPromoFeedback(res.message || `Coupon '${promoCode}' cannot be applied right now.`);
    }
    setTimeout(() => setPromoFeedback(null), 3200);
  };

  // Fetch live catalog items strictly for this store & confirm store remains active
  const loadStoreItems = React.useCallback(async (forceFresh = false) => {
    const cachedForStore = forceFresh ? [] : CatalogService.getCachedItems(store.id);
    if (cachedForStore.length === 0) {
      setLoading(true);
    } else {
      setDishes(cachedForStore);
      setLoading(false);
    }
    setError(null);
    try {
      const [liveStore, items] = await Promise.all([
        CatalogService.fetchStoreDetails(store.id),
        CatalogService.fetchLiveItems(store.id, undefined, forceFresh),
      ]);
      if (!liveStore || liveStore.is_active === false) {
        setStoreUnavailable(true);
        setDishes([]);
        return;
      }
      setStoreUnavailable(false);
      setDishes(items || []);
    } catch (err) {
      console.error('[StoreMenuView] Error loading menu items:', err);
      if (cachedForStore.length === 0) {
        setError('Unable to load menu right now.');
        setDishes([]);
      }
    } finally {
      setLoading(false);
    }
  }, [store.id]);

  useEffect(() => {
    void loadStoreItems(false);
  }, [loadStoreItems]);

  // Periodically verify live store activation status while customer browses menu
  useEffect(() => {
    const interval = window.setInterval(() => {
      void CatalogService.fetchStoreDetails(store.id).then((live) => {
        if (!live || live.is_active !== true) {
          setStoreUnavailable(true);
          setDishes([]);
        }
      });
    }, 10000);
    return () => window.clearInterval(interval);
  }, [store.id]);

  useEffect(() => {
    const onCatalogSync = (event: Event) => {
      const detail = (event as CustomEvent)?.detail;
      if (!detail?.storeId || detail.storeId === store.id) {
        if (detail?.storeId === store.id && detail?.isActive === false) {
          setStoreUnavailable(true);
          setDishes([]);
          return;
        }
        void loadStoreItems(true);
      }
    };
    window.addEventListener('quickora:catalog-sync', onCatalogSync);
    return () => window.removeEventListener('quickora:catalog-sync', onCatalogSync);
  }, [loadStoreItems, store.id]);

  // Group dishes by category & preserve category icon metadata
  const categoriesList = useMemo(() => {
    const set = new Set<string>();
    dishes.forEach(d => {
      if (d.category) set.add(d.category);
    });
    return Array.from(set);
  }, [dishes]);

  const categoryIconMap = useMemo(() => {
    const map: Record<string, string | null> = {};
    dishes.forEach(d => {
      if (d.category && d.categoryIcon && !map[d.category]) {
        map[d.category] = d.categoryIcon;
      }
    });
    return map;
  }, [dishes]);

  const filteredDishes = useMemo(() => {
    const q = debouncedMenuSearch.trim().toLowerCase();
    return dishes.filter(dish => {
      const matchCat = activeCategory === 'all' || dish.category?.toLowerCase() === activeCategory.toLowerCase();
      const matchVeg = !vegOnly || dish.isVeg;
      const matchSearch =
        !q ||
        dish.name.toLowerCase().includes(q) ||
        Boolean(dish.nameTa && dish.nameTa.toLowerCase().includes(q)) ||
        Boolean(dish.description && dish.description.toLowerCase().includes(q)) ||
        Boolean(dish.category && dish.category.toLowerCase().includes(q));
      return matchCat && matchVeg && matchSearch;
    });
  }, [dishes, activeCategory, vegOnly, debouncedMenuSearch]);

  const groupedDishes = useMemo(() => {
    const map: Record<string, CatalogItem[]> = {};
    filteredDishes.forEach(d => {
      const cat = d.category || 'Specialties';
      if (!map[cat]) map[cat] = [];
      map[cat].push(d);
    });
    return map;
  }, [filteredDishes]);

  const getItemQuantity = (dishId: string) => {
    const item = cartItems.find(i => i.item.id === dishId);
    return item ? item.quantity : 0;
  };

  // Cart summary
  const totalItemsInCart = cartItems.reduce((acc, cur) => acc + cur.quantity, 0);
  const cartSubtotal = cartItems.reduce((acc, cur) => acc + cur.item.price * cur.quantity, 0);

  // Block access and prevent ordering if store has been deactivated (`is_active = false`)
  if (storeUnavailable) {
    return (
      <div className="food-store-unavailable-page" style={{ minHeight: '72vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px' }}>
        <div style={{ maxWidth: '420px', width: '100%', background: '#FFFFFF', borderRadius: '20px', padding: '28px 24px', textAlign: 'center', boxShadow: '0 10px 30px rgba(17, 24, 39, 0.08)', border: '1px solid #F3F4F6' }}>
          <div style={{ width: '56px', height: '56px', borderRadius: '9999px', background: '#FEF2F2', color: '#DC2626', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', marginBottom: '14px', fontSize: '24px' }}>
            🔒
          </div>
          <h2 style={{ margin: '0 0 8px', fontSize: '19px', fontWeight: 800, color: '#111827' }}>
            {lang === 'ta' ? 'கடை தற்போது கிடைக்கவில்லை' : 'Store Currently Unavailable'}
          </h2>
          <p style={{ margin: '0 0 20px', fontSize: '14px', lineHeight: 1.5, color: '#6B7280' }}>
            {lang === 'ta'
              ? `${store.nameTa || store.name} தற்போது செயலற்ற நிலையில் உள்ளது. புதிய ஆர்டர்கள் ஏற்கப்படவில்லை.`
              : `${store.name} is currently inactive and not accepting new orders right now.`}
          </p>
          <button
            type="button"
            onClick={onBack}
            style={{ width: '100%', border: 'none', borderRadius: '14px', padding: '12px 18px', fontSize: '14px', fontWeight: 700, background: 'linear-gradient(135deg, #9E00B5 0%, #7C008E 100%)', color: '#FFFFFF', cursor: 'pointer' }}
          >
            {lang === 'ta' ? 'செயலில் உள்ள கடைகளுக்குத் திரும்பு' : 'Browse Active Stores'}
          </button>
        </div>
      </div>
    );
  }

  // ─── DUAL-PANE GROCERY LAYOUT (matching Android [storeId].tsx domain === 'grocery') ───
  if (store.category === 'grocery') {
    const activeDishes = filteredDishes;

    return (
      <div className="grocery-discovery-page store-grocery-view">
        {/* Top Header matching Android ss.groceryHeader */}
        <header className="grocery-top-header">
          <div className="grocery-header-main-row">
            <button className="header-back-btn" onClick={onBack} aria-label="Go back">
              <ArrowLeft size={20} color="#111827" />
            </button>
            <div className="grocery-header-title-box">
              <h1 className="grocery-header-title">
                {lang === 'ta' && store.nameTa ? store.nameTa : store.name}
              </h1>
              <div className="grocery-header-meta">
                <Clock size={11} color="#6B7280" />
                <span className="grocery-meta-time">{store.deliveryTime || '15-20 mins'}</span>
                <span className="grocery-dot-sep">•</span>
                <span className="grocery-meta-addr">{store.address || 'Punjai Puliyampatti'}</span>
              </div>
            </div>
            <button
              className={`menu-floating-fav-btn ${isFavoriteStore ? 'active' : ''}`}
              onClick={() => toggleStoreWishlist(store.id)}
              aria-label="Bookmark store"
            >
              <Heart size={18} fill={isFavoriteStore ? '#EF4444' : 'none'} color={isFavoriteStore ? '#EF4444' : '#111827'} />
            </button>
          </div>

          {/* In-Store Product Search Bar */}
          <div className="grocery-store-search-bar">
            <Search size={16} color="#6B7280" style={{ flexShrink: 0 }} />
            <input
              type="text"
              className="grocery-store-search-input"
              value={menuSearchQuery}
              onChange={e => setMenuSearchQuery(e.target.value)}
              placeholder={
                lang === 'ta'
                  ? `${store.nameTa || store.name}-இல் பொருட்களைத் தேடுங்கள்...`
                  : `Search products in ${store.name}...`
              }
            />
            {menuSearchQuery && (
              <button
                type="button"
                onClick={() => setMenuSearchQuery('')}
                aria-label="Clear search"
                style={{
                  border: 'none',
                  background: 'transparent',
                  padding: '4px',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                }}
              >
                <X size={15} color="#6B7280" />
              </button>
            )}
          </div>

          {/* Active Promotion Strip for Grocery Store */}
          {(storePromo || stagedCoupon || storeApplicableCoupon || (store.offers && store.offers.length > 0)) && (
            <div
              className="menu-offer-strip"
              style={{
                margin: '10px 16px 4px',
                cursor: promoCode ? 'pointer' : 'default',
                justifyContent: 'space-between',
              }}
              onClick={promoCode ? handleActivateStorePromo : undefined}
              role={promoCode ? 'button' : undefined}
              tabIndex={promoCode ? 0 : undefined}
              onKeyDown={e => promoCode && e.key === 'Enter' && handleActivateStorePromo()}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                <Tag size={14} color="#9E00B5" />
                <span className="menu-offer-strip-txt" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {storeApplicableCoupon
                    ? `🎉 ${storeApplicableCoupon.code} Applied${discount > 0 ? ` • Saving ₹${discount}` : ''}`
                    : stagedCoupon
                    ? `✨ ${stagedCoupon} Activated — ${
                        storePromo?.minOrderAmount && cartSubtotal < storePromo.minOrderAmount
                          ? `Add ₹${Math.max(0, storePromo.minOrderAmount - cartSubtotal)} more to unlock!`
                          : 'Add items to apply'
                      }`
                    : storePromo
                    ? `${storePromo.discountTxt}${storePromo.code ? ` • Code: ${storePromo.code}` : ''}`
                    : store.offers?.[0]}
                </span>
              </div>
              {promoCode && (
                <span
                  style={{
                    fontSize: '11px',
                    fontWeight: 800,
                    padding: '3px 10px',
                    borderRadius: '9999px',
                    background: isPromoApplied || isPromoStaged ? '#16A34A' : '#9E00B5',
                    color: '#FFFFFF',
                    flexShrink: 0,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                  }}
                >
                  {isPromoApplied ? (
                    <>
                      <Check size={12} /> APPLIED
                    </>
                  ) : isPromoStaged ? (
                    <>
                      <Check size={12} /> ACTIVE
                    </>
                  ) : (
                    'APPLY'
                  )}
                </span>
              )}
            </div>
          )}
          {promoFeedback && (
            <div
              style={{
                margin: '4px 16px 6px',
                padding: '6px 12px',
                borderRadius: '8px',
                background: '#ECFDF5',
                color: '#065F46',
                fontSize: '12px',
                fontWeight: 600,
              }}
            >
              {promoFeedback}
            </div>
          )}
        </header>

        {/* Dual-Pane Layout */}
        <div className="grocery-dual-pane-main">
          {/* Left Sidebar */}
          <aside className="grocery-left-sidebar">
            <button
              className={`grocery-sidebar-item ${activeCategory === 'all' ? 'active' : ''}`}
              onClick={() => setActiveCategory('all')}
            >
              <div className={`grocery-sidebar-icon-wrap ${activeCategory === 'all' ? 'active' : ''}`}>
                <span className="sidebar-cat-emoji">✨</span>
              </div>
              <span className={`grocery-sidebar-name ${activeCategory === 'all' ? 'active' : ''}`}>
                All
              </span>
            </button>

            {categoriesList.map(cat => {
              const isActive = activeCategory.toLowerCase() === cat.toLowerCase();
              const catIcon = categoryIconMap[cat];
              const isHttpIcon = Boolean(catIcon && /^https?:\/\//i.test(catIcon));
              return (
                <button
                  key={cat}
                  className={`grocery-sidebar-item ${isActive ? 'active' : ''}`}
                  onClick={() => setActiveCategory(cat)}
                >
                  <div className={`grocery-sidebar-icon-wrap ${isActive ? 'active' : ''}`}>
                    {isHttpIcon ? (
                      <img
                        src={catIcon!}
                        alt={cat}
                        style={{ width: 24, height: 24, borderRadius: 6, objectFit: 'cover' }}
                        loading="lazy"
                      />
                    ) : (
                      <span className="sidebar-cat-emoji">
                        {catIcon || getGroceryCategoryEmoji(cat)}
                      </span>
                    )}
                  </div>
                  <span className={`grocery-sidebar-name ${isActive ? 'active' : ''}`}>
                    {cat}
                  </span>
                </button>
              );
            })}
          </aside>

          {/* Right Content */}
          <main className="grocery-right-content">
            <div className="grocery-content-header-row">
              <h2 className="grocery-content-title">
                {activeCategory === 'all' ? 'All Items' : activeCategory}
              </h2>
              <div className="grocery-content-header-actions">
                <div className="menu-density-controls" role="group" aria-label="Grid layout density">
                  <button
                    type="button"
                    className={`menu-density-btn ${groceryCols === 2 ? 'active' : ''}`}
                    onClick={() => handleSelectGroceryCols(2)}
                    aria-pressed={groceryCols === 2}
                    title="Larger 2 columns per row"
                  >
                    <LayoutGrid size={12} />
                    <span>2 Col</span>
                  </button>
                  <button
                    type="button"
                    className={`menu-density-btn ${groceryCols === 3 ? 'active' : ''}`}
                    onClick={() => handleSelectGroceryCols(3)}
                    aria-pressed={groceryCols === 3}
                    title="Compact 3 columns per row"
                  >
                    <LayoutGrid size={12} />
                    <span>3 Col</span>
                  </button>
                </div>
                <span className="grocery-items-count-badge">
                  {loading && dishes.length === 0 ? 'Loading...' : `${activeDishes.length} items`}
                </span>
              </div>
            </div>

            {loading && dishes.length === 0 ? (
              <div className={`grocery-two-col-grid ${groceryCols === 3 ? 'cols-3' : 'cols-2'}`}>
                {Array.from({ length: groceryCols === 3 ? 6 : 4 }).map((_, idx) => (
                  <div key={idx} className="grocery-grid-card animate-pulse" aria-hidden="true">
                    <div className="grocery-grid-img-wrap bg-gray-200" />
                    <div className="grocery-grid-body">
                      <div className="h-3.5 bg-gray-200 rounded w-5/6 mb-2" />
                      <div className="h-3 bg-gray-200 rounded w-1/2 mb-3" />
                      <div className="flex justify-between items-center mt-2">
                        <div className="h-4 bg-gray-200 rounded w-12" />
                        <div className="h-7 bg-gray-200 rounded w-14" />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : activeDishes.length === 0 ? (
              <div className="grocery-empty-content">
                <ShoppingBag size={48} color="#9CA3AF" />
                <p className="empty-title">
                  {menuSearchQuery
                    ? `No items matching "${menuSearchQuery}"`
                    : 'No items in this category.'}
                </p>
              </div>
            ) : (
              <div className={`grocery-two-col-grid ${groceryCols === 3 ? 'cols-3' : 'cols-2'}`}>
                {activeDishes.map(dish => {
                  const qty = getItemQuantity(dish.id);
                  const packSize = extractPackSize(dish.unit, dish.name, dish.description);

                  return (
                    <div
                      key={dish.id}
                      className="grocery-grid-card"
                      onClick={() => setSelectedDish(dish)}
                    >
                      {dish.isVeg !== null && (
                        <div className={`grocery-card-veg-badge ${dish.isVeg ? 'veg' : 'non-veg'}`}>
                          <span className="veg-dot-inner" />
                        </div>
                      )}

                      <div className="grocery-grid-img-wrap" style={{ position: 'relative' }}>
                        <img
                          src={dish.imageUrl || 'https://images.unsplash.com/photo-1592924357228-91a4daadcfea?w=500&auto=format&fit=crop&q=80'}
                          alt={dish.name}
                          className="grocery-grid-img"
                          loading="lazy"
                          decoding="async"
                        />
                        <button
                          type="button"
                          onClick={e => {
                            e.stopPropagation();
                            toggleWishlist(dish.id);
                          }}
                          aria-label={isInWishlist(dish.id) ? 'Remove from wishlist' : 'Add to wishlist'}
                          style={{
                            position: 'absolute',
                            top: '6px',
                            right: '6px',
                            width: '28px',
                            height: '28px',
                            borderRadius: '9999px',
                            border: 'none',
                            background: 'rgba(255, 255, 255, 0.92)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            cursor: 'pointer',
                            boxShadow: '0 2px 6px rgba(0, 0, 0, 0.12)',
                          }}
                        >
                          <Heart
                            size={14}
                            fill={isInWishlist(dish.id) ? '#EF4444' : 'none'}
                            color={isInWishlist(dish.id) ? '#EF4444' : '#6B7280'}
                          />
                        </button>
                      </div>

                      <div className="grocery-grid-body">
                        <h4 className="grocery-grid-name" title={dish.name}>
                          {lang === 'ta' && dish.nameTa ? dish.nameTa : dish.name}
                        </h4>

                        <span className="grocery-grid-weight">
                          {packSize}
                        </span>

                        <div className="grocery-grid-row" onClick={e => e.stopPropagation()}>
                          <div className="grocery-grid-price-box">
                            <span className="grocery-grid-price">₹{dish.price.toFixed(0)}</span>
                            {dish.originalPrice && (
                              <span className="grocery-grid-orig-price">₹{dish.originalPrice}</span>
                            )}
                          </div>

                          {qty === 0 ? (
                            <button
                              className="g-add-btn"
                              onClick={() =>
                                addItem(dish, store.name, 'grocery', {
                                  id: store.id,
                                  name: store.name,
                                  minOrder: store.minOrder,
                                  latitude: store.latitude,
                                  longitude: store.longitude,
                                  address: store.address,
                                })
                              }
                            >
                              ADD
                            </button>
                          ) : (
                            <div className="g-qty-stepper-row">
                              <button
                                className="g-qty-btn"
                                onClick={() => updateQuantity(dish.id, -1)}
                                aria-label="Decrease"
                              >
                                <Minus size={14} color="#FFFFFF" />
                              </button>
                              <span className="g-qty-txt">{qty}</span>
                              <button
                                className="g-qty-btn"
                                onClick={() => updateQuantity(dish.id, 1)}
                                aria-label="Increase"
                              >
                                <Plus size={14} color="#FFFFFF" />
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </main>
        </div>

        {/* Floating Cart Pill (Quickora Brand Tokens) */}
        {totalItemsInCart > 0 && (
          <aside className="menu-floating-cart-pill-wrap">
            <div
              className="menu-floating-cart-pill"
              style={{
                backgroundColor: '#1B1B20',
                boxShadow: '0 8px 24px rgba(158, 0, 181, 0.35)',
                border: '1px solid rgba(255, 255, 255, 0.15)',
              }}
              onClick={() => setIsOpen(true)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setIsOpen(true);
                }
              }}
              role="button"
              tabIndex={0}
            >
              <div className="cart-pill-left">
                <span
                  className="cart-pill-items-count"
                  style={{
                    backgroundColor: '#AEF500',
                    color: '#131F00',
                    fontWeight: 800,
                  }}
                >
                  {totalItemsInCart} {totalItemsInCart > 1 ? 'ITEMS' : 'ITEM'}
                </span>
                <span className="cart-pill-total-amount" style={{ color: '#FFFFFF' }}>
                  ₹{cartSubtotal.toFixed(0)}
                </span>
              </div>

              <div className="cart-pill-right">
                <span className="cart-pill-action-text" style={{ color: '#AEF500' }}>
                  View Cart
                </span>
                <ShoppingBag size={18} color="#AEF500" />
              </div>
            </div>
          </aside>
        )}

        {/* Dish Details Modal */}
        {selectedDish && (
          <DishDetailsModal
            item={selectedDish}
            currentQuantity={getItemQuantity(selectedDish.id)}
            onClose={() => setSelectedDish(null)}
            onAddToCart={(it, qty) => {
              const current = getItemQuantity(it.id);
              if (current === 0) {
                addItem(
                  it,
                  store.name,
                  'grocery',
                  {
                    id: store.id,
                    name: store.name,
                    minOrder: store.minOrder,
                    latitude: store.latitude,
                    longitude: store.longitude,
                    address: store.address,
                  },
                  qty
                );
              } else {
                updateQuantity(it.id, qty - current);
              }
            }}
          />
        )}
      </div>
    );
  }

  // ─── FOOD & RESTAURANT LAYOUT (PARALLAX ZOMATO STYLE) ───
  return (
    <div className="store-menu-container">
      {/* Floating Back and Action Header matching Android */}
      <div className="menu-floating-header">
        <button
          className="menu-floating-back-btn"
          onClick={onBack}
          aria-label="Back to restaurants"
        >
          <ArrowLeft size={20} color="#111827" />
        </button>

        <button
          className={`menu-floating-fav-btn ${isFavoriteStore ? 'active' : ''}`}
          onClick={() => toggleStoreWishlist(store.id)}
          aria-label="Bookmark restaurant"
        >
          <Heart size={18} fill={isFavoriteStore ? '#EF4444' : 'none'} color={isFavoriteStore ? '#EF4444' : '#111827'} />
        </button>
      </div>

      {/* Parallax Cover Header matching Android */}
      <div className="menu-parallax-header">
        <img
          src={store.bannerUrl || store.imageUrl}
          alt={store.name}
          className="menu-parallax-img"
        />
        <div className="menu-parallax-overlay" />
      </div>

      {/* Restaurant Info Card matching Android */}
      <div className="menu-info-card-wrapper">
        <div className="menu-info-card">
          <h1 className="menu-res-name">
            {lang === 'ta' && store.nameTa ? store.nameTa : store.name}
          </h1>
          <p className="menu-res-desc">
            {lang === 'ta' && store.cuisineTa ? store.cuisineTa : store.cuisine}
          </p>

          <div className="menu-res-meta-row">
            <div className="menu-rating-badge">
              <Star size={13} fill="#FFFFFF" color="#FFFFFF" />
              <span className="menu-rating-txt">{Number(store.rating || 4.8).toFixed(1)}</span>
            </div>

            <div className="menu-time-badge">
              <Clock size={13} color="#6B7280" />
              <span className="menu-time-txt">{store.deliveryTime || `${store.deliveryTimeMins || 20} mins`}</span>
            </div>

            {store.distanceKm != null && (
              <div className="menu-time-badge">
                <span className="menu-time-txt">{store.distanceKm} km</span>
              </div>
            )}

            {store.isPureVeg && (
              <div className="menu-pureveg-badge">
                <span className="veg-dot-inner" /> Pure Veg
              </div>
            )}
          </div>

          {/* Active Promo / Offer Strip Banner (Interactive — rendered only when live offer exists) */}
          {(storePromo || stagedCoupon || storeApplicableCoupon || (store.offers && store.offers.length > 0)) && (
          <div
            className="menu-offer-strip"
            style={{ cursor: promoCode ? 'pointer' : 'default', justifyContent: 'space-between' }}
            onClick={handleActivateStorePromo}
            role={promoCode ? 'button' : undefined}
            tabIndex={promoCode ? 0 : undefined}
            onKeyDown={e => promoCode && e.key === 'Enter' && handleActivateStorePromo()}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
              <Percent size={14} color="#9E00B5" />
              <span className="menu-offer-strip-txt">
                {storeApplicableCoupon
                  ? `🎉 ${storeApplicableCoupon.code} Applied${discount > 0 ? ` • Saving ₹${discount}!` : ` • Min order ₹${storeApplicableCoupon.min_order_amount || 0}`}`
                  : stagedCoupon
                  ? `✨ ${stagedCoupon} Activated${
                      storePromo?.minOrderAmount && cartSubtotal < storePromo.minOrderAmount
                        ? ` — Add ₹${Math.max(0, storePromo.minOrderAmount - cartSubtotal)} more to unlock!`
                        : ' — Auto-applies on cart!'
                    }`
                  : storePromo
                  ? `${storePromo.discountTxt} — ${storePromo.subtitle}${storePromo.code ? ` • Code: ${storePromo.code}` : ''}`
                  : store.offers?.[0]}
              </span>
            </div>
            {promoCode && (
              <span
                style={{
                  fontSize: '11px',
                  fontWeight: 800,
                  padding: '3px 10px',
                  borderRadius: '9999px',
                  background: isPromoApplied || isPromoStaged ? '#16A34A' : '#9E00B5',
                  color: '#FFFFFF',
                  flexShrink: 0,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                }}
              >
                {isPromoApplied ? (
                  <>
                    <Check size={12} /> APPLIED
                  </>
                ) : isPromoStaged ? (
                  <>
                    <Check size={12} /> ACTIVE
                  </>
                ) : (
                  'APPLY'
                )}
              </span>
            )}
          </div>
          )}
          {promoFeedback && (
            <div
              style={{
                marginTop: '8px',
                padding: '6px 12px',
                borderRadius: '8px',
                background: '#ECFDF5',
                color: '#065F46',
                fontSize: '12px',
                fontWeight: 600,
              }}
            >
              {promoFeedback}
            </div>
          )}
        </div>
      </div>

      {/* Category Navigation Strip with Veg Only Toggle matching Android */}
      <div className="menu-filter-nav-strip">
        <div className="menu-category-pills-scroll">
          <button
            className={`menu-cat-pill ${activeCategory === 'all' ? 'active' : ''}`}
            onClick={() => setActiveCategory('all')}
          >
            <span>All Items</span>
          </button>
          {categoriesList.map(cat => (
            <button
              key={cat}
              className={`menu-cat-pill ${activeCategory.toLowerCase() === cat.toLowerCase() ? 'active' : ''}`}
              onClick={() => setActiveCategory(cat)}
            >
              <span>{cat}</span>
            </button>
          ))}
        </div>

        {/* Veg Only Toggle + Grid Layout Density Switcher */}
        <div className="flex items-center gap-2 flex-shrink-0">
          <div className="menu-density-controls" role="group" aria-label="Dish view layout">
            <button
              type="button"
              className={`menu-density-btn ${foodLayoutMode === 'list' ? 'active' : ''}`}
              onClick={() => handleSelectFoodLayout('list')}
              aria-pressed={foodLayoutMode === 'list'}
              title="Detailed list view"
            >
              <List size={12} />
              <span>List</span>
            </button>
            <button
              type="button"
              className={`menu-density-btn ${foodLayoutMode === 2 ? 'active' : ''}`}
              onClick={() => handleSelectFoodLayout(2)}
              aria-pressed={foodLayoutMode === 2}
              title="2 columns big cards"
            >
              <LayoutGrid size={12} />
              <span>2 Col</span>
            </button>
            <button
              type="button"
              className={`menu-density-btn ${foodLayoutMode === 3 ? 'active' : ''}`}
              onClick={() => handleSelectFoodLayout(3)}
              aria-pressed={foodLayoutMode === 3}
              title="3 columns compact grid"
            >
              <LayoutGrid size={12} />
              <span>3 Col</span>
            </button>
          </div>

          <label className="menu-veg-toggle-btn">
            <input
              type="checkbox"
              checked={vegOnly}
              onChange={e => setVegOnly(e.target.checked)}
            />
            <span className={`veg-toggle-box ${vegOnly ? 'active' : ''}`}>
              <span className="veg-dot-inner" />
            </span>
            <span className="veg-toggle-text">Veg Only</span>
          </label>
        </div>
      </div>

      {/* Menu Dishes Section */}
      <div className="menu-dishes-body">
        {loading && dishes.length === 0 ? (
          /* Dish Skeleton Loading */
          <div className="menu-skeletons-list">
            {[1, 2, 3].map(i => (
              <div key={i} className="dish-card-skeleton">
                <div className="dish-skeleton-info">
                  <div className="dish-skeleton-badge" />
                  <div className="dish-skeleton-title" />
                  <div className="dish-skeleton-price" />
                  <div className="dish-skeleton-desc" />
                </div>
                <div className="dish-skeleton-img" />
              </div>
            ))}
          </div>
        ) : error && dishes.length === 0 ? (
          /* Error State */
          <div className="menu-empty-state">
            <Utensils size={48} color="#9CA3AF" />
            <p className="empty-txt">{error}</p>
            <button className="empty-retry-btn" onClick={() => void loadStoreItems(true)}>
              <RotateCcw size={16} />
              <span>Try Again</span>
            </button>
          </div>
        ) : Object.keys(groupedDishes).length === 0 ? (
          /* Empty State */
          <div className="menu-empty-state">
            <Utensils size={48} color="#9CA3AF" />
            <p className="empty-txt">No items match your filter.</p>
            <button className="empty-retry-btn" onClick={() => { setActiveCategory('all'); setVegOnly(false); }}>
              <span>Show All Dishes</span>
            </button>
          </div>
        ) : (
          /* Grouped Categories and Dishes */
          Object.entries(groupedDishes).map(([catTitle, catDishes]) => (
            <section key={catTitle} className="menu-category-section">
              <h2 className="menu-category-title">{catTitle}</h2>

              <div
                className={`menu-dishes-list ${
                  foodLayoutMode === 2
                    ? 'menu-grid-cols-2'
                    : foodLayoutMode === 3
                    ? 'menu-grid-cols-3'
                    : ''
                }`}
              >
                {catDishes.map(dish => {
                  const qty = getItemQuantity(dish.id);
                  const isFav = isInWishlist(dish.id);
                  const dishName = lang === 'ta' && dish.nameTa ? dish.nameTa : dish.name;
                  const dishImg =
                    dish.imageUrl ||
                    'https://images.unsplash.com/photo-1563379091339-03b21ab4a4f8?w=500&auto=format&fit=crop&q=80';
                  const storeCartInfo = {
                    id: store.id,
                    name: store.name,
                    minOrder: store.minOrder,
                    latitude: store.latitude,
                    longitude: store.longitude,
                    address: store.address,
                  };

                  if (foodLayoutMode !== 'list') {
                    return (
                      <article
                        key={dish.id}
                        className="dish-card-item dish-grid-mode"
                        onClick={() => setSelectedDish(dish)}
                      >
                        <div className="dish-grid-img-top" style={{ position: 'relative' }}>
                          <img src={dishImg} alt={dish.name} loading="lazy" />
                          <span className={`dish-veg-box dish-grid-veg-overlay ${dish.isVeg ? 'veg' : 'non-veg'}`}>
                            <span className="dish-veg-dot" />
                          </span>
                          <button
                            type="button"
                            onClick={e => {
                              e.stopPropagation();
                              toggleWishlist(dish.id);
                            }}
                            aria-label={isFav ? 'Remove from wishlist' : 'Add to wishlist'}
                            style={{
                              position: 'absolute',
                              top: '8px',
                              right: '8px',
                              width: '28px',
                              height: '28px',
                              borderRadius: '9999px',
                              border: 'none',
                              background: 'rgba(255, 255, 255, 0.92)',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              cursor: 'pointer',
                              boxShadow: '0 2px 6px rgba(0, 0, 0, 0.12)',
                            }}
                          >
                            <Heart
                              size={14}
                              fill={isFav ? '#EF4444' : 'none'}
                              color={isFav ? '#EF4444' : '#6B7280'}
                            />
                          </button>
                        </div>
                        <div className="dish-grid-body">
                          <h3 className="dish-grid-title">{dishName}</h3>
                          <div className="dish-grid-footer" onClick={e => e.stopPropagation()}>
                            <div className="dish-grid-price-wrap">
                              <span className="dish-grid-price">₹{dish.price}</span>
                              {dish.originalPrice && (
                                <span className="dish-original-price">₹{dish.originalPrice}</span>
                              )}
                            </div>
                            {qty === 0 ? (
                              <button
                                type="button"
                                className="dish-grid-add-btn"
                                onClick={() => addItem(dish, store.name, 'food', storeCartInfo)}
                              >
                                ADD
                              </button>
                            ) : (
                              <div className="dish-grid-qty-row">
                                <button
                                  type="button"
                                  onClick={() => updateQuantity(dish.id, -1)}
                                  aria-label="Decrease quantity"
                                >
                                  -
                                </button>
                                <span>{qty}</span>
                                <button
                                  type="button"
                                  onClick={() => updateQuantity(dish.id, 1)}
                                  aria-label="Increase quantity"
                                >
                                  +
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      </article>
                    );
                  }

                  return (
                    <article
                      key={dish.id}
                      className="dish-card-item"
                      onClick={() => setSelectedDish(dish)}
                    >
                      {/* Left: Dish Information */}
                      <div className="dish-info-column">
                        <div className="dish-veg-badge-wrap">
                          <span className={`dish-veg-box ${dish.isVeg ? 'veg' : 'non-veg'}`}>
                            <span className="dish-veg-dot" />
                          </span>
                          {dish.orderCount != null && dish.orderCount >= 1000 && (
                            <span className="dish-bestseller-tag">BESTSELLER</span>
                          )}
                        </div>

                        <h3 className="dish-item-name">
                          {lang === 'ta' && dish.nameTa ? dish.nameTa : dish.name}
                        </h3>

                        <div className="dish-price-row">
                          <span className="dish-current-price">₹{dish.price}</span>
                          {dish.originalPrice && (
                            <span className="dish-original-price">₹{dish.originalPrice}</span>
                          )}
                        </div>

                        <div className="dish-meta-indicators">
                          <Star size={12} fill="#F59E0B" color="#F59E0B" />
                          <span className="dish-rating-val">{dish.rating?.toFixed(1) || '4.8'}</span>
                          <span className="dish-dot-sep">•</span>
                          <TrendingUp size={12} color="#9E00B5" />
                          <span className="dish-orders-val">{dish.orderCount ? `${dish.orderCount}+` : '500+'} orders</span>
                        </div>

                        {dish.description && (
                          <p className="dish-item-desc">{dish.description}</p>
                        )}
                      </div>

                      {/* Right: Dish Image and Add/Stepper */}
                      <div className="dish-action-column" onClick={e => e.stopPropagation()}>
                        <div className="dish-img-container">
                          <img
                            src={dish.imageUrl || 'https://images.unsplash.com/photo-1563379091339-03b21ab4a4f8?w=500&auto=format&fit=crop&q=80'}
                            alt={dish.name}
                            className="dish-img"
                            loading="lazy"
                            decoding="async"
                          />
                          <button
                            className={`dish-fav-icon-btn ${isFav ? 'active' : ''}`}
                            onClick={() => toggleWishlist(dish.id)}
                            aria-label="Wishlist dish"
                          >
                            <Heart size={14} fill={isFav ? '#EF4444' : 'none'} color={isFav ? '#EF4444' : '#9CA3AF'} />
                          </button>
                        </div>

                        <div className="dish-add-stepper-wrap">
                          {qty === 0 ? (
                            <button
                              className="dish-add-button"
                              onClick={() =>
                                addItem(dish, store.name, 'food', {
                                  id: store.id,
                                  name: store.name,
                                  minOrder: store.minOrder,
                                  latitude: store.latitude,
                                  longitude: store.longitude,
                                  address: store.address,
                                })
                              }
                            >
                              ADD +
                            </button>
                          ) : (
                            <div className="dish-qty-stepper-row">
                              <button
                                className="dish-stepper-btn minus"
                                onClick={() => updateQuantity(dish.id, -1)}
                                aria-label="Decrease quantity"
                              >
                                <Minus size={14} />
                              </button>
                              <span className="dish-stepper-qty">{qty}</span>
                              <button
                                className="dish-stepper-btn plus"
                                onClick={() => updateQuantity(dish.id, 1)}
                                aria-label="Increase quantity"
                              >
                                <Plus size={14} />
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          ))
        )}
      </div>

      {/* Floating Zomato-style Cart Pill matching Android */}
      {totalItemsInCart > 0 && (
        <aside className="menu-floating-cart-pill-wrap">
          <div
            className="menu-floating-cart-pill"
            onClick={() => setIsOpen(true)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setIsOpen(true);
              }
            }}
            role="button"
            tabIndex={0}
          >
            <div className="cart-pill-left">
              <span className="cart-pill-items-count">
                {totalItemsInCart} {totalItemsInCart > 1 ? 'ITEMS' : 'ITEM'}
              </span>
              <span className="cart-pill-total-amount">₹{cartSubtotal.toFixed(0)}</span>
            </div>

            <div className="cart-pill-right">
              <span className="cart-pill-action-text">View Cart</span>
              <ShoppingBag size={18} color="#FFFFFF" />
            </div>
          </div>
        </aside>
      )}

      {/* Dish Details Modal */}
      {selectedDish && (
        <DishDetailsModal
          item={selectedDish}
          currentQuantity={getItemQuantity(selectedDish.id)}
          onClose={() => setSelectedDish(null)}
          onAddToCart={(it, qty) => {
            const current = getItemQuantity(it.id);
            if (current === 0) {
              addItem(
                it,
                store.name,
                'food',
                {
                  id: store.id,
                  name: store.name,
                  minOrder: store.minOrder,
                  latitude: store.latitude,
                  longitude: store.longitude,
                  address: store.address,
                },
                qty
              );
            } else {
              updateQuantity(it.id, qty - current);
            }
          }}
        />
      )}
    </div>
  );
};
