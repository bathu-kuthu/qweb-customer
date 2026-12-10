import React, { useEffect, useState, useMemo, useCallback } from 'react';
import { supabase } from '../../config/supabase';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { useCart } from '../../context/CartContext';
import { RideService } from '../../services/rideService';
import { CatalogService } from '../../services/catalogService';
import { Ride, Order } from '../../types';
import {
  Clock,
  Car,
  Utensils,
  CheckCircle2,
  ArrowRight,
  RotateCcw,
  ShoppingBag,
  Store,
  RefreshCw,
  AlertTriangle,
  ArrowLeft
} from 'lucide-react';
import { ActiveFoodOrderTracker } from './ActiveFoodOrderTracker';

interface OrdersHistoryViewProps {
  openAuthModal: () => void;
  onOpenSupport?: () => void;
  initialTrackingOrderId?: string | null;
  onBack?: () => void;
  onTrackRide?: (ride: Ride) => void;
  onExploreStores?: () => void;
}

export const OrdersHistoryView: React.FC<OrdersHistoryViewProps> = ({
  openAuthModal,
  onOpenSupport,
  initialTrackingOrderId,
  onBack,
  onTrackRide,
  onExploreStores,
}) => {
  const { user } = useAuth();
  const { lang } = useLanguage();
  const { addItem, setIsOpen: setCartOpen } = useCart();
  const ORDERS_PAGE_SIZE = 20;

  // Top Domain Toggle: 'food_orders' | 'rides'
  const [domainMode, setDomainMode] = useState<'food_orders' | 'rides'>('food_orders');

  // Category Filters matching Android: 'All' | 'Food' | 'Grocery' | 'Shops'
  const [categoryFilter, setCategoryFilter] = useState<'All' | 'Food' | 'Grocery' | 'Shops'>('All');

  // Status Tabs matching Android: 'Active' | 'Completed' | 'Cancelled'
  const [activeTab, setActiveTab] = useState<'Active' | 'Completed' | 'Cancelled'>('Active');

  const [orders, setOrders] = useState<Order[]>(() => {
    if (!user?.id) return [];
    try {
      const raw = localStorage.getItem(`qkr_cache_orders_${user.id}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed?.data)) return parsed.data;
      }
    } catch {}
    return [];
  });
  const [rides, setRides] = useState<Ride[]>([]);
  const [loading, setLoading] = useState(() => orders.length === 0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMoreOrders, setHasMoreOrders] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [trackingOrder, setTrackingOrder] = useState<Order | null>(null);
  const [reorderingId, setReorderingId] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!user?.id) {
      setOrders([]);
      setRides([]);
      setHasMoreOrders(false);
      setLoading(false);
      setRefreshing(false);
      return;
    }

    try {
      const [userOrders, userRides] = await Promise.all([
        CatalogService.getUserOrders(user.id, ORDERS_PAGE_SIZE, 0),
        RideService.getUserRides(user.id),
      ]);
      setOrders(userOrders);
      setHasMoreOrders(userOrders.length >= ORDERS_PAGE_SIZE);
      setRides(userRides);
      try {
        localStorage.setItem(`qkr_cache_orders_${user.id}`, JSON.stringify({ data: userOrders, ts: Date.now() }));
      } catch {}

      if (initialTrackingOrderId) {
        const found = userOrders.find((o) => o.id === initialTrackingOrderId);
        if (found) setTrackingOrder(found);
      }
    } catch (err) {
      console.warn('[OrdersHistoryView] Error fetching history:', err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [user?.id, initialTrackingOrderId]);

  const handleLoadMore = async () => {
    if (!user?.id || loadingMore || !hasMoreOrders) return;
    setLoadingMore(true);
    try {
      const nextPage = await CatalogService.getUserOrders(user.id, ORDERS_PAGE_SIZE, orders.length);
      if (nextPage.length > 0) {
        setOrders((prev) => {
          const seen = new Set(prev.map((o) => o.id));
          return [...prev, ...nextPage.filter((o) => !seen.has(o.id))];
        });
      }
      setHasMoreOrders(nextPage.length >= ORDERS_PAGE_SIZE);
    } catch {
      // ignore load-more failure safely
    } finally {
      setLoadingMore(false);
    }
  };

  const handleReorder = async (order: Order) => {
    if (reorderingId) return;
    setReorderingId(order.id);
    setActionMessage(null);
    try {
      const res = await CatalogService.prepareReorder(order);
      if (!res.success || !res.store || !res.matched) {
        setActionMessage(res.message || 'Unable to reorder right now.');
        return;
      }
      const dom: 'food' | 'grocery' = res.store.category === 'grocery' ? 'grocery' : 'food';
      for (const entry of res.matched) {
        addItem(
          entry.item,
          res.store.name,
          dom,
          {
            id: res.store.id,
            name: res.store.name,
            minOrder: res.store.minOrder,
            latitude: res.store.latitude,
            longitude: res.store.longitude,
            address: res.store.address,
          },
          entry.quantity
        );
      }
      if (res.skippedCount && res.skippedCount > 0) {
        setActionMessage(`${res.matched.length} item(s) added to cart (${res.skippedCount} unavailable skipped).`);
      }
      setCartOpen(true);
    } finally {
      setReorderingId(null);
    }
  };

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (!user?.id) return;
    const channel = supabase
      .channel(`orders_history_sync_${user.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'orders', filter: `user_id=eq.${user.id}` },
        () => {
          void loadData();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'rides', filter: `user_id=eq.${user.id}` },
        () => {
          void loadData();
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [user?.id, loadData]);


  // Filtered orders matching Android filteredOrders logic
  const filteredOrders = useMemo(() => {
    return orders.filter((o) => {
      // 1. Status Filter
      let statusMatch = false;
      if (activeTab === 'Active') {
        statusMatch = ['pending', 'confirmed', 'preparing', 'ready', 'out_for_delivery', 'on_way'].includes(o.status) && o.payment_status !== 'failed';
      } else if (activeTab === 'Completed') {
        statusMatch = o.status === 'delivered';
      } else if (activeTab === 'Cancelled') {
        statusMatch = o.status === 'cancelled' || o.payment_status === 'failed';
      }

      if (!statusMatch) return false;

      // 2. Category Filter
      if (categoryFilter === 'All') return true;
      const storeType = (o.store_type || o.domain || '').toLowerCase();
      if (categoryFilter === 'Food') return storeType === 'food';
      if (categoryFilter === 'Grocery') return storeType === 'grocery';
      if (categoryFilter === 'Shops') return storeType === 'shops' || storeType === 'retail';

      return true;
    });
  }, [orders, activeTab, categoryFilter]);

  const getStatusBadge = (status: string) => {
    switch ((status || '').toLowerCase()) {
      case 'pending':
        return { text: lang === 'ta' ? 'நிலுவையில்' : 'Pending', color: '#B45309', bg: '#FEF3C7' };
      case 'confirmed':
        return { text: lang === 'ta' ? 'உறுதி செய்யப்பட்டது' : 'Confirmed', color: '#7C008E', bg: '#FBF0FD' };
      case 'preparing':
        return { text: lang === 'ta' ? 'தயாராகிறது' : 'Preparing', color: '#9E00B5', bg: '#FBF0FD' };
      case 'ready':
        return { text: lang === 'ta' ? 'தயார்' : 'Ready', color: '#047857', bg: '#D1FAE5' };
      case 'out_for_delivery':
      case 'on_way':
        return { text: lang === 'ta' ? 'வழியில் உள்ளது' : 'Out for Delivery', color: '#1D4ED8', bg: '#DBEAFE' };
      case 'delivered':
        return { text: lang === 'ta' ? 'டெலிவரி ஆனது' : 'Delivered', color: '#15803D', bg: '#DCFCE7' };
      case 'cancelled':
        return { text: lang === 'ta' ? 'ரத்து செய்யப்பட்டது' : 'Cancelled', color: '#DC2626', bg: '#FEE2E2' };
      default:
        return { text: status || 'Pending', color: '#9E00B5', bg: '#FBF0FD' };
    }
  };

  if (!user) {
    return (
      <div className="orders-unauth-container">
        <div className="orders-unauth-card">
          <div className="orders-unauth-icon-circle">
            <ShoppingBag size={42} color="#9E00B5" aria-hidden="true" />
          </div>
          <h2>{lang === 'ta' ? 'உங்கள் ஆர்டர்களைக் காண உள்நுழையவும்' : 'Sign in to view your orders'}</h2>
          <p>
            {lang === 'ta'
              ? 'உங்கள் உண்மையான உணவு, மளிகை மற்றும் சவாரி ஆர்டர்கள் அனைத்தும் இங்கு தோன்றும்.'
              : 'Track live deliveries, receipts, and ride bookings synced to your Quickora account.'}
          </p>

          <button type="button" className="orders-login-btn" onClick={openAuthModal}>
            {lang === 'ta'
              ? 'Google / மின்னஞ்சலில் உள்நுழைக'
              : 'Continue with Google or Email'}
          </button>

          {onExploreStores && (
            <button
              type="button"
              className="orders-browse-secondary-btn"
              onClick={onExploreStores}
            >
              <span>{lang === 'ta' ? 'கடைகளைப் பார்க்க' : 'Browse Food & Groceries'}</span>
              <ArrowRight size={15} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    );
  }

  // Active Live Order Tracker View
  if (trackingOrder) {
    return (
      <ActiveFoodOrderTracker
        order={trackingOrder}
        onBack={() => setTrackingOrder(null)}
        onOpenSupport={onOpenSupport}
        onOrderUpdated={(updated) => {
          setOrders((prev) => prev.map((o) => (o.id === updated.id ? updated : o)));
          setTrackingOrder(updated);
        }}
      />
    );
  }

  return (
    <div className="orders-history-container">
      {/* ── Top Header matching Android topHeader ── */}
      <div className="orders-top-header">
        <div className="orders-top-header-left">
          {onBack && (
            <button className="orders-header-back-btn" onClick={onBack} title="Back">
              <ArrowLeft size={20} color="#0F172A" />
            </button>
          )}
          <h2 className="orders-header-title">
            {lang === 'ta' ? 'என் ஆர்டர்கள்' : 'My Orders'}
          </h2>
        </div>

        <div className="orders-top-header-right">
          <button
            className="orders-refresh-btn"
            onClick={() => {
              setRefreshing(true);
              loadData();
            }}
            title="Refresh Orders"
          >
            <RefreshCw size={18} className={refreshing ? 'spin' : ''} />
          </button>
        </div>
      </div>

      {/* ── Domain Mode Switcher (Food & Grocery vs Taxi Rides) ── */}
      <div className="orders-domain-toggle-bar">
        <button
          className={`orders-domain-pill ${domainMode === 'food_orders' ? 'active' : ''}`}
          onClick={() => setDomainMode('food_orders')}
        >
          <Utensils size={15} />
          <span>{lang === 'ta' ? 'உணவு & மளிகை' : 'Food & Grocery'} ({orders.length})</span>
        </button>

        <button
          className={`orders-domain-pill ${domainMode === 'rides' ? 'active' : ''}`}
          onClick={() => setDomainMode('rides')}
        >
          <Car size={15} />
          <span>{lang === 'ta' ? 'டாக்ஸி & சவாரிகள்' : 'Taxi & Rides'} ({rides.length})</span>
        </button>
      </div>

      {domainMode === 'food_orders' && (
        <>
          {/* ── Category Filters matching Android categoryFilters ── */}
          <div className="orders-category-filters">
            {(['All', 'Food', 'Grocery', 'Shops'] as const).map((cat) => (
              <button
                key={cat}
                className={`cat-filter-btn ${categoryFilter === cat ? 'active' : ''}`}
                onClick={() => setCategoryFilter(cat)}
              >
                {cat === 'All' && (lang === 'ta' ? 'அனைத்தும்' : 'All')}
                {cat === 'Food' && (lang === 'ta' ? 'உணவு' : 'Food')}
                {cat === 'Grocery' && (lang === 'ta' ? 'மளிகை' : 'Grocery')}
                {cat === 'Shops' && (lang === 'ta' ? 'கடைகள்' : 'Shops')}
              </button>
            ))}
          </div>

          {/* ── Status Tab Bar matching Android tabBar ── */}
          <div className="orders-status-tab-bar">
            {(['Active', 'Completed', 'Cancelled'] as const).map((tab) => (
              <button
                key={tab}
                className={`status-tab-btn ${activeTab === tab ? 'active' : ''}`}
                onClick={() => setActiveTab(tab)}
              >
                <span>
                  {tab === 'Active' && (lang === 'ta' ? 'செயலில் உள்ளவை' : 'Active')}
                  {tab === 'Completed' && (lang === 'ta' ? 'முடிவடைந்தவை' : 'Completed')}
                  {tab === 'Cancelled' && (lang === 'ta' ? 'ரத்து செய்யப்பட்டவை' : 'Cancelled')}
                </span>
                {activeTab === tab && <div className="status-tab-indicator" />}
              </button>
            ))}
          </div>

          {/* ── Orders List ── */}
          <div className="orders-list-content">
            {loading ? (
              <div className="orders-loading-box">
                <RefreshCw size={24} className="spin" color="#9E00B5" />
                <span>{lang === 'ta' ? 'ஆர்டர்கள் ஏற்றப்படுகின்றன...' : 'Loading orders...'}</span>
              </div>
            ) : filteredOrders.length === 0 ? (
              <div className="orders-empty-state">
                <div className="orders-empty-icon">
                  <ShoppingBag size={48} color="#94A3B8" />
                </div>
                <h4 className="orders-empty-title">
                  {lang === 'ta'
                    ? `${activeTab} ஆர்டர்கள் எதுவும் இல்லை`
                    : `No ${activeTab.toLowerCase()} orders`}
                </h4>
                <p className="orders-empty-desc">
                  {activeTab === 'Active'
                    ? lang === 'ta'
                      ? 'தற்போது செயலில் உள்ள ஆர்டர்கள் எதுவும் இல்லை. பிடித்த உணவை ஆர்டர் செய்யுங்கள்!'
                      : 'You do not have any active orders right now. Order delicious food!'
                    : lang === 'ta'
                    ? 'இந்த பிரிவில் ஆர்டர்கள் எதுவும் கிடைக்கவில்லை.'
                    : 'No orders found in this section.'}
                </p>
                {onExploreStores && (
                  <button
                    type="button"
                    className="orders-empty-cta-btn"
                    onClick={onExploreStores}
                  >
                    <span>{lang === 'ta' ? 'உணவு & மளிகை ஆராய்' : 'Explore Food & Groceries'}</span>
                    <ArrowRight size={15} aria-hidden="true" />
                  </button>
                )}
              </div>
            ) : (
              <div className="orders-cards-list">
                {filteredOrders.map((item) => {
                  const badge = getStatusBadge(item.status);
                  const isPaid = item.payment_status === 'paid';
                  const isRefunded = item.payment_status === 'refunded' || (item.notes && item.notes.includes('Refund Ref:'));
                  const isCancelled = item.status === 'cancelled';
                  const offerDiscount = Number(item.offer_discount || item.discount || 0);

                  return (
                    <div key={item.id} className="order-history-card">
                      {/* Card Header matching Android cardHeader */}
                      <div className="order-card-header">
                        <div className="order-card-meta">
                          <span className="order-card-id">
                            Order ID : <strong>#{item.id.slice(0, 8).toUpperCase()}</strong>
                            {item.created_at ? (
                              <span className="order-card-date-inline">
                                {' · '}
                                {new Date(item.created_at).toLocaleDateString(lang === 'ta' ? 'ta-IN' : 'en-IN', {
                                  day: 'numeric',
                                  month: 'short',
                                })}
                              </span>
                            ) : null}
                          </span>
                          <div className="order-card-payment-row">
                            {isRefunded ? (
                              <span className="payment-flag refunded">
                                <RotateCcw size={12} /> Refunded
                              </span>
                            ) : isPaid ? (
                              <span className="payment-flag paid">
                                <CheckCircle2 size={12} /> Paid Online
                              </span>
                            ) : (
                              <span className="payment-flag cod">
                                <Clock size={12} /> {item.payment_method === 'cod' ? 'Cash on Delivery' : 'Payment Pending'}
                              </span>
                            )}

                            {offerDiscount > 0 && (
                              <span className="order-card-discount-chip">
                                Saved ₹{offerDiscount.toFixed(0)}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="order-card-right-meta">
                          <div className="order-card-badge" style={{ borderColor: badge.color, backgroundColor: badge.bg, color: badge.color }}>
                            <span>{badge.text}</span>
                          </div>
                          <span className="order-card-total-amt">₹{Number(item.total || 0).toFixed(0)}</span>
                        </div>
                      </div>

                      {/* Store Details */}
                      <div className="order-card-store-row">
                        <Store size={16} color="#9E00B5" />
                        <span className="order-store-name">{item.store_name || 'Quickora Store'}</span>
                      </div>

                      {/* Items List Snippet (First 2 items) */}
                      <div className="order-card-items-snippet">
                        {item.items?.slice(0, 2).map((prod: any, idx: number) => (
                          <div key={idx} className="order-prod-row">
                            <div className="order-prod-img-box">
                              {prod.image_url ? (
                                <img src={prod.image_url} alt={prod.name} className="order-prod-img" />
                              ) : (
                                <Utensils size={20} color="#94A3B8" />
                              )}
                            </div>
                            <div className="order-prod-details">
                              <span className="order-prod-name">{prod.name}</span>
                              <span className="order-prod-qty">Qty. : {prod.qty || prod.quantity}</span>
                              <div className="order-prod-price-box">
                                <span className="order-prod-price">
                                  ₹{(Number(prod.price) * Number(prod.qty || prod.quantity)).toFixed(0)}
                                </span>
                              </div>
                            </div>
                          </div>
                        ))}

                        {item.items?.length > 2 && (
                          <span className="order-more-items-txt">
                            + {item.items.length - 2} more items
                          </span>
                        )}
                      </div>

                      {/* Refund Status Banner for Cancelled Orders */}
                      {isCancelled && isRefunded ? (
                        <div className="order-refund-notice success">
                          <CheckCircle2 size={16} color="#9E00B5" />
                          <div className="order-refund-txt">
                            <strong>Refund Processed</strong>
                            <p>
                              ₹{item.total.toFixed(2)} has been refunded to your payment method.
                            </p>
                          </div>
                        </div>
                      ) : isCancelled && isPaid ? (
                        <div className="order-refund-notice caution">
                          <AlertTriangle size={16} color="#D97706" />
                          <div className="order-refund-txt">
                            <strong>Caution: Refund Information</strong>
                            <p>
                              Your money will be refunded within 2 working days. If not received within 2 days, please contact customer care.
                            </p>
                          </div>
                        </div>
                      ) : null}

                      {/* Action Buttons matching Android actionsRow */}
                      <div className="order-card-actions">
                        {activeTab === 'Active' ? (
                          <>
                            <button
                              className="order-btn-secondary"
                              onClick={() => setTrackingOrder(item)}
                            >
                              {lang === 'ta' ? 'விவரங்கள்' : 'View Details'}
                            </button>

                            <button
                              className="order-btn-primary"
                              onClick={() => setTrackingOrder(item)}
                            >
                              {lang === 'ta' ? 'நேரலை கண்காணிப்பு' : 'Track Order'}
                              <ArrowRight size={14} />
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              className="order-btn-secondary"
                              onClick={() => setTrackingOrder(item)}
                            >
                              {lang === 'ta' ? 'விவரங்களைக் காண்க' : 'View Details'}
                            </button>
                            <button
                              className="order-btn-primary"
                              disabled={reorderingId === item.id}
                              onClick={() => void handleReorder(item)}
                            >
                              <RotateCcw size={14} />
                              <span>
                                {reorderingId === item.id
                                  ? lang === 'ta' ? 'சேர்க்கிறது...' : 'Adding...'
                                  : lang === 'ta' ? 'மீண்டும் ஆர்டர்' : 'Reorder'}
                              </span>
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
                {hasMoreOrders && (
                  <button
                    type="button"
                    className="order-btn-secondary"
                    style={{ width: '100%', justifyContent: 'center', marginTop: '6px' }}
                    disabled={loadingMore}
                    onClick={() => void handleLoadMore()}
                  >
                    {loadingMore
                      ? lang === 'ta' ? 'மேலும் ஏற்றுகிறது...' : 'Loading more...'
                      : lang === 'ta' ? 'மேலும் ஆர்டர்களைக் காண்க' : 'Load More Orders'}
                  </button>
                )}
              </div>
            )}
          </div>
          {actionMessage && (
            <div
              role="status"
              style={{
                margin: '10px 16px 0',
                padding: '10px 14px',
                borderRadius: '12px',
                background: '#FEF3C7',
                color: '#92400E',
                fontSize: '13px',
                fontWeight: 600,
              }}
            >
              {actionMessage}
            </div>
          )}
        </>
      )}

      {/* ── Taxi & Rides Mode ── */}
      {domainMode === 'rides' && (
        <div className="rides-history-list">
          {rides.length === 0 ? (
            <div className="orders-empty-state">
              <div className="orders-empty-icon">
                <Car size={48} color="#94A3B8" />
              </div>
              <h4 className="orders-empty-title">
                {lang === 'ta' ? 'சவாரிகள் எதுவும் இல்லை' : 'No rides booked yet'}
              </h4>
              <p className="orders-empty-desc">
                {lang === 'ta'
                  ? 'உங்கள் பயணங்களை Quickora-வில் தொடங்குங்கள்!'
                  : 'Start your journey with Quickora Taxi & Rides!'}
              </p>
              {onTrackRide && (
                <button
                  type="button"
                  className="orders-empty-cta-btn"
                  onClick={() => onTrackRide({} as Ride)}
                >
                  <span>{lang === 'ta' ? 'சவாரி புக் செய்' : 'Book a Ride'}</span>
                  <ArrowRight size={15} aria-hidden="true" />
                </button>
              )}
            </div>
          ) : (
            <div className="rides-cards-grid">
              {rides.map((r) => (
                <div key={r.id} className="ride-history-card">
                  <div className="ride-card-top">
                    <span className={`ride-status-tag ${r.status}`}>{r.status.toUpperCase()}</span>
                    <span className="ride-card-fare">₹{r.fare}</span>
                  </div>
                  <div className="ride-route-lines">
                    <div className="ride-stop">
                      <span className="dot pickup" />
                      <span>{r.pickup_address}</span>
                    </div>
                    <div className="ride-stop">
                      <span className="dot drop" />
                      <span>{r.drop_address}</span>
                    </div>
                  </div>
                  <div className="ride-card-footer">
                    <span>{new Date(r.created_at).toLocaleDateString()}</span>
                    <span>Vehicle: {r.service_type}</span>
                  </div>
                  {['pending', 'accepted', 'picked_up', 'on_ride'].includes(r.status) && (
                    <button
                      type="button"
                      className="track-live-ride-btn"
                      onClick={() => onTrackRide?.(r)}
                      style={{
                        marginTop: '10px',
                        width: '100%',
                        padding: '8px 14px',
                        borderRadius: '10px',
                        background: '#9E00B5',
                        color: '#FFFFFF',
                        border: 'none',
                        fontWeight: '700',
                        fontSize: '12px',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px'
                      }}
                    >
                      <Car size={14} />
                      <span>{lang === 'ta' ? 'நேரலை சவாரியைக் கண்காணிக்க' : 'Track Live Ride'}</span>
                      <ArrowRight size={14} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
