import React, { useState } from 'react';
import { ChevronDown, Minus, Plus } from 'lucide-react';
import {
  UnifiedGroceryParentProduct,
  UnifiedGroceryProduct,
  withCloudinaryWidth,
} from '../../services/groceryCatalogService';

interface GroceryProductCardProps {
  product: UnifiedGroceryProduct;
  parent?: UnifiedGroceryParentProduct;
  lang: 'en' | 'ta';
  quantityInCart: number;
  cartQtyMap?: Map<string, number>;
  compact?: boolean;
  onAdd: (product: UnifiedGroceryProduct) => void;
  onUpdateQty: (product: UnifiedGroceryProduct, delta: number) => void;
  onOpenVariants?: (parent: UnifiedGroceryParentProduct) => void;
}

export const GroceryProductCard: React.FC<GroceryProductCardProps> = ({
  product,
  parent,
  lang,
  quantityInCart,
  cartQtyMap,
  compact = false,
  onAdd,
  onUpdateQty,
  onOpenVariants,
}) => {
  const [imgLoaded, setImgLoaded] = useState(false);

  const variants = parent?.variants || [product];
  const hasVariants = variants.length > 1 && Boolean(onOpenVariants);

  // If the customer already added a non-default variant into cart, reflect that active variant on the card
  const activeInCartVariant =
    hasVariants && cartQtyMap
      ? variants.find((v) => (cartQtyMap.get(v.id) || 0) > 0) || product
      : product;

  const activeQty = hasVariants && cartQtyMap
    ? cartQtyMap.get(activeInCartVariant.id) || 0
    : quantityInCart;

  const displayName =
    lang === 'ta' && activeInCartVariant.nameTa
      ? activeInCartVariant.nameTa
      : activeInCartVariant.name;

  const hasDiscount =
    activeInCartVariant.mrp != null &&
    Number.isFinite(activeInCartVariant.mrp) &&
    activeInCartVariant.mrp > activeInCartVariant.sellingPrice;
  const discountPct = hasDiscount
    ? Math.round(
        ((Number(activeInCartVariant.mrp) - activeInCartVariant.sellingPrice) /
          Number(activeInCartVariant.mrp)) *
          100
      )
    : 0;

  const thumbUrl = withCloudinaryWidth(activeInCartVariant.imageUrl, 200);
  const detailUrl = withCloudinaryWidth(
    activeInCartVariant.imageUrlLarge || activeInCartVariant.imageUrl,
    600
  );

  const handleOpenSheet = () => {
    if (parent && onOpenVariants) {
      onOpenVariants(parent);
    }
  };

  return (
    <article
      className={`qg-card ${compact ? 'is-compact' : ''}`}
      aria-label={displayName}
    >
      <div
        className="qg-card-media"
        style={
          activeInCartVariant.blurDataUrl && !imgLoaded
            ? {
                backgroundImage: `url(${activeInCartVariant.blurDataUrl})`,
                backgroundSize: 'cover',
                backgroundPosition: 'center',
              }
            : undefined
        }
      >
        <div className="qg-card-badges" aria-hidden={discountPct < 1}>
          <span
            className={`qg-veg-dot ${activeInCartVariant.isVeg ? 'veg' : 'egg'}`}
            title={activeInCartVariant.isVeg ? 'Vegetarian' : 'Egg / Non-Veg'}
          />
          {discountPct >= 1 ? (
            <span className="qg-off-badge">{discountPct}% OFF</span>
          ) : (
            <span />
          )}
        </div>

        <div
          className="qg-card-img-frame"
          onClick={hasVariants ? handleOpenSheet : undefined}
          role={hasVariants ? 'button' : undefined}
          tabIndex={hasVariants ? 0 : undefined}
          onKeyDown={
            hasVariants
              ? (e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleOpenSheet();
                  }
                }
              : undefined
          }
          aria-label={hasVariants ? `Choose pack size for ${displayName}` : undefined}
        >
          <img
            src={thumbUrl}
            srcSet={`${thumbUrl} 200w, ${detailUrl} 600w`}
            sizes={compact ? '(max-width: 640px) 30vw, 170px' : '(max-width: 640px) 44vw, 210px'}
            alt={displayName}
            loading="lazy"
            decoding="async"
            onLoad={() => setImgLoaded(true)}
            className={`qg-card-img ${imgLoaded ? 'is-loaded' : ''}`}
          />
        </div>
      </div>

      <div className="qg-card-body">
        <h3 className="qg-title-line" title={displayName}>
          {displayName}
        </h3>

        {hasVariants ? (
          <button
            type="button"
            className="qg-variant-pill"
            onClick={handleOpenSheet}
            title={`Choose pack size (${variants.length} options)`}
          >
            <span className="qg-variant-pill-txt">{activeInCartVariant.unit}</span>
            <ChevronDown size={12} strokeWidth={2.5} />
          </button>
        ) : (
          <span className="qg-unit-line" title={activeInCartVariant.unit}>
            {activeInCartVariant.unit}
          </span>
        )}

        <div className="qg-price-action-row">
          <div className="qg-price-col">
            <span className="qg-price-sell">₹{activeInCartVariant.sellingPrice}</span>
            {hasDiscount && (
              <span className="qg-price-mrp">₹{activeInCartVariant.mrp}</span>
            )}
          </div>

          {activeQty > 0 ? (
            <div className="qg-stepper" role="group" aria-label={`Quantity of ${displayName}`}>
              <button
                type="button"
                className="qg-step-btn"
                aria-label="Decrease quantity"
                onClick={() => onUpdateQty(activeInCartVariant, -1)}
              >
                <Minus size={14} strokeWidth={2.5} />
              </button>
              <span className="qg-step-val">{activeQty}</span>
              <button
                type="button"
                className="qg-step-btn"
                aria-label="Increase quantity"
                onClick={() => onUpdateQty(activeInCartVariant, 1)}
              >
                <Plus size={14} strokeWidth={2.5} />
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="qg-add-btn"
              onClick={() => onAdd(activeInCartVariant)}
            >
              ADD
            </button>
          )}
        </div>
      </div>
    </article>
  );
};
