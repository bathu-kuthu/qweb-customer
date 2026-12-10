import React, { useState, useEffect, useCallback } from 'react';
import { supabase } from '../../config/supabase';
import { useAuth } from '../../context/AuthContext';
import { useWishlist } from '../../context/WishlistContext';
import { useCart } from '../../context/CartContext';
import { useLanguage } from '../../context/LanguageContext';
import { Store, CatalogItem } from '../../types';
import {
  Heart,
  ArrowRight,
  Star,
  Clock,
  Trash2,
  RefreshCw,
  UtensilsCrossed,
  Store as StoreIcon,
} from 'lucide-react';

interface WishlistViewProps {
  onSelectStore: (store: Store) => void;
  onExploreFood: () => void;
  openAuthModal?: () => void;
  domain?: 'food' | 'grocery';
}

export const WishlistView: React.FC<WishlistViewProps> = ({
  onSelectStore,
  onExploreFood,
  openAuthModal,
  domain,
}) => {
  const { user } = useAuth();
  const { lang, t } = useLanguage();
  const { wishlistIds, storeWishlistIds, toggleWishlist, toggleStoreWishlist } = useWishlist();
  const { addItem, items: cartItems } = useCart();
  const [activeTab, setActiveTab] = useState<'items' | 'stores'>('items');

  const [stores, setStores] = useState<Store[]>([]);
  const [items, setItems] = useState<Array<CatalogItem & { storeDomain?: 'food' | 'grocery'; storeMeta?: any }>>([]);
  const [unavailableItems, setUnavailableItems] = useState<Array<{ id: string; name: string; storeName: string; price?: number; imageUrl?: string; reason: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const fetchWishlistData = useCallback(async () => {
    try {
      const storeTask =
        storeWishlistIds.size > 0
          ? (() => {
              let storeQuery = supabase
                .from('stores')
                .select('id, name, store_type, is_active, rating, order_count, image_url, description, address, latitude, longitude')
                .in('id', Array.from(storeWishlistIds))
                .eq('is_active', true);
              if (domain) {
                storeQuery = storeQuery.eq('store_type', domain);
              }
              return storeQuery;
            })()
          : Promise.resolve({ data: null, error: null });

      const itemsTask =
        wishlistIds.size > 0
          ? (() => {
              let itemsQuery = supabase
                .from('catalog_items')
                .select('id, store_id, category_id, name, description, price, selling_price, image_url, is_available, order_count, rating, is_veg, store:stores!inner(id, name, store_type, is_active, address, latitude, longitude)')
                .in('id', Array.from(wishlistIds));
              if (domain) {
                itemsQuery = itemsQuery.eq('store.store_type', domain);
              }
              return itemsQuery;
            })()
          : Promise.resolve({ data: null, error: null });

      const [{ data: storesData, error: storesError }, { data: itemsData, error: itemsError }] =
        await Promise.all([storeTask, itemsTask]);

      if (storeWishlistIds.size > 0) {
        if (storesError) {
          console.warn('[Wishlist] Error fetching live stores:', storesError.message);
        }

        const liveStores: Store[] = (storesData || []).map((d: any) => ({
          id: d.id,
          name: d.name,
          nameTa: d.name_ta || d.name,
          category: d.store_type || 'food',
          rating: Number(d.rating) || 4.8,
          ratingCount: d.order_count || 120,
          deliveryTimeMins: 20,
          deliveryTime: '20 mins',
          deliveryFee: 25,
          distanceKm: 1.5,
          minOrder: 80,
          cuisine:
            d.description ||
            (d.store_type === 'grocery'
              ? 'Fresh Groceries & Essentials'
              : 'Authentic Delicacies & Meals'),
          cuisineTa: d.description_ta || 'சுவையான உணவு',
          imageUrl:
            d.image_url ||
            'https://images.unsplash.com/photo-1589302168068-964664d93dc0?w=600&auto=format&fit=crop&q=80',
          bannerUrl: d.banner_url || d.image_url,
          address: d.address || 'Punjai Puliyampatti',
          latitude: d.latitude,
          longitude: d.longitude,
          is_active: d.is_active,
          isActive: d.is_active,
          featured: true,
          offers: ['Free delivery on orders above ₹199'],
          isPureVeg: Boolean(d.is_pure_veg || d.name?.toLowerCase().includes('veg')),
        }));

        setStores(liveStores);
      } else {
        setStores([]);
      }

      if (wishlistIds.size > 0) {
        if (itemsError) {
          console.warn('[Wishlist] Error fetching live catalog items:', itemsError.message);
        }

        const availableList: Array<CatalogItem & { storeDomain?: 'food' | 'grocery'; storeMeta?: any }> = [];
        const unavailableList: Array<{ id: string; name: string; storeName: string; price?: number; imageUrl?: string; reason: string }> = [];
        const foundIds = new Set<string>();

        for (const d of (itemsData || []) as any[]) {
          foundIds.add(d.id);
          const basePrice = Number(d.price) || 0;
          const selling = d.selling_price != null ? Number(d.selling_price) : null;
          const effectivePrice = selling !== null && !Number.isNaN(selling) ? selling : basePrice;
          const storeActive = d.store?.is_active === true;
          const itemAvail = d.is_available === true;
          const storeDomain: 'food' | 'grocery' = d.store?.store_type === 'grocery' ? 'grocery' : 'food';

          if (!storeActive || !itemAvail) {
            unavailableList.push({
              id: d.id,
              name: d.name || 'Saved Product',
              storeName: d.store?.name || 'Quickora Store',
              price: effectivePrice,
              imageUrl: d.image_url || undefined,
              reason: !storeActive
                ? lang === 'ta' ? 'கடை தற்போது மூடப்பட்டுள்ளது' : 'Store currently inactive'
                : lang === 'ta' ? 'கையிருப்பில் இல்லை' : 'Currently out of stock',
            });
            continue;
          }

          availableList.push({
            id: d.id,
            storeId: d.store_id,
            storeName: d.store?.name || 'Quickora Merchant',
            storeDomain,
            storeMeta: {
              id: d.store?.id || d.store_id,
              name: d.store?.name || 'Quickora Merchant',
              latitude: d.store?.latitude,
              longitude: d.store?.longitude,
              address: d.store?.address,
            },
            name: d.name,
            nameTa: d.name_ta || d.name,
            description: d.description || '',
            descriptionTa: d.description_ta || '',
            price: effectivePrice,
            originalPrice: selling !== null && basePrice > selling ? basePrice : undefined,
            discountPercentage: d.discount_percentage
              ? Number(d.discount_percentage)
              : undefined,
            category: d.category_id || 'Special',
            isVeg: d.is_veg !== null ? Boolean(d.is_veg) : true,
            unit: d.description && d.description.length <= 15 ? d.description : '1 pc',
            rating: Number(d.rating) || 4.8,
            orderCount: d.order_count || 100,
            imageUrl:
              d.image_url ||
              'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?w=500&auto=format&fit=crop&q=80',
            isAvailable: true,
          });
        }

        if (!itemsError && !domain) {
          for (const savedId of Array.from(wishlistIds)) {
            if (!foundIds.has(savedId)) {
              unavailableList.push({
                id: savedId,
                name: lang === 'ta' ? 'நீக்கப்பட்ட பொருள்' : 'Discontinued Product',
                storeName: 'Quickora Store',
                reason: lang === 'ta' ? 'பொருள் கடைப் பட்டியலில் இருந்து நீக்கப்பட்டது' : 'No longer listed',
              });
            }
          }
        }

        setItems(availableList);
        setUnavailableItems(unavailableList);
      } else {
        setItems([]);
        setUnavailableItems([]);
      }
    } catch (err: any) {
      console.warn('[Wishlist] Handled fetch error:', err?.message || err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [storeWishlistIds, wishlistIds, domain]);

  useEffect(() => {
    // Immediate optimistic filter when user removes an item/store from wishlist
    setItems(prev => {
      const next = prev.filter(i => wishlistIds.has(i.id));
      return next.length === prev.length ? prev : next;
    });
    setUnavailableItems(prev => {
      const next = prev.filter(u => wishlistIds.has(u.id));
      return next.length === prev.length ? prev : next;
    });
    setStores(prev => {
      const next = prev.filter(s => storeWishlistIds.has(s.id));
      return next.length === prev.length ? prev : next;
    });
  }, [wishlistIds, storeWishlistIds]);

  useEffect(() => {
    const loadedItemIds = new Set([
      ...items.map(i => i.id),
      ...unavailableItems.map(u => u.id),
    ]);
    const loadedStoreIds = new Set(stores.map(s => s.id));
    const hasMissingItems = Array.from(wishlistIds).some(id => !loadedItemIds.has(id));
    const hasMissingStores = Array.from(storeWishlistIds).some(id => !loadedStoreIds.has(id));

    if (loading || hasMissingItems || hasMissingStores) {
      void fetchWishlistData();
    }
  }, [fetchWishlistData, wishlistIds, storeWishlistIds, domain]);

  useEffect(() => {
    const onCatalogSync = () => {
      void fetchWishlistData();
    };
    window.addEventListener('quickora:catalog-sync', onCatalogSync);
    return () => window.removeEventListener('quickora:catalog-sync', onCatalogSync);
  }, [fetchWishlistData]);

  const onRefresh = async () => {
    setRefreshing(true);
    await fetchWishlistData();
  };

  const getItemQuantity = (id: string) => {
    const found = cartItems.find(i => i.item.id === id);
    return found ? found.quantity : 0;
  };

  if (!user) {
    return (
      <div className="orders-unauth-container">
        <div className="orders-unauth-card">
          <div className="orders-unauth-icon-circle">
            <Heart size={42} color="#9E00B5" aria-hidden="true" />
          </div>
          <h2>{lang === 'ta' ? 'விருப்பப் பட்டியலைக் காண உள்நுழையவும்' : 'Sign in to view your favorites'}</h2>
          <p>
            {lang === 'ta'
              ? 'நீங்கள் சேமித்த உணவுகள் மற்றும் உணவகங்களைப் பார்க்க உங்கள் கணக்கில் உள்நுழையவும்.'
              : 'Sign in with Google or Email to sync your saved dishes and favorite restaurants.'}
          </p>
          {openAuthModal && (
            <button type="button" className="orders-login-btn" onClick={openAuthModal}>
              {lang === 'ta' ? 'உள்நுழைக' : 'Sign In to Quickora'}
            </button>
          )}
          <button
            type="button"
            className="orders-browse-secondary-btn"
            onClick={onExploreFood}
          >
            <span>{lang === 'ta' ? 'உணவகங்களை உலாவுக' : 'Explore Food & Groceries'}</span>
            <ArrowRight size={15} aria-hidden="true" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="wishlist-page-container">
      {/* Header Row */}
      <div className="wishlist-header-row">
        <div>
          <h2>
            {lang === 'ta' ? 'என் விருப்பப் பட்டியல்' : 'My Wishlist & Favorites'}
          </h2>
          <span className="sub">
            {lang === 'ta'
              ? 'சேமிக்கப்பட்ட உணவுகள் மற்றும் பிடித்த உணவகங்கள்'
              : 'Saved dishes and favorite food outlets'}
          </span>
        </div>

        <div className="wishlist-header-controls">
          <button
            className={`wishlist-refresh-btn ${refreshing ? 'spinning' : ''}`}
            onClick={onRefresh}
            title={lang === 'ta' ? 'புதுப்பி' : 'Refresh'}
            aria-label="Refresh"
          >
            <RefreshCw size={16} />
          </button>

          <div className="wishlist-tabs-pill">
            <button
              className={'wish-tab ' + (activeTab === 'items' ? 'active' : '')}
              onClick={() => setActiveTab('items')}
            >
              {lang === 'ta' ? 'உணவுகள்' : 'Dishes'} ({items.length})
            </button>
            <button
              className={'wish-tab ' + (activeTab === 'stores' ? 'active' : '')}
              onClick={() => setActiveTab('stores')}
            >
              {lang === 'ta' ? 'உணவகங்கள்' : 'Restaurants'} ({stores.length})
            </button>
          </div>
        </div>
      </div>

      {/* Content Area */}
      {loading ? (
        <div className="wishlist-loading-state">
          <div className="wishlist-spinner" />
          <p>
            {lang === 'ta'
              ? 'விருப்பப் பட்டியல் ஏற்றப்படுகிறது...'
              : 'Loading wishlist items...'}
          </p>
        </div>
      ) : activeTab === 'items' ? (
        items.length === 0 && unavailableItems.length === 0 ? (
          <div className="empty-wishlist-box">
            <div className="empty-heart-circle">
              <Heart size={44} color="#EF4444" />
            </div>
            <h3>
              {lang === 'ta'
                ? 'உங்கள் விருப்பப் பட்டியல் காலியாக உள்ளது'
                : 'Your wishlist is empty'}
            </h3>
            <p>
              {lang === 'ta'
                ? 'எந்தவொரு உணவு அல்லது மளிகைப் பொருளையும் பின்னர் பயன்படுத்த இதய ஐகானைத் தட்டவும்.'
                : 'Tap the heart icon on any dish or grocery item to save it here for later.'}
            </p>
            <button className="primary-action-btn" onClick={onExploreFood}>
              {lang === 'ta'
                ? 'கடைகளை ஆராய்க'
                : 'Explore Stores'}{' '}
              <ArrowRight size={16} />
            </button>
          </div>
        ) : (
          <>
            {items.length > 0 && (
              <div className="dishes-grid wishlist-grid">
                {items.map(item => {
                  const qty = getItemQuantity(item.id);
                  return (
                    <div key={item.id} className="dish-card">
                      <div className="dish-image-wrapper">
                        <img
                          src={item.imageUrl}
                          alt={item.name}
                          onError={e => {
                            (e.target as HTMLImageElement).src =
                              'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?w=500&auto=format&fit=crop&q=80';
                          }}
                        />
                        <button
                          className="dish-fav-btn active"
                          onClick={() => toggleWishlist(item.id)}
                          title={
                            lang === 'ta'
                              ? 'விருப்பப் பட்டியலிலிருந்து நீக்கு'
                              : 'Remove from wishlist'
                          }
                          aria-label="Remove from wishlist"
                        >
                          <Trash2 size={15} color="#EF4444" />
                        </button>
                      </div>
                      <div className="dish-info">
                        <h4>{lang === 'ta' && item.nameTa ? item.nameTa : item.name}</h4>
                        <span className="dish-store-sub">
                          {item.storeName || 'Quickora Partner'}
                        </span>
                        <div className="dish-bottom-row">
                          <span className="current-price">₹{item.price.toFixed(0)}</span>
                          {qty === 0 ? (
                            <button
                              className="add-to-cart-btn"
                              onClick={() =>
                                addItem(
                                  item,
                                  item.storeName || 'Quickora Partner',
                                  item.storeDomain || 'food',
                                  item.storeMeta
                                )
                              }
                            >
                              ADD +
                            </button>
                          ) : (
                            <span className="added-tag">
                              {lang === 'ta' ? 'கார்ட்டில் உள்ளது' : 'In Cart'} ({qty})
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {unavailableItems.length > 0 && (
              <div style={{ marginTop: items.length > 0 ? '24px' : '8px' }}>
                <h3 style={{ fontSize: '14px', fontWeight: 700, color: '#6B7280', marginBottom: '10px' }}>
                  {lang === 'ta'
                    ? `தற்போது கிடைக்காத பொருட்கள் (${unavailableItems.length})`
                    : `Unavailable or Discontinued (${unavailableItems.length})`}
                </h3>
                <div className="dishes-grid wishlist-grid">
                  {unavailableItems.map(u => (
                    <div key={u.id} className="dish-card" style={{ opacity: 0.72 }}>
                      <div className="dish-image-wrapper">
                        <img
                          src={
                            u.imageUrl ||
                            'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?w=500&auto=format&fit=crop&q=80'
                          }
                          alt={u.name}
                          style={{ filter: 'grayscale(0.6)' }}
                        />
                        <button
                          className="dish-fav-btn active"
                          onClick={() => toggleWishlist(u.id)}
                          aria-label="Remove unavailable wishlist item"
                        >
                          <Trash2 size={15} color="#EF4444" />
                        </button>
                      </div>
                      <div className="dish-info">
                        <h4>{u.name}</h4>
                        <span className="dish-store-sub">{u.storeName}</span>
                        <div className="dish-bottom-row">
                          <span
                            style={{
                              fontSize: '11.5px',
                              fontWeight: 700,
                              color: '#DC2626',
                              background: '#FEF2F2',
                              padding: '3px 8px',
                              borderRadius: '9999px',
                            }}
                          >
                            {u.reason}
                          </span>
                          <button
                            type="button"
                            className="add-to-cart-btn"
                            disabled
                            style={{ opacity: 0.45, cursor: 'not-allowed' }}
                          >
                            {lang === 'ta' ? 'கிடைக்காது' : 'Unavailable'}
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )
      ) : stores.length === 0 ? (
        <div className="empty-wishlist-box">
          <div className="empty-heart-circle">
            <Heart size={44} color="#9E00B5" />
          </div>
          <h3>
            {lang === 'ta'
              ? 'பிடித்த உணவகங்கள் எதுவும் இல்லை'
              : 'No favorite restaurants yet'}
          </h3>
          <p>
            {lang === 'ta'
              ? 'உங்களுக்குப் பிடித்த உணவகங்களைச் சேமித்து விரைவாக மீண்டும் ஆர்டர் செய்யுங்கள்.'
              : 'Save restaurants you love to quickly reorder your favorite food.'}
          </p>
          <button className="primary-action-btn" onClick={onExploreFood}>
            {lang === 'ta' ? 'உணவகங்களை உலாவுக' : 'Browse Restaurants'}{' '}
            <ArrowRight size={16} />
          </button>
        </div>
      ) : (
        <div className="stores-grid wishlist-stores">
          {stores.map(store => (
            <div
              key={store.id}
              className="store-card"
              onClick={() => onSelectStore(store)}
            >
              <div className="store-img-wrapper">
                <img
                  src={store.imageUrl}
                  alt={store.name}
                  onError={e => {
                    (e.target as HTMLImageElement).src =
                      'https://images.unsplash.com/photo-1555396273-367ea4eb4db5?w=600&auto=format&fit=crop&q=80';
                  }}
                />
                <button
                  className="store-card-fav-btn active"
                  onClick={e => {
                    e.stopPropagation();
                    toggleStoreWishlist(store.id);
                  }}
                  title={
                    lang === 'ta'
                      ? 'விருப்பப் பட்டியலிலிருந்து நீக்கு'
                      : 'Remove from wishlist'
                  }
                  aria-label="Remove from wishlist"
                >
                  <Trash2 size={15} color="#EF4444" />
                </button>
              </div>
              <div className="store-meta">
                <div className="store-title-line">
                  <h4>{lang === 'ta' && store.nameTa ? store.nameTa : store.name}</h4>
                  <span className="rating-pill">
                    <Star size={13} fill="#FFB800" color="#FFB800" />
                    {store.rating.toFixed(1)}
                  </span>
                </div>
                <p className="cuisine-text">
                  {lang === 'ta' && store.cuisineTa ? store.cuisineTa : store.cuisine}
                </p>
                <div className="store-footer-meta">
                  <span className="time-stat">
                    <Clock size={13} />
                    {store.deliveryTimeMins} mins
                  </span>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
