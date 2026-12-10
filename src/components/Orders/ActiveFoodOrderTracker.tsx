import React, { useState, useEffect, useRef } from 'react';
import { Order } from '../../types';
import { useLanguage } from '../../context/LanguageContext';
import { useCart } from '../../context/CartContext';
import { supabase } from '../../config/supabase';
import { CatalogService } from '../../services/catalogService';
import { FoodReviewModal } from './FoodReviewModal';
import {
  ArrowLeft,
  Clock,
  CheckCircle2,
  ChefHat,
  Bike,
  HeartHandshake,
  XCircle,
  AlertTriangle,
  PhoneCall,
  Phone,
  Banknote,
  RotateCcw,
  Star,
  MapPin
} from 'lucide-react';

interface ActiveFoodOrderTrackerProps {
  order: Order;
  onBack: () => void;
  onOpenSupport?: () => void;
  onOrderUpdated?: (order: Order) => void;
}

const STEPS = ['pending', 'confirmed', 'preparing', 'ready', 'out_for_delivery', 'delivered'] as const;

const STEP_LABELS: Record<string, { label: string; labelTa: string; icon: any; color: string }> = {
  pending: { label: 'Order Placed', labelTa: 'ஆர்டர் பெறப்பட்டது', icon: Clock, color: '#9E00B5' },
  confirmed: { label: 'Confirmed', labelTa: 'உறுதி செய்யப்பட்டது', icon: CheckCircle2, color: '#9E00B5' },
  preparing: { label: 'Preparing', labelTa: 'தயாராகிறது', icon: ChefHat, color: '#C028D7' },
  ready: { label: 'Ready', labelTa: 'தயார்', icon: CheckCircle2, color: '#059669' },
  out_for_delivery: { label: 'On the Way', labelTa: 'வழியில் உள்ளது', icon: Bike, color: '#9E00B5' },
  delivered: { label: 'Delivered', labelTa: 'டெலிவரி செய்யப்பட்டது', icon: HeartHandshake, color: '#7C008E' },
};

const CANCEL_REASONS = [
  'Changed my mind',
  'Ordered by mistake',
  'Taking too long',
  'Other',
];

export const ActiveFoodOrderTracker: React.FC<ActiveFoodOrderTrackerProps> = ({
  order: initialOrder,
  onBack,
  onOpenSupport,
  onOrderUpdated,
}) => {
  const { lang } = useLanguage();
  const { addItem, setIsOpen: setCartOpen } = useCart();
  const [order, setOrder] = useState<Order>(initialOrder);
  const [cancelling, setCancelling] = useState(false);
  const [reordering, setReordering] = useState(false);
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [cancelReason, setCancelReason] = useState<string>('Changed my mind');
  const [showReviewModal, setShowReviewModal] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const onOrderUpdatedRef = useRef(onOrderUpdated);
  onOrderUpdatedRef.current = onOrderUpdated;

  const [prevInitialOrder, setPrevInitialOrder] = useState<Order>(initialOrder);
  if (initialOrder !== prevInitialOrder) {
    setPrevInitialOrder(initialOrder);
    setOrder(initialOrder);
  }

  // Realtime Supabase Subscription (stable ref prevents channel tear-down/resubscribe churn)
  useEffect(() => {
    const channelName = `order_tracker_${order.id}`;
    const channel = supabase
      .channel(channelName)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'orders', filter: `id=eq.${order.id}` },
        (payload: any) => {
          if (payload.new) {
            setOrder((prev) => {
              const updated = { ...prev, ...payload.new } as Order;
              CatalogService.saveActiveOrderLocal(updated);
              if (onOrderUpdatedRef.current) onOrderUpdatedRef.current(updated);
              return updated;
            });
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [order.id]);

  // Trigger review modal if delivered and not reviewed
  useEffect(() => {
    if (order.status === 'delivered' && !order.is_reviewed) {
      setShowReviewModal(true);
    }
  }, [order.status, order.is_reviewed]);

  const isCancelled = order.status === 'cancelled';
  const canCancel = ['pending', 'confirmed'].includes(order.status);
  const isPaid = order.payment_status === 'paid';
  const isRefunded = order.payment_status === 'refunded' || (order.notes && order.notes.includes('Refund Ref:'));
  const isCod = order.payment_method === 'cod';
  const isFailed = order.payment_status === 'failed';

  const currentStepIdx = Math.max(0, STEPS.indexOf(order.status as any));
  const activeStepConfig = STEP_LABELS[order.status] || STEP_LABELS.pending;

  const formatTime = (ts?: string) => {
    if (!ts) return '';
    try {
      const d = new Date(ts);
      return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
    } catch {
      return '';
    }
  };

  const handleConfirmCancel = async () => {
    setCancelling(true);
    setActionNotice(null);
    try {
      const res = await CatalogService.cancelOrder(order.id, cancelReason, isPaid);
      if (res.success) {
        const updated: Order = {
          ...order,
          status: 'cancelled',
          cancel_reason: cancelReason,
        };
        setOrder(updated);
        CatalogService.saveActiveOrderLocal(updated);
        setShowCancelModal(false);
        if (onOrderUpdated) onOrderUpdated(updated);
      } else {
        setShowCancelModal(false);
        setActionNotice(res.error || 'Failed to cancel order.');
      }
    } catch {
      setShowCancelModal(false);
      setActionNotice('Unable to cancel order right now. Please try again.');
    } finally {
      setCancelling(false);
    }
  };

  return (
    <div className="active-tracker-container">
      {/* ── Top Header Bar ── */}
      <div className="tracker-header-bar">
        <button className="tracker-back-btn" onClick={onBack} title="Back">
          <ArrowLeft size={20} color="#0F172A" />
        </button>
        <div className="tracker-header-title-wrap">
          <h3 className="tracker-header-title">{lang === 'ta' ? 'ஆர்டர் விவரங்கள்' : 'Order Details'}</h3>
          <span className="tracker-header-id">#{order.id.slice(0, 8).toUpperCase()}</span>
        </div>
        <div className="tracker-header-spacer" />
      </div>

      <div className="tracker-scrollable-body">
        {actionNotice && (
          <div
            role="status"
            style={{
              marginBottom: '12px',
              padding: '10px 14px',
              borderRadius: '12px',
              backgroundColor: '#FEF2F2',
              border: '1px solid #FECACA',
              color: '#B91C1C',
              fontSize: '13px',
              fontWeight: 600,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '8px',
            }}
          >
            <span>{actionNotice}</span>
            <button
              type="button"
              onClick={() => setActionNotice(null)}
              style={{ background: 'none', border: 'none', color: '#B91C1C', fontWeight: 800, cursor: 'pointer' }}
            >
              ✕
            </button>
          </div>
        )}
        {/* ── Status Hero Header matching Android statusHeaderWrap ── */}
        <div className="tracker-status-hero-card">
          {isCancelled ? (
            <div className="status-hero-main cancelled">
              <div className="status-hero-icon-circle red">
                <XCircle size={56} color="#EF4444" />
              </div>
              <h2 className="status-hero-title red">
                {lang === 'ta' ? 'ஆர்டர் ரத்து செய்யப்பட்டது' : 'Order Cancelled'}
              </h2>
              <p className="status-hero-sub">
                {order.cancel_reason || (lang === 'ta' ? 'இந்த ஆர்டர் ரத்து செய்யப்பட்டுள்ளது.' : 'This order has been cancelled.')}
              </p>
            </div>
          ) : (
            <div className="status-hero-main">
              <div className="status-hero-icon-circle" style={{ backgroundColor: `${activeStepConfig.color}15` }}>
                <activeStepConfig.icon size={56} color={activeStepConfig.color} />
              </div>
              <h2 className="status-hero-title">
                {lang === 'ta' ? activeStepConfig.labelTa : activeStepConfig.label}
              </h2>
              <p className="status-hero-sub">
                {lang === 'ta' ? 'ஆர்டர் எண்' : 'Order'} #{order.id.slice(0, 8).toUpperCase()} • {order.store_name || 'Store'}
              </p>
            </div>
          )}
        </div>

        {/* ── Refund Banner Card for Cancelled Orders ── */}
        {isCancelled && (
          <div className="tracker-refund-banner-card">
            {isRefunded ? (
              <div className="refund-banner-inner success">
                <div className="refund-icon-box green">
                  <RotateCcw size={22} color="#16A34A" />
                </div>
                <div className="refund-banner-text">
                  <h4 className="refund-banner-title green">Refund Processed</h4>
                  <p className="refund-banner-desc">
                    ₹{order.total.toFixed(2)} has been refunded to your original payment method.
                  </p>
                </div>
              </div>
            ) : isPaid ? (
              <div className="refund-banner-inner caution">
                <div className="refund-icon-box amber">
                  <AlertTriangle size={22} color="#D97706" />
                </div>
                <div className="refund-banner-text">
                  <h4 className="refund-banner-title amber">Caution: Refund Information</h4>
                  <p className="refund-banner-desc">
                    Your money will be refunded within 2 working days. If not received within 2 days, please contact customer care.
                  </p>
                  <a
                    href="tel:9715749855"
                    className="refund-phone-link"
                    onClick={(e) => {
                      if (onOpenSupport) {
                        e.preventDefault();
                        onOpenSupport();
                      }
                    }}
                  >
                    <PhoneCall size={14} />
                    <span>Contact Customer Care: 9715749855</span>
                  </a>
                </div>
              </div>
            ) : (
              <div className="refund-banner-inner info">
                <div className="refund-icon-box slate">
                  <AlertTriangle size={22} color="#64748B" />
                </div>
                <div className="refund-banner-text">
                  <p className="refund-banner-desc">
                    This Cash on Delivery order was cancelled. No refund is required as no payment was collected.
                  </p>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ── Payment Status Cards matching Android paymentStatusCard ── */}
        {isPaid && !isCancelled && (
          <div className="tracker-payment-badge-card paid">
            <div className="payment-badge-icon green">
              <CheckCircle2 size={22} color="#059669" />
            </div>
            <div className="payment-badge-info">
              <h5 className="payment-badge-title green">Paid Online</h5>
              <p className="payment-badge-sub">
                Verified via {order.payment_method?.toUpperCase() || 'ONLINE'} (₹{order.total.toFixed(2)})
              </p>
            </div>
          </div>
        )}

        {isFailed && (
          <div className="tracker-payment-badge-card failed">
            <div className="payment-badge-icon red">
              <AlertTriangle size={22} color="#DC2626" />
            </div>
            <div className="payment-badge-info">
              <h5 className="payment-badge-title red">Payment Failed</h5>
              <p className="payment-badge-sub">Online payment was not completed. Pay via COD or retry.</p>
            </div>
          </div>
        )}

        {isCod && !isPaid && !isCancelled && (
          <div className="tracker-payment-badge-card cod">
            <div className="payment-badge-icon amber">
              <Banknote size={22} color="#D97706" />
            </div>
            <div className="payment-badge-info">
              <h5 className="payment-badge-title amber">Cash on Delivery (COD)</h5>
              <p className="payment-badge-sub">Please pay ₹{order.total.toFixed(2)} in cash when your delivery arrives.</p>
            </div>
          </div>
        )}

        {/* ── Stepper matching Android stepperContainer ── */}
        {!isCancelled && (
          <div className="tracker-stepper-card">
            <h4 className="tracker-card-heading">
              {lang === 'ta' ? 'நேரலை ஆர்டர் நிலை' : 'Live Order Progress'}
            </h4>
            <div className="tracker-stepper-list">
              {STEPS.map((step, idx) => {
                const info = STEP_LABELS[step];
                const isCompleted = idx <= currentStepIdx;
                const isCurrent = idx === currentStepIdx;
                const StepIcon = info.icon;
                const timestamp = (order as any)[`${step}_at`];

                return (
                  <div key={step} className={`tracker-step-row ${isCompleted ? 'completed' : ''} ${isCurrent ? 'current' : ''}`}>
                    <div className="tracker-step-col">
                      <div
                        className="tracker-step-icon-wrap"
                        style={{
                          backgroundColor: isCompleted ? info.color : '#E2E8F0',
                          color: isCompleted ? '#FFFFFF' : '#94A3B8',
                        }}
                      >
                        <StepIcon size={18} />
                      </div>
                      {idx < STEPS.length - 1 && (
                        <div
                          className="tracker-step-connector"
                          style={{
                            backgroundColor: idx < currentStepIdx ? info.color : '#E2E8F0',
                          }}
                        />
                      )}
                    </div>
                    <div className="tracker-step-content">
                      <div className="tracker-step-label-row">
                        <span className={`tracker-step-label ${isCompleted ? 'active' : ''}`}>
                          {lang === 'ta' ? info.labelTa : info.label}
                        </span>
                        {isCurrent && (
                          <span className="tracker-step-pulse-chip">In progress</span>
                        )}
                      </div>
                      <span className="tracker-step-time">
                        {timestamp ? formatTime(timestamp) : isCurrent ? 'Active now' : 'Pending'}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* ── Delivery Partner Card matching Android lines 493-520 ── */}
        {order.driver_id && !isCancelled && (
          <div className="tracker-driver-card">
            <div className="tracker-driver-avatar">
              <Bike size={22} color="#9E00B5" aria-hidden="true" />
            </div>
            <div className="tracker-driver-info">
              <span className="tracker-driver-name">
                {order.driver_name || 'Assigned Partner'}
              </span>
              <div className="tracker-driver-rating-row">
                <Star size={14} color="#F59E0B" fill="#F59E0B" />
                <span className="driver-rating-num">{order.driver_rating ? Number(order.driver_rating).toFixed(1) : '4.8'}</span>
                <span className="driver-deliveries-count">• Verified Partner</span>
              </div>
              {order.driver_vehicle && (
                <span className="driver-vehicle-tag">
                  {order.driver_vehicle}
                </span>
              )}
            </div>
            {order.driver_phone || (order as any).driver_contact ? (
              <a
                href={`tel:${order.driver_phone || (order as any).driver_contact}`}
                className="tracker-driver-call-btn"
                title="Call Delivery Partner"
              >
                <Phone size={18} color="#FFFFFF" />
              </a>
            ) : (
              <button
                className="tracker-driver-call-btn"
                onClick={() => setActionNotice(lang === 'ta' ? 'ஓட்டுநர் தொடர்பு எண் இன்னும் கிடைக்கவில்லை.' : 'Driver contact is not available yet.')}
                title="Driver contact pending"
              >
                <Phone size={18} color="#FFFFFF" />
              </button>
            )}
          </div>
        )}

        {/* ── Delivery Address Card ── */}
        <div className="tracker-address-card">
          <div className="tracker-address-header">
            <MapPin size={18} color="#9E00B5" aria-hidden="true" />
            <h4>{lang === 'ta' ? 'டெலிவரி முகவரி' : 'Delivery Address'}</h4>
          </div>
          <p className="tracker-address-text">{order.delivery_address}</p>
          {order.customer_phone && (
            <span className="tracker-address-phone">
              {lang === 'ta' ? 'தொடர்பு எண்' : 'Contact Phone'}: +91 {order.customer_phone}
            </span>
          )}
          {order.notes && (
            <div className="tracker-address-notes">
              <strong>Instructions:</strong> {order.notes}
            </div>
          )}
        </div>

        {/* ── Detailed Receipt Card matching Android receiptCard ── */}
        <div className="tracker-receipt-card">
          <div className="tracker-receipt-header">
            <h4 className="tracker-card-heading">
              {lang === 'ta' ? 'ரசீது & கட்டண விவரங்கள்' : 'Bill & Payment Details'}
            </h4>
            <span className="tracker-receipt-date">
              {new Date(order.created_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
            </span>
          </div>

          <div className="tracker-receipt-items">
            {order.items?.map((item: any, idx: number) => (
              <div key={idx} className="tracker-receipt-item-row">
                <span className="receipt-qty-badge">{item.qty || item.quantity}x</span>
                <span className="receipt-item-title">{item.name}</span>
                <span className="receipt-item-price">
                  ₹{(Number(item.price) * Number(item.qty || item.quantity)).toFixed(2)}
                </span>
              </div>
            ))}
          </div>

          <div className="tracker-receipt-divider dashed" />

          <div className="tracker-receipt-totals">
            <div className="receipt-calc-row">
              <span>{lang === 'ta' ? 'பொருட்கள் தொகை' : 'Item Subtotal'}</span>
              <span>₹{order.subtotal.toFixed(2)}</span>
            </div>

            {order.offer_discount != null && order.offer_discount > 0 && (
              <div className="receipt-calc-row green">
                <span>{lang === 'ta' ? 'சலுகை தள்ளுபடி' : 'Offer Discount'}</span>
                <span>-₹{order.offer_discount.toFixed(2)}</span>
              </div>
            )}

            <div className="receipt-calc-row">
              <span>{lang === 'ta' ? 'டெலிவரி கட்டணம்' : 'Delivery Fee'}</span>
              <span>₹{order.delivery_fee.toFixed(2)}</span>
            </div>

            {order.gst != null && order.gst > 0 && (
              <div className="receipt-calc-row">
                <span>GST (18% on delivery)</span>
                <span>₹{order.gst.toFixed(2)}</span>
              </div>
            )}
          </div>

          <div className="tracker-receipt-divider dashed" />

          <div className="tracker-grand-total-row">
            <span className="grand-total-label">{lang === 'ta' ? 'மொத்த தொகை' : 'Grand Total'}</span>
            <span className="grand-total-val">₹{order.total.toFixed(2)}</span>
          </div>

          {/* Payment Metadata Footer */}
          <div className="tracker-payment-metadata">
            <div className="meta-row">
              <span className="meta-label">Payment Method</span>
              <span className="meta-val">{order.payment_method === 'cod' ? 'Cash on Delivery' : 'UPI / Cashfree'}</span>
            </div>
            <div className="meta-row">
              <span className="meta-label">Payment Status</span>
              <span className={`meta-val ${order.payment_status === 'paid' ? 'green' : order.payment_status === 'refunded' ? 'blue' : ''}`}>
                {order.payment_status?.toUpperCase() || 'PENDING'}
              </span>
            </div>
            {order.payment_ref && (
              <div className="meta-row">
                <span className="meta-label">Reference ID</span>
                <span className="meta-val mono">{order.payment_ref}</span>
              </div>
            )}
          </div>
        </div>

        {/* ── Cancel Order / Reorder Action ── */}
        {canCancel ? (
          <div className="tracker-cancel-action-box">
            <button
              className="tracker-cancel-btn"
              onClick={() => setShowCancelModal(true)}
            >
              {lang === 'ta' ? 'ஆர்டரை ரத்து செய்' : 'Cancel Order'}
            </button>
          </div>
        ) : (
          <div className="tracker-cancel-action-box">
            <button
              type="button"
              className="order-btn-primary"
              style={{ width: '100%', justifyContent: 'center', padding: '12px 16px', borderRadius: '14px' }}
              disabled={reordering}
              onClick={async () => {
                setReordering(true);
                setActionNotice(null);
                try {
                  const res = await CatalogService.prepareReorder(order);
                  if (!res.success || !res.store || !res.matched) {
                    setActionNotice(res.message || 'Unable to reorder right now.');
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
                  setCartOpen(true);
                } finally {
                  setReordering(false);
                }
              }}
            >
              <RotateCcw size={16} />
              <span>{reordering ? (lang === 'ta' ? 'சேர்க்கிறது...' : 'Adding to cart...') : (lang === 'ta' ? 'மீண்டும் ஆர்டர் செய்க' : 'Reorder Items')}</span>
            </button>
          </div>
        )}
      </div>

      {/* ── Cancellation Confirmation Modal matching Android CancelConfirmModal ── */}
      {showCancelModal && (
        <div className="cancel-modal-overlay" onClick={() => setShowCancelModal(false)}>
          <div className="cancel-modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="cancel-modal-icon-circle">
              <AlertTriangle size={32} color="#EF4444" />
            </div>

            <h3 className="cancel-modal-title">
              {lang === 'ta' ? 'ஆர்டரை ரத்து செய்ய விரும்புகிறீர்களா?' : 'Cancel Order?'}
            </h3>
            <p className="cancel-modal-subtitle">
              {lang === 'ta' ? 'தயவுசெய்து ரத்து செய்வதற்கான காரணத்தை தேர்வு செய்யவும்.' : 'Let us know why you are cancelling.'}
            </p>

            {isPaid && (
              <div className="cancel-caution-banner">
                <div className="caution-header">
                  <AlertTriangle size={18} color="#D97706" />
                  <strong>Caution: Refund Information</strong>
                </div>
                <p>
                  Your money will be refunded within 2 working days. If not received within 2 days, please contact customer care.
                </p>
              </div>
            )}

            <div className="cancel-reasons-list">
              {CANCEL_REASONS.map((r) => (
                <label key={r} className="cancel-reason-option">
                  <input
                    type="radio"
                    name="cancelReason"
                    value={r}
                    checked={cancelReason === r}
                    onChange={() => setCancelReason(r)}
                  />
                  <span>{r}</span>
                </label>
              ))}
            </div>

            <div className="cancel-modal-actions">
              <button
                type="button"
                className="cancel-keep-btn"
                onClick={() => setShowCancelModal(false)}
                disabled={cancelling}
              >
                {lang === 'ta' ? 'ஆர்டரை வைத்திருக்கவும்' : 'Keep Order'}
              </button>
              <button
                type="button"
                className="cancel-confirm-btn"
                onClick={handleConfirmCancel}
                disabled={cancelling}
              >
                {cancelling ? '...' : lang === 'ta' ? 'ஆர்டரை ரத்து செய்' : 'Cancel Order'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Post-Delivery Review Modal ── */}
      <FoodReviewModal
        visible={showReviewModal}
        orderId={order.id}
        storeId={order.store_id}
        storeName={order.store_name || 'Restaurant'}
        driverId={order.driver_id}
        driverName={order.driver_name || 'Delivery Partner'}
        userId={order.user_id}
        onClose={() => setShowReviewModal(false)}
        onSubmitSuccess={() => {
          setOrder((prev) => ({ ...prev, is_reviewed: true }));
          setShowReviewModal(false);
        }}
      />
    </div>
  );
};
