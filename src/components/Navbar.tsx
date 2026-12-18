import React from 'react';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import { useNotifications } from '../context/NotificationContext';
import { DomainType } from '../types';
import './Navbar.css';
import {
  Home,
  Car,
  UtensilsCrossed,
  ShoppingBag,
  ShoppingCart,
  User as UserIcon,
  Globe,
  Bell,
  Sparkles,
  Zap,
  Tag,
  MapPin,
  ChevronDown,
} from 'lucide-react';

interface NavbarProps {
  currentDomain: DomainType;
  setDomain: (d: DomainType) => void;
  openAuthModal: () => void;
  openNotifications: () => void;
  openChat: () => void;
  openProfile: () => void;
  openOffers?: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  currentDomain,
  setDomain,
  openAuthModal,
  openNotifications,
  openChat,
  openProfile,
  openOffers,
}) => {
  const { lang, setLang } = useLanguage();
  const { user, authChecked } = useAuth();
  const { totalItems, setIsOpen, deliveryLocation, setIsLocationModalOpen } = useCart();
  const { unreadCount } = useNotifications();

  // User initials if avatar is not provided
  const userInitials = user?.name
    ? user.name
        .trim()
        .split(' ')
        .map((p) => p[0])
        .join('')
        .toUpperCase()
        .slice(0, 2)
    : 'U';

  const hasSelectedAddress = Boolean(deliveryLocation?.addressId && deliveryLocation?.address?.trim());
  const currentAddress = hasSelectedAddress
    ? deliveryLocation.address
    : lang === 'ta'
    ? 'இடம்'
    : 'Location';
  const addressLabelFull = hasSelectedAddress ? deliveryLocation.address : 'Select delivery address';
  const addressTag = hasSelectedAddress && deliveryLocation?.label ? deliveryLocation.label.toUpperCase() : null;

  return (
    <header className="unified-navbar-root" aria-label="Global Navigation Header">
      <div className="unified-navbar-container">
        {/* ── Left Section: Quickora Brand Logo + Tagline & Delivering Location ── */}
        <div className="unified-nav-left">
          <button
            type="button"
            className="unified-brand-logo-btn"
            onClick={() => {
              setDomain('home');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            title="Quickora Home"
            aria-label="Quickora Home"
          >
            <div className="unified-logo-icon-box">
              <Zap size={20} color="#FFFFFF" strokeWidth={2.6} fill="#FFFFFF" />
            </div>
            <div className="unified-brand-text-col">
              <span className="unified-brand-name">Quickora</span>
              <span className="unified-brand-tagline">Fast Logistics &amp; Delivery</span>
            </div>
          </button>

          {/* Delivering to Location Capsule */}
          <div
            className="unified-location-capsule"
            onClick={() => setIsLocationModalOpen(true)}
            title={addressLabelFull}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => e.key === 'Enter' && setIsLocationModalOpen(true)}
            aria-label={`Delivering to: ${addressLabelFull}`}
          >
            <MapPin size={16} className="unified-loc-pin-icon" />
            <div className="unified-location-text-col">
              <span className="unified-location-label">
                {lang === 'ta' ? 'டெலிவரி இடம்' : 'DELIVERING TO'}
                {addressTag ? ` · ${addressTag}` : ''}
              </span>
              <span className="unified-location-address">{currentAddress}</span>
            </div>
            <ChevronDown size={14} className="unified-loc-chevron" />
          </div>
        </div>

        {/* ── Center Section: The 4 Permanently Visible Navigation Tabs (Desktop/Tablet) ── */}
        <nav className="unified-nav-center" aria-label="Primary Navigation">
          {/* 1. Home */}
          <button
            type="button"
            className={`unified-nav-tab ${currentDomain === 'home' ? 'active' : ''}`}
            onClick={() => {
              setDomain('home');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          >
            <Home size={16} />
            <span>{lang === 'ta' ? 'முகப்பு' : 'Home'}</span>
          </button>

          {/* 2. Taxi & Rides */}
          <button
            type="button"
            className={`unified-nav-tab ${currentDomain === 'transport' ? 'active' : ''}`}
            onClick={() => {
              setDomain('transport');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          >
            <Car size={16} />
            <span>{lang === 'ta' ? 'டாக்ஸி & ரைட்ஸ்' : 'Taxi & Rides'}</span>
          </button>

          {/* 3. Food */}
          <button
            type="button"
            className={`unified-nav-tab ${currentDomain === 'food' ? 'active' : ''}`}
            onClick={() => {
              setDomain('food');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          >
            <UtensilsCrossed size={16} />
            <span>{lang === 'ta' ? 'உணவு' : 'Food'}</span>
          </button>

          {/* 4. Groceries */}
          <button
            type="button"
            className={`unified-nav-tab ${currentDomain === 'grocery' ? 'active' : ''}`}
            onClick={() => {
              setDomain('grocery');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          >
            <ShoppingBag size={16} />
            <span>{lang === 'ta' ? 'மளிகை' : 'Groceries'}</span>
          </button>
        </nav>

        {/* ── Right Section: Action Tools Preserved from Previous Header ── */}
        <div className="unified-nav-right">
          {/* Offers & Deals */}
          {openOffers && (
            <button
              type="button"
              className="unified-icon-btn unified-hide-mobile"
              onClick={openOffers}
              title={lang === 'ta' ? 'சலுகைகள் & கூப்பன்கள்' : 'Offers & Coupons'}
              aria-label="Offers and Deals"
            >
              <Tag size={17} />
            </button>
          )}

          {/* Quickora AI Assistant */}
            <button
              type="button"
              className="unified-ai-pill-btn unified-hide-mobile"
              onClick={openChat}
              title={lang === 'ta' ? 'Quickora AI வழிகாட்டி' : 'Quickora AI Assistant'}
              aria-label={lang === 'ta' ? 'Quickora AI' : 'Ask AI'}
            >
            <Sparkles size={15} aria-hidden="true" />
            <span>{lang === 'ta' ? 'Quickora AI' : 'Ask AI'}</span>
          </button>

          {/* Notifications */}
          <button
            type="button"
            className="unified-icon-btn"
            onClick={openNotifications}
            title={lang === 'ta' ? 'அறிவிப்புகள்' : 'Notifications'}
            aria-label="Notifications"
          >
            <Bell size={17} />
            {unreadCount > 0 && <span className="unified-unread-dot" />}
          </button>

          {/* Language Switcher */}
          <button
            type="button"
            className="unified-lang-btn unified-hide-mobile"
            onClick={() => setLang(lang === 'en' ? 'ta' : 'en')}
            title="Toggle English / தமிழ்"
            aria-label="Toggle Language"
          >
            <Globe size={15} />
            <span>{lang === 'en' ? 'தமிழ்' : 'English'}</span>
          </button>

          {/* Cart Button */}
          <button
            type="button"
            className="unified-cart-btn"
            onClick={() => setIsOpen(true)}
            title={lang === 'ta' ? 'கூடை' : 'Cart'}
            aria-label={lang === 'ta' ? 'கூடை' : 'Cart'}
          >
            <ShoppingCart size={17} />
            <span className="cart-txt">{lang === 'ta' ? 'கூடை' : 'Cart'}</span>
            {totalItems > 0 && (
              <span className="unified-cart-count-badge">{totalItems}</span>
            )}
          </button>

          {/* User Profile / Login */}
          {!authChecked ? null : user ? (
            <button
              type="button"
              className="unified-profile-menu-btn"
              onClick={openProfile}
              title={user.name || 'My Account'}
              aria-label="My Account"
            >
              <div className="unified-profile-avatar">
                {user.avatar_url ? (
                  <img src={user.avatar_url} alt={user.name || 'User'} />
                ) : (
                  <span>{userInitials}</span>
                )}
              </div>
              <div className="unified-profile-text-col">
                <span className="unified-profile-name">{user.name || 'Quickora User'}</span>
                <span className="unified-profile-sub">{user.phone || 'Verified'}</span>
              </div>
            </button>
          ) : (
            <button
              type="button"
              className="unified-signin-btn"
              onClick={openAuthModal}
              title={lang === 'ta' ? 'உள்நுழைக' : 'Sign In'}
              aria-label={lang === 'ta' ? 'உள்நுழைக' : 'Sign In'}
            >
              <UserIcon size={16} />
              <span>{lang === 'ta' ? 'உள்நுழைக' : 'Sign In'}</span>
            </button>
          )}
        </div>
      </div>

      {/* ── Mobile Navigation Sub-Bar: The 4 Permanent Tabs on Small Screens ── */}
      <nav className="unified-mobile-nav-bar" aria-label="Mobile Domain Navigation">
        <button
          type="button"
          className={`unified-mobile-nav-tab ${currentDomain === 'home' ? 'active' : ''}`}
          onClick={() => {
            setDomain('home');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
        >
          <Home size={15} />
          <span>{lang === 'ta' ? 'முகப்பு' : 'Home'}</span>
        </button>

        <button
          type="button"
          className={`unified-mobile-nav-tab ${currentDomain === 'transport' ? 'active' : ''}`}
          onClick={() => {
            setDomain('transport');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
        >
          <Car size={15} />
          <span>{lang === 'ta' ? 'டாக்ஸி & ரைட்ஸ்' : 'Taxi & Rides'}</span>
        </button>

        <button
          type="button"
          className={`unified-mobile-nav-tab ${currentDomain === 'food' ? 'active' : ''}`}
          onClick={() => {
            setDomain('food');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
        >
          <UtensilsCrossed size={15} />
          <span>{lang === 'ta' ? 'உணவு' : 'Food'}</span>
        </button>

        <button
          type="button"
          className={`unified-mobile-nav-tab ${currentDomain === 'grocery' ? 'active' : ''}`}
          onClick={() => {
            setDomain('grocery');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
        >
          <ShoppingBag size={15} />
          <span>{lang === 'ta' ? 'மளிகை' : 'Groceries'}</span>
        </button>
      </nav>
    </header>
  );
};
