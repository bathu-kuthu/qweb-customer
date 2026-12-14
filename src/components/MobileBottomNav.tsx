import React from 'react';
import { Home as HomeIcon, ShoppingBag, Sparkles, Tag, ReceiptText } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { useCart } from '../context/CartContext';
import { DomainType, Order } from '../types';

interface MobileBottomNavProps {
  currentDomain: DomainType;
  isViewingActiveOrder: boolean;
  activeOrder: Order | null;
  offersModalOpen: boolean;
  chatModalOpen?: boolean;
  onNavigateHome: () => void;
  onOpenChat: () => void;
  onOpenOffers: () => void;
  onNavigateOrders: () => void;
}

export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({
  currentDomain,
  isViewingActiveOrder,
  activeOrder,
  offersModalOpen,
  chatModalOpen = false,
  onNavigateHome,
  onOpenChat,
  onOpenOffers,
  onNavigateOrders,
}) => {
  const { lang } = useLanguage();
  const { totalItems, isOpen: isCartOpen, setIsOpen: setCartOpen } = useCart();

  const isHomeActive = currentDomain === 'home' && !isViewingActiveOrder && !isCartOpen && !offersModalOpen && !chatModalOpen;
  const isCartActive = isCartOpen;
  const isAiActive = chatModalOpen;
  const isOffersActive = offersModalOpen;
  const isOrdersActive = (currentDomain === 'orders' || isViewingActiveOrder) && !isCartOpen && !offersModalOpen && !chatModalOpen;

  return (
    <nav className="home-fixed-bottom-nav" aria-label="Bottom Navigation">
      <div className="bottom-nav-inner-container">
        {/* 1. Home */}
        <button
          type="button"
          className={`bottom-nav-link-btn ${isHomeActive ? 'active' : 'inactive'}`}
          onClick={onNavigateHome}
          aria-label={lang === 'ta' ? 'முகப்பு' : 'Home'}
        >
          <HomeIcon size={20} aria-hidden="true" />
          <span className="bottom-nav-label-txt">{lang === 'ta' ? 'முகப்பு' : 'Home'}</span>
        </button>

        {/* 2. Cart */}
        <button
          type="button"
          className={`bottom-nav-link-btn ${isCartActive ? 'active' : 'inactive'}`}
          onClick={() => setCartOpen(true)}
          aria-label={lang === 'ta' ? 'கூடை' : 'Cart'}
        >
          <div className="bottom-nav-icon-relative">
            <ShoppingBag size={20} aria-hidden="true" />
            {totalItems > 0 && (
              <span className="bottom-cart-count-pill">{totalItems}</span>
            )}
          </div>
          <span className="bottom-nav-label-txt">{lang === 'ta' ? 'கூடை' : 'Cart'}</span>
        </button>

        {/* 3. Center Quickora AI Assistant */}
        <button
          type="button"
          className={`bottom-nav-link-btn bottom-nav-ai-btn ${isAiActive ? 'active' : ''}`}
          onClick={onOpenChat}
          aria-label={lang === 'ta' ? 'AI உதவி' : 'Ask AI'}
        >
          <span className="bottom-nav-ai-orb" aria-hidden="true">
            <Sparkles size={19} strokeWidth={2.4} />
            <span className="bottom-nav-ai-dot" />
          </span>
          <span className="bottom-nav-label-txt bottom-nav-ai-label">
            {lang === 'ta' ? 'AI உதவி' : 'Ask AI'}
          </span>
        </button>

        {/* 4. Offers */}
        <button
          type="button"
          className={`bottom-nav-link-btn ${isOffersActive ? 'active' : 'inactive'}`}
          onClick={onOpenOffers}
          aria-label={lang === 'ta' ? 'சலுகைகள்' : 'Offers'}
        >
          <Tag size={20} aria-hidden="true" />
          <span className="bottom-nav-label-txt">{lang === 'ta' ? 'சலுகைகள்' : 'Offers'}</span>
        </button>

        {/* 5. Orders */}
        <button
          type="button"
          className={`bottom-nav-link-btn ${isOrdersActive ? 'active' : 'inactive'}`}
          onClick={onNavigateOrders}
          aria-label={lang === 'ta' ? 'ஆர்டர்கள்' : 'Orders'}
        >
          <div className="bottom-nav-icon-relative">
            <ReceiptText size={20} aria-hidden="true" />
            {activeOrder && <span className="bottom-active-dot" />}
          </div>
          <span className="bottom-nav-label-txt">{lang === 'ta' ? 'ஆர்டர்கள்' : 'Orders'}</span>
        </button>
      </div>
    </nav>
  );
};

