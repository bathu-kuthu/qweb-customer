import React from 'react';
import { Home as HomeIcon, ShoppingBag, Tag, ReceiptText } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { useCart } from '../context/CartContext';
import { DomainType, Order } from '../types';

interface MobileBottomNavProps {
  currentDomain: DomainType;
  isViewingActiveOrder: boolean;
  activeOrder: Order | null;
  offersModalOpen: boolean;
  onNavigateHome: () => void;
  onOpenOffers: () => void;
  onNavigateOrders: () => void;
}

export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({
  currentDomain,
  isViewingActiveOrder,
  activeOrder,
  offersModalOpen,
  onNavigateHome,
  onOpenOffers,
  onNavigateOrders,
}) => {
  const { lang } = useLanguage();
  const { totalItems, isOpen: isCartOpen, setIsOpen: setCartOpen } = useCart();

  const isHomeActive = currentDomain === 'home' && !isViewingActiveOrder && !isCartOpen && !offersModalOpen;
  const isCartActive = isCartOpen;
  const isOffersActive = offersModalOpen;
  const isOrdersActive = (currentDomain === 'orders' || isViewingActiveOrder) && !isCartOpen && !offersModalOpen;

  return (
    <nav className="home-fixed-bottom-nav" aria-label="Bottom Navigation">
      <div className="bottom-nav-inner-container">
        {/* 1. Home */}
        <button
          type="button"
          className={`bottom-nav-link-btn ${isHomeActive ? 'active' : 'inactive'}`}
          onClick={onNavigateHome}
          aria-label="Home"
        >
          <HomeIcon size={20} />
          <span className="bottom-nav-label-txt">{lang === 'ta' ? 'முகப்பு' : 'Home'}</span>
        </button>

        {/* 2. Cart */}
        <button
          type="button"
          className={`bottom-nav-link-btn ${isCartActive ? 'active' : 'inactive'}`}
          onClick={() => setCartOpen(true)}
          aria-label="Cart"
        >
          <div className="bottom-nav-icon-relative">
            <ShoppingBag size={20} />
            {totalItems > 0 && (
              <span className="bottom-cart-count-pill">{totalItems}</span>
            )}
          </div>
          <span className="bottom-nav-label-txt">{lang === 'ta' ? 'கூடை' : 'Cart'}</span>
        </button>

        {/* 3. Offers */}
        <button
          type="button"
          className={`bottom-nav-link-btn ${isOffersActive ? 'active' : 'inactive'}`}
          onClick={onOpenOffers}
          aria-label="Offers"
        >
          <Tag size={20} />
          <span className="bottom-nav-label-txt">{lang === 'ta' ? 'சலுகைகள்' : 'Offers'}</span>
        </button>

        {/* 4. Orders */}
        <button
          type="button"
          className={`bottom-nav-link-btn ${isOrdersActive ? 'active' : 'inactive'}`}
          onClick={onNavigateOrders}
          aria-label="Orders"
        >
          <div className="bottom-nav-icon-relative">
            <ReceiptText size={20} />
            {activeOrder && <span className="bottom-active-dot" />}
          </div>
          <span className="bottom-nav-label-txt">{lang === 'ta' ? 'ஆர்டர்கள்' : 'Orders'}</span>
        </button>
      </div>
    </nav>
  );
};

