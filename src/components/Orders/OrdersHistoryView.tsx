import React, { useEffect, useState, useMemo, useCallback, useRef } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { RideService } from '../../services/rideService';
import { CatalogService } from '../../services/catalogService';
import { mountGoogleSignInButton } from '../../utils/googleIdentity';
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
  const { user, signInWithGoogleIdToken } = useAuth();
  const { lang } = useLanguage();
  const googleOrdersSlotRef = useRef<HTMLDivElement | null>(null);
  const [googleSlotReady, setGoogleSlotReady] = useState(false);

  // Top Domain Toggle: 'food_orders' | 'rides'
  const [domainMode, setDomainMode] = useState<'food_orders' | 'rides'>('food_orders');

  // Category Filters matching Android: 'All' | 'Food' | 'Grocery' | 'Shops'
  const [categoryFilter, setCategoryFilter] = useState<'All' | 'Food' | 'Grocery' | 'Shops'>('All');

  // Status Tabs matching Android: 'Active' | 'Completed' | 'Cancelled'
  const [activeTab, setActiveTab] = useState<'Active' | 'Completed' | 'Cancelled'>('Active');

  const [orders, setOrders] = useState<Order[]>([]);
  const [rides, setRides] = useState<Ride[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [trackingOrder, setTrackingOrder] = useState<Order | null>(null);

  const loadData = useCallback(async () => {
    if (!user?.id) {
      setLoading(false);
      setRefreshing(false);
      return;
    }

    try {
      const [userOrders, userRides] = await Promise.all([
        CatalogService.getUserOrders(user.id),
        RideService.getUserRides(user.id),
      ]);
      setOrders(userOrders);
      setRides(userRides);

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

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (user || !googleOrdersSlotRef.current) {
      setGoogleSlotReady(false);
      return;
    }
    let cancelled = false;
    const container = googleOrdersSlotRef.current;
    void mountGoogleSignInButton(container, {
      width: Math.min(320, Math.max(250, (container.parentElement?.clientWidth || 320) - 8)),
      theme: 'filled_blue',
      promptOneTap: false,
      onCredential: async (credential, nonce) => {
        if (cancelled) return;
        await signInWithGoogleIdToken(credential, nonce);
      },
      onUnavailable: () => {
        if (!cancelled) setGoogleSlotReady(false);
      },
    }).then((ok) => {
      if (!cancelled && ok) setGoogleSlotReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [user, signInWithGoogleIdToken]);


  // Filtered orders matching Android filteredOrders logic
  const filteredOrders = useMemo(() => {
    return orders.filter((o) => {
      // 1. Status Filter
      let statusMatch = false;
      if (activeTab === 'Active') {
        statusMatch = ['pending', 'confirmed', 'preparing', 'out_for_delivery', 'on_way'].includes(o.status) && o.payment_status !== 'failed';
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
    if (status === 'delivered') return { text: lang === 'ta' ? 'முடிவடைந்தது' : 'Completed', color: '#7C008E', bg: '#FBF0FD' };
    if (status === 'cancelled') return { text: lang === 'ta' ? 'ரத்து செய்யப்பட்டது' : 'Cancelled', color: '#EF4444', bg: '#FEE2E2' };
    return { text: lang === 'ta' ? 'நேரலை ஆர்டர்' : 'Active Order', color: '#9E00B5', bg: '#FBF0FD' };
  };

  if (!user) {
    return (
      <div className="orders-unauth-container">
        <div className="orders-unauth-card">
          <div className="orders-unauth-icon-circle">
            <ShoppingBag size={42} color="#9E00B5" aria-hidden="true" />
          </div>
          <h1>{lang === 'ta' ? 'உங்கள் ஆர்டர்களைக் காண உள்நுழையவும்' : 'Sign in to view your orders'}</h1>
          <p>
            {lang === 'ta'
              ? 'உங்கள் உண்மையான உணவு, மளிகை மற்றும் சவாரி ஆர்டர்கள் அனைத்தும் இங்கு தோன்றும்.'
              : 'Track live deliveries, receipts, and ride bookings synced to your Quickora account.'}
          </p>

          <div
            ref={googleOrdersSlotRef}
            className={googleSlotReady ? 'orders-google-slot' : 'hidden'}
          />

          <button type="button" className="orders-login-btn" onClick={openAuthModal}>
            {googleSlotReady
              ? lang === 'ta'
                ? 'மின்னஞ்சல் மூலம் உள்நுழைக'
                : 'Sign In with Email'
              : lang === 'ta'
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
          <h1 className="orders-header-title">
            {lang === 'ta' ? 'என் ஆர்டர்கள்' : 'My Orders'}
          </h1>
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
                          <button
                            className="order-btn-primary full-width"
                            onClick={() => setTrackingOrder(item)}
                          >
                            {lang === 'ta' ? 'விவரங்களைக் காண்க' : 'View Details'}
                            <ArrowRight size={14} />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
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
