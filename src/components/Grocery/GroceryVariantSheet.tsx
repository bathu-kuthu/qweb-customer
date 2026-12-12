import React from 'react';
import { Minus, Plus, X } from 'lucide-react';
import {
  UnifiedGroceryParentProduct,
  UnifiedGroceryProduct,
  withCloudinaryWidth,
} from '../../services/groceryCatalogService';

interface GroceryVariantSheetProps {
  parent: UnifiedGroceryParentProduct | null;
  lang: 'en' | 'ta';
  cartQtyMap: Map<string, number>;
  onClose: () => void;
  onAdd: (variant: UnifiedGroceryProduct) => void;
  onUpdateQty: (variant: UnifiedGroceryProduct, delta: number) => void;
}

export const GroceryVariantSheet: React.FC<GroceryVariantSheetProps> = ({
  parent,
  lang,
  cartQtyMap,
  onClose,
  onAdd,
  onUpdateQty,
}) => {
  if (!parent) return null;

  const def = parent.defaultVariant;
  const title = lang === 'ta' && def.nameTa ? def.nameTa : def.name;
  const heroUrl = withCloudinaryWidth(def.imageUrlLarge || def.imageUrl, 200);

  return (
    <div
      className="qg-sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`${title} pack sizes`}
      onClick={onClose}
    >
      <div className="qg-sheet-panel" onClick={(e) => e.stopPropagation()}>
        <div className="qg-sheet-handle" aria-hidden="true" />
        <div className="qg-sheet-head">
          <img src={heroUrl} alt={title} className="qg-sheet-thumb" />
          <div className="qg-sheet-head-meta">
            <span className="qg-sheet-brand">{def.brand || def.categoryName}</span>
            <h2 className="qg-sheet-title">{title}</h2>
            <span className="qg-sheet-sub">
              {parent.variants.length}{' '}
              {lang === 'ta' ? 'அளவுகள் உள்ளன' : 'pack sizes available'}
            </span>
          </div>
          <button
            type="button"
            className="qg-sheet-close"
            aria-label="Close pack selector"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>

        <div className="qg-sheet-list">
          {parent.variants.map((variant) => {
            const qty = cartQtyMap.get(variant.id) || 0;
            const hasDiscount =
              variant.mrp != null &&
              Number.isFinite(variant.mrp) &&
              variant.mrp > variant.sellingPrice;
            const pct = hasDiscount
              ? Math.round(((Number(variant.mrp) - variant.sellingPrice) / Number(variant.mrp)) * 100)
              : 0;

            return (
              <div key={variant.id} className="qg-sheet-row">
                <div className="qg-sheet-row-left">
                  <div className="qg-sheet-unit-row">
                    <span className="qg-sheet-unit">{variant.unit}</span>
                    {hasDiscount && pct >= 1 && (
                      <span className="qg-sheet-off-pill">{pct}% OFF</span>
                    )}
                  </div>
                  <div className="qg-sheet-price-row">
                    <span className="qg-sheet-sell">₹{variant.sellingPrice}</span>
                    {hasDiscount && (
                      <span className="qg-sheet-mrp">₹{variant.mrp}</span>
                    )}
                  </div>
                </div>

                <div className="qg-sheet-row-right">
                  {qty > 0 ? (
                    <div className="qg-stepper" role="group" aria-label={`Quantity of ${variant.unit}`}>
                      <button
                        type="button"
                        className="qg-step-btn"
                        aria-label="Decrease quantity"
                        onClick={() => onUpdateQty(variant, -1)}
                      >
                        <Minus size={14} strokeWidth={2.5} />
                      </button>
                      <span className="qg-step-val">{qty}</span>
                      <button
                        type="button"
                        className="qg-step-btn"
                        aria-label="Increase quantity"
                        onClick={() => onUpdateQty(variant, 1)}
                      >
                        <Plus size={14} strokeWidth={2.5} />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="qg-add-btn"
                      onClick={() => onAdd(variant)}
                    >
                      ADD
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

