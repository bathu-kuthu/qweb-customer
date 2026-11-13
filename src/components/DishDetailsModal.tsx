import React from 'react';
import { CatalogItem } from '../types';
import { X, Star, Plus, Minus, ShoppingBag, Heart, Sparkles, CheckCircle2 } from 'lucide-react';
import { useWishlist } from '../context/WishlistContext';

interface DishDetailsModalProps {
  item: CatalogItem | null;
  onClose: () => void;
  onAddToCart: (item: CatalogItem, qty: number) => void;
  currentQuantity?: number;
}

export const DishDetailsModal: React.FC<DishDetailsModalProps> = ({
  item,
  onClose,
  onAddToCart,
  currentQuantity = 0,
}) => {
  const [qty, setQty] = React.useState(currentQuantity > 0 ? currentQuantity : 1);
  const { isInWishlist, toggleWishlist } = useWishlist();

  React.useEffect(() => {
    setQty(currentQuantity > 0 ? currentQuantity : 1);
  }, [item?.id, currentQuantity]);

  if (!item) return null;

  const isFav = isInWishlist(item.id);

  const handleAdd = () => {
    onAddToCart(item, qty);
    onClose();
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="dish-modal-sheet" onClick={e => e.stopPropagation()}>
        {/* Close Button */}
        <button className="modal-close-icon" onClick={onClose} aria-label="Close">
          <X size={20} />
        </button>

        {/* Dish Image */}
        <div className="dish-modal-hero">
          <img
            src={item.imageUrl || 'https://images.unsplash.com/photo-1542838132-92c53300491e?w=500&auto=format&fit=crop&q=80'}
            alt={item.name}
          />
          <button
            className={'dish-modal-fav ' + (isFav ? 'active' : '')}
            onClick={() => toggleWishlist(item.id)}
            title="Add to Wishlist"
          >
            <Heart size={20} fill={isFav ? '#EF4444' : 'none'} color={isFav ? '#EF4444' : '#fff'} />
          </button>
          <div className="veg-badge-wrap">
            <span className={'veg-dot-badge ' + (item.isVeg ? 'veg' : 'non-veg')}>
              <span className="dot" />
            </span>
            <span className="veg-text">{item.isVeg ? 'Pure Veg' : 'Non-Veg'}</span>
          </div>
        </div>

        {/* Dish Details */}
        <div className="dish-modal-body">
          <div className="dish-modal-header">
            <div>
              <h2 className="dish-modal-title">{item.name}</h2>
              {item.nameTa && <div className="dish-modal-sub">{item.nameTa}</div>}
              {item.storeName && <div className="dish-store-tag">by {item.storeName}</div>}
            </div>
            <div className="dish-modal-price">
              <span className="price-curr">₹{item.price}</span>
              {item.originalPrice && <span className="price-orig">₹{item.originalPrice}</span>}
            </div>
          </div>

          {/* Rating and orders */}
          <div className="dish-meta-chips">
            <span className="rating-chip">
              <Star size={14} fill="#FFB800" color="#FFB800" />
              <span>{item.rating || 4.7}</span>
            </span>
            <span className="orders-chip">
              <Sparkles size={14} color="#9E00B5" />
              <span>{item.orderCount || 100}+ orders</span>
            </span>
            {item.discountPercentage && (
              <span className="discount-chip">{item.discountPercentage}% OFF</span>
            )}
          </div>

          {/* Description */}
          <div className="dish-modal-desc-box">
            <h4>Description</h4>
            <p>{item.description}</p>
          </div>

          {/* Ingredients if any */}
          {item.ingredients && item.ingredients.length > 0 && (
            <div className="dish-ingredients-box">
              <h4>Key Ingredients</h4>
              <div className="ingredients-pills">
                {item.ingredients.map((ing, i) => (
                  <span key={i} className="ingredient-pill">
                    <CheckCircle2 size={13} color="#9E00B5" />
                    {ing}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Footer with Qty and Add to Cart */}
          <div className="dish-modal-footer">
            <div className="qty-counter-large">
              <button onClick={() => setQty(Math.max(1, qty - 1))} aria-label="Decrease">
                <Minus size={18} />
              </button>
              <span className="qty-val">{qty}</span>
              <button onClick={() => setQty(qty + 1)} aria-label="Increase">
                <Plus size={18} />
              </button>
            </div>

            <button className="add-cart-large-btn" onClick={handleAdd}>
              <ShoppingBag size={20} />
              <span>Add to Cart • ₹{item.price * qty}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};