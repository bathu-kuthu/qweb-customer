import React, { useState } from 'react';
import { Star, Utensils, Store, Bike, X } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { CatalogService } from '../../services/catalogService';

interface FoodReviewModalProps {
  visible: boolean;
  orderId: string;
  storeId?: string;
  storeName?: string;
  driverId?: string | null;
  driverName?: string | null;
  userId: string;
  onClose: () => void;
  onSubmitSuccess?: () => void;
}

export const FoodReviewModal: React.FC<FoodReviewModalProps> = ({
  visible,
  orderId,
  storeId,
  storeName = 'Restaurant',
  driverId,
  driverName = 'Delivery Partner',
  userId,
  onClose,
  onSubmitSuccess,
}) => {
  const { lang } = useLanguage();

  const [foodRating, setFoodRating] = useState<number>(5);
  const [restaurantRating, setRestaurantRating] = useState<number>(5);
  const [driverRating, setDriverRating] = useState<number>(5);
  const [feedback, setFeedback] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!visible) return null;

  const renderStars = (currentVal: number, setVal: (n: number) => void) => {
    return (
      <div className="review-stars-row">
        {[1, 2, 3, 4, 5].map((star) => (
          <button
            key={star}
            type="button"
            className="review-star-btn"
            onClick={() => setVal(star)}
            aria-label={`Rate ${star} stars`}
          >
            <Star
              size={28}
              fill={star <= currentVal ? '#F59E0B' : 'transparent'}
              color={star <= currentVal ? '#F59E0B' : '#CBD5E1'}
            />
          </button>
        ))}
      </div>
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orderId || !storeId || !userId) return;

    try {
      setIsSubmitting(true);
      setErrorMsg(null);

      await CatalogService.submitOrderReview({
        order_id: orderId,
        user_id: userId,
        store_id: storeId,
        driver_id: driverId || null,
        food_rating: foodRating,
        restaurant_rating: restaurantRating,
        driver_rating: driverId ? driverRating : null,
        feedback: feedback.trim() || null,
      });

      onSubmitSuccess?.();
      onClose();
    } catch {
      setErrorMsg(lang === 'ta' ? 'கருத்தை சமர்ப்பிக்க முடியவில்லை. மீண்டும் முயற்சிக்கவும்.' : 'Unable to submit review right now. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="review-modal-overlay" onClick={onClose}>
      <div className="review-modal-sheet" onClick={(e) => e.stopPropagation()}>
        {/* Handle bar */}
        <div className="review-modal-handle" />

        <button className="review-modal-close" onClick={onClose} aria-label="Close">
          <X size={20} />
        </button>

        <div className="review-modal-header">
          <h3 className="review-modal-title">
            {lang === 'ta' ? 'உங்கள் உணவு அனுபவத்தை மதிப்பிடுங்கள்' : 'Rate your Food Experience'}
          </h3>
          <p className="review-modal-subtitle">
            {lang === 'ta'
              ? 'உங்கள் கருத்து எங்களுக்கு சிறந்த சேவையை வழங்க உதவும்.'
              : 'Your feedback helps us maintain top quality delivery.'}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="review-modal-body">
          {/* 1. Food Rating */}
          <div className="review-section">
            <div className="review-section-header">
              <Utensils size={18} color="#0A2E27" />
              <span>{lang === 'ta' ? 'உணவு தரம் & சுவை' : 'Food Quality & Taste'}</span>
            </div>
            {renderStars(foodRating, setFoodRating)}
          </div>

          {/* 2. Restaurant Rating */}
          <div className="review-section">
            <div className="review-section-header">
              <Store size={18} color="#0A2E27" />
              <span>{storeName}</span>
            </div>
            {renderStars(restaurantRating, setRestaurantRating)}
          </div>

          {/* 3. Driver Rating */}
          {driverId && (
            <div className="review-section">
              <div className="review-section-header">
                <Bike size={18} color="#0A2E27" />
                <span>{driverName}</span>
              </div>
              {renderStars(driverRating, setDriverRating)}
            </div>
          )}

          {/* Comments input */}
          <div className="review-input-box">
            <textarea
              className="review-textarea"
              placeholder={lang === 'ta' ? 'கருத்துக்களை உள்ளிடவும் (விரும்பினால்)...' : 'Write optional comments (e.g. food was hot, packaging was great)...'}
              rows={3}
              maxLength={300}
              value={feedback}
              onChange={(e) => setFeedback(e.target.value)}
            />
          </div>

          {errorMsg && <p className="review-error-txt">{errorMsg}</p>}

          <div className="review-modal-actions">
            <button
              type="submit"
              className="review-submit-btn"
              disabled={isSubmitting}
            >
              {isSubmitting
                ? '...'
                : lang === 'ta'
                ? 'கருத்தை சமர்ப்பி'
                : 'Submit Feedback'}
            </button>

            <button
              type="button"
              className="review-skip-btn"
              onClick={onClose}
              disabled={isSubmitting}
            >
              {lang === 'ta' ? 'பிறகு செய்' : 'Maybe Later'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
