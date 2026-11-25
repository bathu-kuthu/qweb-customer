import React from 'react';
import { useCart } from '../../context/CartContext';
import { useLanguage } from '../../context/LanguageContext';
import { UtensilsCrossed, ShoppingBag, MapPin, X } from 'lucide-react';

export const CartConflictModal: React.FC = () => {
  const { conflictInfo, confirmReplaceCart, cancelReplaceCart } = useCart();
  const { lang } = useLanguage();

  if (!conflictInfo || !conflictInfo.isOpen) return null;

  const isGrocery = conflictInfo.pendingDomain === 'grocery';
  const reason = conflictInfo.reason;

  const title =
    reason === 'max_stores'
      ? lang === 'ta'
        ? `அதிகபட்சம் ${conflictInfo.maxStores || 3} கடைகள் மட்டுமே`
        : `Maximum ${conflictInfo.maxStores || 3} Stores Per Delivery`
      : reason === 'too_far'
      ? lang === 'ta'
        ? 'கடைகள் சற்று தொலைவில் உள்ளன'
        : 'Store Is Outside Multi-Store Radius'
      : lang === 'ta'
      ? 'வேறு கடையில் இருந்து பொருட்கள்'
      : 'Items From Another Store';

  return (
    <div className="conflict-modal-overlay" onClick={cancelReplaceCart}>
      <div className="conflict-modal-card" onClick={e => e.stopPropagation()}>
        <div className="conflict-modal-handle" />

        <button className="conflict-close-btn" onClick={cancelReplaceCart} aria-label="Close">
          <X size={18} />
        </button>

        <div className="conflict-icon-wrap">
          <div className="conflict-icon-circle">
            {reason === 'too_far' ? (
              <MapPin size={28} color="#9E00B5" />
            ) : isGrocery ? (
              <ShoppingBag size={28} color="#9E00B5" />
            ) : (
              <UtensilsCrossed size={28} color="#9E00B5" />
            )}
          </div>
        </div>

        <h3 className="conflict-title">{title}</h3>

        <div className="conflict-message">
          {reason === 'max_stores' ? (
            <p>
              {lang === 'ta' ? (
                <>
                  உங்கள் கூடையில் ஏற்கனவே <strong className="conflict-highlight">{conflictInfo.existingStoreName}</strong> ({conflictInfo.maxStores || 3} கடைகள்) உள்ளன.
                  <br /><br />
                  பழைய கூடையை அழித்துவிட்டு <strong className="conflict-highlight">{conflictInfo.newStoreName}</strong>-ஐ சேர்க்கவா?
                </>
              ) : (
                <>
                  Your cart already has <strong className="conflict-highlight">{conflictInfo.existingStoreName}</strong> (up to {conflictInfo.maxStores || 3} stops per trip).
                  <br /><br />
                  Would you like to clear your current cart and start fresh with <strong className="conflict-highlight">{conflictInfo.newStoreName}</strong>?
                </>
              )}
            </p>
          ) : reason === 'too_far' ? (
            <p>
              {lang === 'ta' ? (
                <>
                  <strong className="conflict-highlight">{conflictInfo.newStoreName}</strong> உங்கள் தற்போதைய கடைகளிலிருந்து{' '}
                  <strong>{conflictInfo.interStoreDistanceKm} கி.மீ</strong> தொலைவில் உள்ளது (அதிகபட்சம் {conflictInfo.maxInterStoreKm || 4} கி.மீ).
                  <br /><br />
                  உணவு சூடாக வர பழைய கூடையை அழித்துவிட்டு புதிதாக ஆர்டர் செய்யவா?
                </>
              ) : (
                <>
                  <strong className="conflict-highlight">{conflictInfo.newStoreName}</strong> is{' '}
                  <strong>{conflictInfo.interStoreDistanceKm} km</strong> away from <strong className="conflict-highlight">{conflictInfo.existingStoreName}</strong> (max {conflictInfo.maxInterStoreKm || 4} km apart to keep deliveries fast &amp; fresh).
                  <br /><br />
                  Clear current cart and order from <strong className="conflict-highlight">{conflictInfo.newStoreName}</strong> instead?
                </>
              )}
            </p>
          ) : (
            <p>
              {lang === 'ta' ? (
                <>
                  உங்கள் கூடையில் ஏற்கனவே <strong className="conflict-highlight">{conflictInfo.existingStoreName}</strong> உள்ளது. பழைய கூடையை அழித்துவிட்டு{' '}
                  <strong className="conflict-highlight">{conflictInfo.newStoreName}</strong>-ஐ சேர்க்கவா?
                </>
              ) : (
                <>
                  Your cart contains items from <strong className="conflict-highlight">{conflictInfo.existingStoreName}</strong>. Clear your cart and add items from{' '}
                  <strong className="conflict-highlight">{conflictInfo.newStoreName}</strong>?
                </>
              )}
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
            {lang === 'ta' ? 'ரத்து செய்' : 'Keep Current Cart'}
          </button>
        </div>
      </div>
    </div>
  );
};
