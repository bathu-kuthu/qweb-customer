import React, { useState, useRef, useEffect } from 'react';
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
  ReceiptText,
  Heart,
  Settings,
  LogOut,
} from 'lucide-react';

interface NavbarProps {
  currentDomain: DomainType;
  setDomain: (d: DomainType) => void;
  openAuthModal: () => void;
  openNotifications: () => void;
  openChat: () => void;
  openProfile: () => void;
  openOffers?: () => void;
  wishlistCount?: number;
  profileOpen?: boolean;
  onOpenSavedAddresses?: () => void;
  onOpenAccountSettings?: () => void;
  onLogout?: () => Promise<void> | void;
}

export const Navbar: React.FC<NavbarProps> = ({
  currentDomain,
  setDomain,
  openAuthModal,
  openNotifications,
  openChat,
  openProfile,
  openOffers,
  wishlistCount = 0,
  profileOpen = false,
  onOpenSavedAddresses,
  onOpenAccountSettings,
  onLogout,
}) => {
  const { lang, setLang } = useLanguage();
  const { user, signOut } = useAuth();
  const { totalItems, setIsOpen, deliveryLocation, setIsLocationModalOpen } = useCart();
  const { unreadCount } = useNotifications();
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const profileDropdownRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!profileMenuOpen) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (profileDropdownRef.current && !profileDropdownRef.current.contains(event.target as Node)) {
        setProfileMenuOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setProfileMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [profileMenuOpen]);

  const handleProfileNavigate = (target: DomainType) => {
    setProfileMenuOpen(false);
    setDomain(target);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleLogoutClick = async () => {
    setProfileMenuOpen(false);
    if (onLogout) {
      await onLogout();
      return;
    }
    await signOut();
  };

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
    ? 'டெலிவரி முகவரியைத் தேர்ந்தெடுக்கவும்'
    : 'Select delivery address';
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
            title={currentAddress}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => e.key === 'Enter' && setIsLocationModalOpen(true)}
            aria-label={`Delivering to: ${currentAddress}`}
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
              className="unified-icon-btn"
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
            aria-label="Open Quickora AI Assistant"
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

          {/* Wishlist Heart Icon directly beside Cart */}
          <button
            type="button"
            className={`unified-icon-btn unified-wishlist-btn ${currentDomain === 'wishlist' ? 'active' : ''} ${wishlistCount > 0 ? 'has-items' : ''}`}
            onClick={() => {
              setProfileMenuOpen(false);
              setDomain('wishlist');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            title={lang === 'ta' ? 'என் விருப்பப் பட்டியல்' : 'My Wishlist'}
            aria-label="My Wishlist"
          >
            <Heart
              size={17}
              fill={wishlistCount > 0 || currentDomain === 'wishlist' ? '#9E00B5' : 'none'}
              color={wishlistCount > 0 || currentDomain === 'wishlist' ? '#9E00B5' : 'currentColor'}
              aria-hidden="true"
            />
            {wishlistCount > 0 && (
              <span className="unified-wishlist-count-badge">{wishlistCount}</span>
            )}
          </button>

          {/* Cart Button */}
          <button
            type="button"
            className="unified-cart-btn"
            onClick={() => setIsOpen(true)}
            title={lang === 'ta' ? 'கூடை' : 'Cart'}
            aria-label="View Cart"
          >
            <ShoppingCart size={17} />
            <span className="cart-txt">{lang === 'ta' ? 'கூடை' : 'Cart'}</span>
            {totalItems > 0 && (
              <span className="unified-cart-count-badge">{totalItems}</span>
            )}
          </button>

          {/* User Profile Dropdown / Login */}
          {user ? (
            <div className="unified-profile-dropdown-wrap" ref={profileDropdownRef}>
              <button
                type="button"
                className={`unified-profile-menu-btn ${profileMenuOpen ? 'open' : ''}`}
                onClick={() => setProfileMenuOpen((prev) => !prev)}
                title={user.name || 'My Account'}
                aria-label="My Account"
                aria-expanded={profileMenuOpen}
                aria-haspopup="menu"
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
                <ChevronDown
                  size={14}
                  className={`unified-profile-chevron ${profileMenuOpen ? 'rotated' : ''}`}
                  aria-hidden="true"
                />
              </button>

              {profileMenuOpen && (
                <div className="unified-profile-dropdown-menu" role="menu" aria-label="Account menu">
                  <div className="profile-dropdown-header">
                    <div className="profile-dropdown-avatar-sm">
                      {user.avatar_url ? (
                        <img src={user.avatar_url} alt={user.name || 'User'} />
                      ) : (
                        <span>{userInitials}</span>
                      )}
                    </div>
                    <div className="profile-dropdown-user-meta">
                      <span className="profile-dropdown-user-name">{user.name || 'Quickora Customer'}</span>
                      <span className="profile-dropdown-user-sub">{user.phone ? `+91 ${user.phone}` : user.email}</span>
                    </div>
                  </div>

                  <div className="profile-dropdown-divider" />

                  <button
                    type="button"
                    role="menuitem"
                    className={`profile-dropdown-item ${profileOpen ? 'active' : ''}`}
                    onClick={() => {
                      setProfileMenuOpen(false);
                      openProfile();
                    }}
                  >
                    <UserIcon size={16} aria-hidden="true" />
                    <span>{lang === 'ta' ? 'என் சுயவிவரம்' : 'My Profile'}</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    className={`profile-dropdown-item ${currentDomain === 'orders' ? 'active' : ''}`}
                    onClick={() => handleProfileNavigate('orders')}
                  >
                    <ReceiptText size={16} aria-hidden="true" />
                    <span>{lang === 'ta' ? 'என் ஆர்டர்கள்' : 'My Orders'}</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    className={`profile-dropdown-item ${currentDomain === 'wishlist' ? 'active' : ''}`}
                    onClick={() => handleProfileNavigate('wishlist')}
                  >
                    <Heart size={16} aria-hidden="true" />
                    <span>{lang === 'ta' ? 'என் விருப்பப் பட்டியல்' : 'My Wishlist'}</span>
                    {wishlistCount > 0 && (
                      <span className="profile-dropdown-badge">{wishlistCount}</span>
                    )}
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    className="profile-dropdown-item"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      if (onOpenSavedAddresses) {
                        onOpenSavedAddresses();
                      } else {
                        setIsLocationModalOpen(true);
                      }
                    }}
                  >
                    <MapPin size={16} aria-hidden="true" />
                    <span>{lang === 'ta' ? 'சேமித்த முகவரிகள்' : 'Saved Addresses'}</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    className="profile-dropdown-item"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      if (onOpenAccountSettings) {
                        onOpenAccountSettings();
                      } else {
                        openProfile();
                      }
                    }}
                  >
                    <Settings size={16} aria-hidden="true" />
                    <span>{lang === 'ta' ? 'கணக்கு அமைப்புகள்' : 'Account Settings'}</span>
                  </button>

                  <div className="profile-dropdown-divider" />

                  <button
                    type="button"
                    role="menuitem"
                    className="profile-dropdown-item danger"
                    onClick={() => void handleLogoutClick()}
                  >
                    <LogOut size={16} aria-hidden="true" />
                    <span>{lang === 'ta' ? 'வெளியேறு' : 'Logout'}</span>
                  </button>
                </div>
              )}
            </div>
          ) : (
            <button
              type="button"
              className="unified-signin-btn"
              onClick={openAuthModal}
              title="Sign In"
              aria-label="Sign In"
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
