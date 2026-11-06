import React from 'react';
import { useCart } from '../../context/CartContext';
import { useLanguage } from '../../context/LanguageContext';
import { UtensilsCrossed, ShoppingBag, X } from 'lucide-react';

export const CartConflictModal: React.FC = () => {
  const { conflictInfo, confirmReplaceCart, cancelReplaceCart } = useCart();
  const { lang } = useLanguage();

  if (!conflictInfo || !conflictInfo.isOpen) return null;

  const isGrocery = conflictInfo.pendingDomain === 'grocery';
  const entityType = isGrocery
    ? (lang === 'ta' ? 'மளிகைக் கடை' : 'store')
    : (lang === 'ta' ? 'உணவகம்' : 'restaurant');

  return (
    <div className="conflict-modal-overlay" onClick={cancelReplaceCart}>
      <div className="conflict-modal-card" onClick={e => e.stopPropagation()}>
        {/* Top Handle bar matching Android bottom sheet / modal */}
        <div className="conflict-modal-handle" />

        <button className="conflict-close-btn" onClick={cancelReplaceCart} aria-label="Close">
          <X size={18} />
        </button>

        <div className="conflict-icon-wrap">
          <div className="conflict-icon-circle">
            {isGrocery ? (
              <ShoppingBag size={30} color="#9E00B5" />
            ) : (
              <UtensilsCrossed size={30} color="#9E00B5" />
            )}
          </div>
        </div>

        <h3 className="conflict-title">
          {lang === 'ta'
            ? `வேறு ${entityType}-ல் இருந்து பொருட்கள்`
            : `Items from another ${entityType}`}
        </h3>

        <div className="conflict-message">
          {lang === 'ta' ? (
            <p>
              உங்கள் கூடையில் ஏற்கனவே <strong className="conflict-highlight">{conflictInfo.existingStoreName}</strong>-ல் இருந்து பொருட்கள் உள்ளன.
              <br /><br />
              பழைய கூடையை அழித்துவிட்டு <strong className="conflict-highlight">{conflictInfo.newStoreName}</strong>-ல் இருந்து பொருட்கள் சேர்க்கவா?
            </p>
          ) : (
            <p>
              Your cart contains items from <strong className="conflict-highlight">{conflictInfo.existingStoreName}</strong>.
              <br /><br />
              Would you like to clear your current cart and add items from <strong className="conflict-highlight">{conflictInfo.newStoreName}</strong>?
            </p>
          )}
        </div>

        <div className="conflict-button-group">
          <button
            type="button"
            className="conflict-confirm-btn"
            onClick={confirmReplaceCart}
          >
            {lang === 'ta' ? 'கூடையை அழித்து சேர்' : 'Clear Cart & Add'}
          </button>

          <button
            type="button"
            className="conflict-cancel-btn"
            onClick={cancelReplaceCart}
          >
            {lang === 'ta' ? 'ரத்து செய்' : 'Cancel'}
          </button>
        </div>
      </div>
    </div>
  );
};
