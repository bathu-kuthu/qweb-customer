import React, { useState, useEffect, useMemo } from 'react';
import { Store, CatalogItem } from '../../types';
import { CatalogService } from '../../services/catalogService';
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
  Tag
} from 'lucide-react';
import { DishDetailsModal } from '../DishDetailsModal';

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

  const [dishes, setDishes] = useState<CatalogItem[]>(() => CatalogService.getItemsByStore(store.id));
  const [loading, setLoading] = useState(() => CatalogService.getItemsByStore(store.id).length === 0);
  const [error, setError] = useState<string | null>(null);
  const [storePromo, setStorePromo] = useState<OfferItem | null>(null);
  const [promoFeedback, setPromoFeedback] = useState<string | null>(null);

  const [activeCategory, setActiveCategory] = useState<string>('all');
  const [vegOnly, setVegOnly] = useState<boolean>(false);
  const [selectedDish, setSelectedDish] = useState<CatalogItem | null>(null);

  const isFavoriteStore = isStoreInWishlist(store.id);

  // Resolve store-specific promotion if available
  useEffect(() => {
    let mounted = true;
    const domain = store.category === 'grocery' ? 'grocery' : 'food';
    OfferService.getActiveOffers(domain).then(offers => {
      if (!mounted) return;
      const matched = offers.find(o => o.storeId === store.id) || offers.find(o => !o.storeId) || null;
      setStorePromo(matched);
    });
    return () => {
      mounted = false;
    };
  }, [store.id, store.category]);

  // Extract coupon code from storePromo or store.offers
  const promoCode = useMemo(() => {
    if (storePromo?.code) return storePromo.code;
    const rawOffer = store.offers?.[0] || '';
    const match = rawOffer.match(/Code:\s*([A-Z0-9_-]+)/i);
    if (match?.[1]) return match[1].toUpperCase();
    return 'QUICKORA50';
  }, [storePromo, store.offers]);

  const isPromoApplied = appliedCoupon?.code === promoCode;
  const isPromoStaged = !isPromoApplied && stagedCoupon === promoCode;

  const handleActivateStorePromo = async () => {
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

  // Fetch real catalog items for this restaurant
  const loadStoreItems = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const items = await CatalogService.fetchLiveItems(store.id);
      if (items && items.length > 0) {
        setDishes(items);
      } else {
        // Fallback store items if none in DB
        const fallback = CatalogService.getItemsByStore(store.id);
        if (fallback.length > 0) {
          setDishes(fallback);
        } else if (store.category === 'grocery') {
          setDishes([
            {
              id: `${store.id}_rice_1`,
              storeId: store.id,
              storeName: store.name,
              name: `${store.name} Ponni Boiled Rice (5 kg)`,
              nameTa: 'பொன்னி அரிசி (5 கிலோ)',
              description: 'Aged premium slender grain South Indian Ponni boiled rice, soft and fluffy.',
              price: 320,
              originalPrice: 360,
              discountPercentage: 11,
              category: 'Rice & Grains',
              isVeg: true,
              unit: '5 kg Bag',
              rating: 4.8,
              orderCount: 650,
              imageUrl: 'https://images.unsplash.com/photo-1586201375761-83865001e31c?w=500&auto=format&fit=crop&q=80',
              isAvailable: true,
            },
            {
              id: `${store.id}_dal_1`,
              storeId: store.id,
              storeName: store.name,
              name: 'First Quality Toor Dal / முதல் தர துவரம் பருப்பு',
              nameTa: 'துவரம் பருப்பு',
              description: 'Clean unpolished protein-rich golden toor dal for everyday cooking.',
              price: 165,
              originalPrice: 185,
              discountPercentage: 10,
              category: 'Pulses & Dals',
              isVeg: true,
              unit: '1 kg',
              rating: 4.8,
              orderCount: 510,
              imageUrl: 'https://images.unsplash.com/photo-1585994192701-f1a505c817ea?w=500&auto=format&fit=crop&q=80',
              isAvailable: true,
            },
            {
              id: `${store.id}_oil_1`,
              storeId: store.id,
              storeName: store.name,
              name: 'Pure Cold-Pressed Gingelly (Sesame) Oil (1 L)',
              nameTa: 'மரச்செக்கு நல்லெண்ணெய்',
              description: 'Traditional wood-pressed sesame oil with authentic aroma and taste.',
              price: 290,
              originalPrice: 330,
              discountPercentage: 12,
              category: 'Oils & Ghee',
              isVeg: true,
              unit: '1 L Bottle',
              rating: 4.9,
              orderCount: 780,
              imageUrl: 'https://images.unsplash.com/photo-1474979266404-7eaacbcd87c5?w=500&auto=format&fit=crop&q=80',
              isAvailable: true,
            }
          ]);
        } else {
          setDishes([
            {
              id: `${store.id}_gravy_1`,
              storeId: store.id,
              storeName: store.name,
              name: `${store.name} Special Chettinad Gravy`,
              nameTa: 'செட்டிநாடு ஸ்பெஷல் கிரேவி',
              description: 'Traditional slow-simmered Chettinad curry roasted with freshly ground whole peppercorns and aromatic spices.',
              price: 280,
              originalPrice: 320,
              discountPercentage: 12,
              category: 'Gravy',
              isVeg: false,
              rating: 4.8,
              orderCount: 1240,
              imageUrl: 'https://images.unsplash.com/photo-1610057099431-d73a1c9d2f2f?w=500&auto=format&fit=crop&q=80',
              isAvailable: true,
            },
            {
              id: `${store.id}_biryani_1`,
              storeId: store.id,
              storeName: store.name,
              name: 'Seeraga Samba Chicken Biryani',
              nameTa: 'சீரக சம்பா சிக்கன் பிரியாணி',
              description: 'Fragrant Seeraga Samba rice cooked with succulent chicken cuts, mint, curd and authentic desi ghee.',
              price: 180,
              originalPrice: 210,
              discountPercentage: 14,
              category: 'Biryani',
              isVeg: false,
              rating: 4.9,
              orderCount: 2450,
              imageUrl: 'https://images.unsplash.com/photo-1563379091339-03b21ab4a4f8?w=500&auto=format&fit=crop&q=80',
              isAvailable: true,
            },
            {
              id: `${store.id}_dosa_1`,
              storeId: store.id,
              storeName: store.name,
              name: 'Special Crispy Ghee Roast',
              nameTa: 'நெய் ரோஸ்ட் தோசை',
              description: 'Crisp golden crepe roasted with pure cow ghee, served with 3 varieties of chutneys and vegetable sambar.',
              price: 75,
              category: 'South Indian',
              isVeg: true,
              rating: 4.9,
              orderCount: 3100,
              imageUrl: 'https://images.unsplash.com/photo-1668236543090-82eba5ee5976?w=500&auto=format&fit=crop&q=80',
              isAvailable: true,
            }
          ]);
        }
      }
    } catch (err) {
      console.error('[StoreMenuView] Error loading menu items:', err);
      setError('Unable to load menu right now.');
    } finally {
      setLoading(false);
    }
  }, [store.id, store.name, store.category]);

  useEffect(() => {
    loadStoreItems();
  }, [loadStoreItems]);

  // Group dishes by category
  const categoriesList = useMemo(() => {
    const set = new Set<string>();
    dishes.forEach(d => {
      if (d.category) set.add(d.category);
    });
    return Array.from(set);
  }, [dishes]);

  const filteredDishes = useMemo(() => {
    return dishes.filter(dish => {
      const matchCat = activeCategory === 'all' || dish.category?.toLowerCase() === activeCategory.toLowerCase();
      const matchVeg = !vegOnly || dish.isVeg;
      return matchCat && matchVeg;
    });
  }, [dishes, activeCategory, vegOnly]);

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

  // ─── DUAL-PANE GROCERY LAYOUT (matching Android [storeId].tsx domain === 'grocery') ───
  if (store.category === 'grocery') {
    const activeDishes = activeCategory === 'all'
      ? filteredDishes
      : filteredDishes.filter(d => (d.category || '').toLowerCase() === activeCategory.toLowerCase());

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

          {/* Active Promotion Strip for Grocery Store */}
          {(storePromo || stagedCoupon || appliedCoupon || (store.offers && store.offers.length > 0)) && (
            <div
              className="menu-offer-strip"
              style={{
                margin: '10px 16px 4px',
                cursor: 'pointer',
                justifyContent: 'space-between',
              }}
              onClick={handleActivateStorePromo}
              role="button"
              tabIndex={0}
              onKeyDown={e => e.key === 'Enter' && handleActivateStorePromo()}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                <Tag size={14} color="#9E00B5" />
                <span className="menu-offer-strip-txt" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {appliedCoupon
                    ? `🎉 ${appliedCoupon.code} Applied${discount > 0 ? ` • Saving ₹${discount}` : ''}`
                    : stagedCoupon
                    ? `✨ ${stagedCoupon} Activated — ${
                        storePromo?.minOrderAmount && cartSubtotal < storePromo.minOrderAmount
                          ? `Add ₹${Math.max(0, storePromo.minOrderAmount - cartSubtotal)} more to unlock!`
                          : 'Add items to apply'
                      }`
                    : storePromo
                    ? `${storePromo.discountTxt} • Code: ${storePromo.code}`
                    : store.offers?.[0]}
                </span>
              </div>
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
              return (
                <button
                  key={cat}
                  className={`grocery-sidebar-item ${isActive ? 'active' : ''}`}
                  onClick={() => setActiveCategory(cat)}
                >
                  <div className={`grocery-sidebar-icon-wrap ${isActive ? 'active' : ''}`}>
                    <span className="sidebar-cat-emoji">🛒</span>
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
              <span className="grocery-items-count-badge">
                {activeDishes.length} items
              </span>
            </div>

            {activeDishes.length === 0 ? (
              <div className="grocery-empty-content">
                <ShoppingBag size={48} color="#9CA3AF" />
                <p className="empty-title">No items in this category.</p>
              </div>
            ) : (
              <div className="grocery-two-col-grid">
                {activeDishes.map(dish => {
                  const qty = getItemQuantity(dish.id);
                  const packSize = dish.unit || (dish.description ? dish.description.substring(0, 20) : '1 pc');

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

                      <div className="grocery-grid-img-wrap">
                        <img
                          src={dish.imageUrl || 'https://images.unsplash.com/photo-1592924357228-91a4daadcfea?w=500&auto=format&fit=crop&q=80'}
                          alt={dish.name}
                          className="grocery-grid-img"
                          loading="lazy"
                        />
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
                addItem(it, store.name, 'grocery', {
                  id: store.id,
                  name: store.name,
                  minOrder: store.minOrder,
                  latitude: store.latitude,
                  longitude: store.longitude,
                  address: store.address,
                });
                if (qty > 1) updateQuantity(it.id, qty - 1);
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

          {/* Active Promo / Offer Strip Banner (Interactive) */}
          <div
            className="menu-offer-strip"
            style={{ cursor: 'pointer', justifyContent: 'space-between' }}
            onClick={handleActivateStorePromo}
            role="button"
            tabIndex={0}
            onKeyDown={e => e.key === 'Enter' && handleActivateStorePromo()}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
              <Percent size={14} color="#9E00B5" />
              <span className="menu-offer-strip-txt">
                {appliedCoupon
                  ? `🎉 ${appliedCoupon.code} Applied${discount > 0 ? ` • Saving ₹${discount}!` : ` • Min order ₹${appliedCoupon.min_order_amount || 0}`}`
                  : stagedCoupon
                  ? `✨ ${stagedCoupon} Activated${
                      storePromo?.minOrderAmount && cartSubtotal < storePromo.minOrderAmount
                        ? ` — Add ₹${Math.max(0, storePromo.minOrderAmount - cartSubtotal)} more to unlock!`
                        : ' — Auto-applies on cart!'
                    }`
                  : storePromo
                  ? `${storePromo.discountTxt} — ${storePromo.subtitle} • Code: ${storePromo.code}`
                  : store.offers && store.offers.length > 0
                  ? store.offers[0]
                  : 'FLAT ₹50 OFF on orders above ₹199 • Code: QUICKORA50'}
              </span>
            </div>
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
          </div>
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

        {/* Veg Only Toggle */}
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
            <button className="empty-retry-btn" onClick={loadStoreItems}>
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

              <div className="menu-dishes-list">
                {catDishes.map(dish => {
                  const qty = getItemQuantity(dish.id);
                  const isFav = isInWishlist(dish.id);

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
                          {(dish.isVeg || (dish.orderCount && dish.orderCount > 1000)) && (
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
              addItem(it, store.name, 'food', {
                id: store.id,
                name: store.name,
                minOrder: store.minOrder,
                latitude: store.latitude,
                longitude: store.longitude,
                address: store.address,
              });
              if (qty > 1) updateQuantity(it.id, qty - 1);
            } else {
              updateQuantity(it.id, qty - current);
            }
          }}
        />
      )}
    </div>
  );
};
