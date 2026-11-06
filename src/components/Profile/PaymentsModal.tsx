import React, { useEffect, useState, useCallback } from 'react';
import { supabase } from '../../config/supabase';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import {
  X,
  CreditCard,
  CheckCircle,
  ShieldCheck,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  RefreshCw,
  AlertCircle,
} from 'lucide-react';

export interface PaymentOrder {
  id: string;
  created_at: string;
  total: number;
  status: string;
  payment_method: string | null;
  payment_status: string | null;
  payment_ref: string | null;
  razorpay_payment_id?: string | null;
  store_id?: string | null;
  customer_name?: string | null;
}

interface PaymentsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onViewOrderDetails?: (orderId: string) => void;
}

export const PaymentsModal: React.FC<PaymentsModalProps> = ({
  isOpen,
  onClose,
  onViewOrderDetails,
}) => {
  const { user } = useAuth();
  const { lang, t } = useLanguage();

  const [payments, setPayments] = useState<PaymentOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const fetchPayments = useCallback(async () => {
    if (!user?.id) {
      setPayments([]);
      setLoading(false);
      setRefreshing(false);
      return;
    }

    setErrorMessage(null);
    try {
      const { data, error } = await supabase
        .from('orders')
        .select(
          'id, created_at, total, status, payment_method, payment_status, payment_ref, razorpay_payment_id, store_id, customer_name'
        )
        .eq('user_id', user.id)
        .eq('payment_status', 'paid')
        .order('created_at', { ascending: false });

      if (error) {
        throw error;
      }

      setPayments((data as PaymentOrder[]) || []);
    } catch (err: any) {
      console.warn('[PaymentsModal] Failed to fetch payments:', err?.message || err);
      setErrorMessage(
        lang === 'ta'
          ? 'கட்டண வரலாற்றை ஏற்றுவதில் பிழை ஏற்பட்டது. மீண்டும் முயற்சிக்கவும்.'
          : 'Failed to load payment history. Please try again.'
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [user?.id, lang]);

  useEffect(() => {
    if (isOpen) {
      setLoading(true);
      fetchPayments();
    }
  }, [isOpen, fetchPayments]);

  if (!isOpen) return null;

  const totalSpent = payments.reduce(
    (acc, curr) => acc + (Number(curr.total) || 0),
    0
  );

  const formatDate = (isoString: string) => {
    try {
      const d = new Date(isoString);
      return d.toLocaleDateString(lang === 'ta' ? 'ta-IN' : 'en-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return isoString;
    }
  };

  const handleRefresh = () => {
    setRefreshing(true);
    fetchPayments();
  };

  const toggleExpand = (id: string) => {
    setExpandedId(prev => (prev === id ? null : id));
  };

  return (
    <div className="modal-backdrop-inner" onClick={onClose}>
      <div
        className="payments-modal-sheet"
        onClick={e => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
      >
        {/* Modal Header */}
        <div className="payments-modal-header">
          <div className="payments-header-title-box">
            <CreditCard size={20} className="payments-header-icon" />
            <h3 className="payments-title">
              {lang === 'ta' ? 'கட்டணங்கள் & ரசீதுகள்' : 'Payments & Receipts'}
            </h3>
          </div>
          <div className="payments-header-actions">
            <button
              className={`payments-refresh-btn ${refreshing ? 'spinning' : ''}`}
              onClick={handleRefresh}
              title={lang === 'ta' ? 'புதுப்பி' : 'Refresh'}
              aria-label="Refresh"
            >
              <RefreshCw size={17} />
            </button>
            <button
              className="payments-close-btn"
              onClick={onClose}
              aria-label="Close"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <div className="payments-modal-content">
          {loading ? (
            <div className="payments-center-state">
              <div className="payments-loading-spinner" />
              <p className="payments-loading-txt">
                {lang === 'ta'
                  ? 'கட்டண வரலாறு ஏற்றப்படுகிறது...'
                  : 'Loading payment history...'}
              </p>
            </div>
          ) : errorMessage ? (
            <div className="payments-center-state">
              <AlertCircle size={40} color="#EF4444" style={{ marginBottom: 12 }} />
              <p className="payments-error-txt">{errorMessage}</p>
              <button className="payments-retry-btn" onClick={fetchPayments}>
                {t('common.retry') || 'Retry'}
              </button>
            </div>
          ) : !user ? (
            <div className="payments-empty-state">
              <div className="payments-icon-ring">
                <CreditCard size={38} color="#0066FF" />
              </div>
              <h4 className="payments-empty-title">
                {lang === 'ta' ? 'உள்நுழையவும்' : 'Please Sign In'}
              </h4>
              <p className="payments-empty-desc">
                {lang === 'ta'
                  ? 'உங்கள் கட்டண ரசீதுகளைப் பார்க்க உள்நுழையவும்.'
                  : 'Sign in to view your verified paid orders and payment receipts.'}
              </p>
            </div>
          ) : payments.length === 0 ? (
            <div className="payments-empty-state">
              <div className="payments-icon-ring">
                <CreditCard size={38} color="#0066FF" />
              </div>
              <h4 className="payments-empty-title">
                {lang === 'ta'
                  ? 'இன்னும் கட்டண ரசீதுகள் இல்லை'
                  : 'No Payment Receipts Yet'}
              </h4>
              <p className="payments-empty-desc">
                {lang === 'ta'
                  ? 'UPI அல்லது ஆன்லைன் கட்டணம் மூலம் ஆர்டர் முடித்தவுடன், உங்கள் ரசீதுகள் இங்கே தோன்றும்.'
                  : 'When you complete an order using UPI or Online Payment, your receipts and transaction audit trail will appear here.'}
              </p>
            </div>
          ) : (
            <>
              {/* Summary Card */}
              <div className="payments-summary-card">
                <div className="payments-summary-info">
                  <span className="payments-summary-label">
                    {lang === 'ta'
                      ? 'ஆன்லைனில் செலுத்திய மொத்த தொகை'
                      : 'Total Paid Online'}
                  </span>
                  <span className="payments-summary-amount">
                    ₹{totalSpent.toFixed(0)}
                  </span>
                </div>
                <div className="payments-summary-badge">
                  <ShieldCheck size={18} color="#16A34A" />
                  <span className="payments-summary-badge-txt">
                    {payments.length}{' '}
                    {lang === 'ta' ? 'சரிபார்க்கப்பட்டது' : 'Verified'}
                  </span>
                </div>
              </div>

              {/* Transactions List */}
              <div className="payments-list">
                {payments.map(item => {
                  const isExpanded = expandedId === item.id;
                  const refNumber =
                    item.razorpay_payment_id ||
                    item.payment_ref ||
                    `ORD-${item.id.slice(0, 8).toUpperCase()}`;

                  return (
                    <div
                      key={item.id}
                      className={`payment-record-card ${isExpanded ? 'expanded' : ''}`}
                    >
                      <button
                        className="payment-record-header"
                        onClick={() => toggleExpand(item.id)}
                        aria-expanded={isExpanded}
                      >
                        <div className="payment-icon-wrap">
                          <CheckCircle size={20} color="#16A34A" />
                        </div>
                        <div className="payment-card-info">
                          <h4 className="payment-order-id">
                            Order #{item.id.slice(0, 8).toUpperCase()}
                          </h4>
                          <span className="payment-card-date">
                            {formatDate(item.created_at)}
                          </span>
                        </div>
                        <div className="payment-amount-wrap">
                          <span className="payment-amount-txt">
                            ₹{(Number(item.total) || 0).toFixed(0)}
                          </span>
                          <span className="payment-paid-chip">PAID</span>
                        </div>
                        <div className="payment-chevron">
                          {isExpanded ? (
                            <ChevronUp size={18} color="#64748B" />
                          ) : (
                            <ChevronDown size={18} color="#64748B" />
                          )}
                        </div>
                      </button>

                      {isExpanded && (
                        <div className="payment-expanded-details">
                          <div className="payment-detail-row">
                            <span className="detail-row-label">
                              {lang === 'ta' ? 'கட்டண முறை' : 'Payment Method'}
                            </span>
                            <span className="detail-row-val">
                              {item.payment_method?.toUpperCase() || 'ONLINE / UPI'}
                            </span>
                          </div>

                          <div className="payment-detail-row">
                            <span className="detail-row-label">
                              {lang === 'ta' ? 'குறிப்பு எண்' : 'Reference ID'}
                            </span>
                            <span
                              className="detail-row-val detail-mono"
                              title={refNumber}
                            >
                              {refNumber}
                            </span>
                          </div>

                          <div className="payment-detail-row">
                            <span className="detail-row-label">
                              {lang === 'ta' ? 'ஆர்டர் நிலை' : 'Order Status'}
                            </span>
                            <span className="detail-row-val status-capitalize">
                              {item.status.replace(/_/g, ' ')}
                            </span>
                          </div>

                          {onViewOrderDetails && (
                            <button
                              className="payment-view-order-btn"
                              onClick={() => {
                                onClose();
                                onViewOrderDetails(item.id);
                              }}
                            >
                              <ExternalLink size={14} style={{ marginRight: 6 }} />
                              <span>
                                {lang === 'ta'
                                  ? 'ஆர்டர் விவரங்களைக் காண்க'
                                  : 'View Order Details'}
                              </span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
