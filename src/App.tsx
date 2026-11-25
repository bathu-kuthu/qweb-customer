import React, { useState, useEffect } from 'react';
import { Zap } from 'lucide-react';
import { LanguageProvider } from './context/LanguageContext';
import { AuthProvider, useAuth } from './context/AuthContext';
import { CartProvider, useCart } from './context/CartContext';
import { WishlistProvider } from './context/WishlistContext';
import { NotificationProvider } from './context/NotificationContext';
import { DomainType, Store, Order } from './types';
import { Navbar } from './components/Navbar';
import { AuthModal } from './components/AuthModal';
import { HomeView } from './components/Home/HomeView';
import { TransportView } from './components/Transport/TransportView';
import { FoodView } from './components/Food/FoodView';
import { StoreMenuView } from './components/Food/StoreMenuView';
import { GroceryView } from './components/Grocery/GroceryView';
import { CartDrawer } from './components/Cart/CartDrawer';
import { CartConflictModal } from './components/Cart/CartConflictModal';
import { OrdersHistoryView } from './components/Orders/OrdersHistoryView';
import { ActiveFoodOrderTracker } from './components/Orders/ActiveFoodOrderTracker';
import { WishlistView } from './components/Wishlist/WishlistView';
import { ProfileModal } from './components/Profile/ProfileModal';
import { NotificationsModal } from './components/Notifications/NotificationsModal';
import { ChatModal } from './components/Chat/ChatModal';
import { TermsModal } from './components/Terms/TermsModal';
import { OffersModal } from './components/Offers/OffersModal';
import { LocationPickerModal } from './components/Location/LocationPickerModal';
import { Footer } from './components/Footer';
import { MobileBottomNav } from './components/MobileBottomNav';
import { CatalogService } from './services/catalogService';
import { ErrorBoundary } from './components/Common/ErrorBoundary';

export function AppContent() {
  const { user, loading: authLoading } = useAuth();
  const { isLocationModalOpen, setIsLocationModalOpen } = useCart();
  const [domain, setDomain] = useState<DomainType>('home');
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [notificationsModalOpen, setNotificationsModalOpen] = useState(false);
  const [chatModalOpen, setChatModalOpen] = useState(false);
  const [termsModalOpen, setTermsModalOpen] = useState(false);
  const [offersModalOpen, setOffersModalOpen] = useState(false);
  const [offersModalDomain, setOffersModalDomain] = useState<'all' | 'food' | 'grocery'>('all');

  const handleOpenOffers = (initialDomain: 'all' | 'food' | 'grocery' = 'all') => {
    setOffersModalDomain(initialDomain);
    setOffersModalOpen(true);
  };

  // Deep linking to a specific store menu & search state
  const [activeStoreForMenu, setActiveStoreForMenu] = useState<Store | null>(null);
  const [transportCategory, setTransportCategory] = useState<'taxi' | 'logistics'>('taxi');
  const [homeSearchQuery, setHomeSearchQuery] = useState('');

  const handleSelectTransportMode = (mode: 'taxi' | 'parcel') => {
    setTransportCategory(mode === 'parcel' ? 'logistics' : 'taxi');
    setDomain('transport');
    setActiveStoreForMenu(null);
    setIsViewingActiveOrder(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Active tracking order
  const [activeOrder, setActiveOrder] = useState<Order | null>(() => {
    return CatalogService.getActiveOrderLocal();
  });
  const [isViewingActiveOrder, setIsViewingActiveOrder] = useState(false);

  useEffect(() => {
    const checkOrder = () => {
      const order = CatalogService.getActiveOrderLocal();
      setActiveOrder(order);
    };
    checkOrder();
    window.addEventListener('storage', checkOrder);
    return () => window.removeEventListener('storage', checkOrder);
  }, []);

  // Automatically open Quickora Assistant (Tanglish default) right after login / app launch
  useEffect(() => {
    if (authLoading) return;
    if (!user?.id) {
      try {
        sessionStorage.removeItem('quickora_ai_auto_opened');
      } catch {}
      return;
    }
    try {
      if (sessionStorage.getItem('quickora_ai_auto_opened') !== '1') {
        sessionStorage.setItem('quickora_ai_auto_opened', '1');
        setChatModalOpen(true);
      }
    } catch {
      setChatModalOpen(true);
    }
  }, [authLoading, user?.id]);

  const handleSelectStore = (store: Store) => {
    setActiveStoreForMenu(store);
    setIsViewingActiveOrder(false);
    setDomain(store.category === 'grocery' ? 'grocery' : 'food');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleHomeSearchSubmit = (query: string, targetDomain: 'food' | 'grocery' = 'food') => {
    setHomeSearchQuery(query);
    setActiveStoreForMenu(null);
    setIsViewingActiveOrder(false);
    setDomain(targetDomain);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOrderPlaced = (order: Order) => {
    setActiveOrder(order);
    setIsViewingActiveOrder(true);
  };

  if (authLoading) {
    return (
      <div className="app-auth-splash">
        <div className="app-auth-splash-card">
          <div className="auth-brand-badge">
            <Zap size={14} aria-hidden="true" />
            <span>Quickora</span>
          </div>
          <div className="app-auth-spinner" aria-hidden="true" />
          <p>Preparing your Quickora experience...</p>
        </div>
      </div>
    );
  }

  const hasValidUserPhone = Boolean(user?.phone && user.phone.replace(/\D/g, '').length >= 10);
  if (!user || !hasValidUserPhone) {
    return <AuthModal isOpen={true} onClose={() => {}} isGate={true} />;
  }

  return (
    <div className={`app-root ${domain === 'transport' && !isViewingActiveOrder ? 'app-root--transport' : ''}`}>
      <Navbar
        currentDomain={domain}
        setDomain={(d) => {
          setDomain(d);
          setActiveStoreForMenu(null);
          setIsViewingActiveOrder(false);
          if (d !== 'food' && d !== 'grocery') {
            setHomeSearchQuery('');
          }
        }}
        openAuthModal={() => setAuthModalOpen(true)}
        openNotifications={() => setNotificationsModalOpen(true)}
        openChat={() => setChatModalOpen(true)}
        openProfile={() => setProfileModalOpen(true)}
        openOffers={() => handleOpenOffers('all')}
      />

      <main className="main-viewport">
        {/* If user is actively tracking an order */}
        {isViewingActiveOrder && activeOrder ? (
          <ActiveFoodOrderTracker
            order={activeOrder}
            onBack={() => setIsViewingActiveOrder(false)}
            onOpenSupport={() => setChatModalOpen(true)}
          />
        ) : (
          <>
            {domain === 'home' && (
              <HomeView
                setDomain={setDomain}
                openAuthModal={() => setAuthModalOpen(true)}
                openNotifications={() => setNotificationsModalOpen(true)}
                openProfile={() => setProfileModalOpen(true)}
                onSelectStore={handleSelectStore}
                activeOrder={activeOrder}
                onTrackOrder={() => setIsViewingActiveOrder(true)}
                onOpenOffers={handleOpenOffers}
                onSelectTransportMode={handleSelectTransportMode}
                onSearchSubmit={handleHomeSearchSubmit}
              />
            )}

            {domain === 'transport' && (
              <ErrorBoundary fallbackTitle="Taxi & Rides View" onReset={() => setDomain('home')}>
                <TransportView
                  openAuthModal={() => setAuthModalOpen(true)}
                  openNotifications={() => setNotificationsModalOpen(true)}
                  openProfile={() => setProfileModalOpen(true)}
                  setDomain={setDomain}
                  initialVehicleCategory={transportCategory}
                />
              </ErrorBoundary>
            )}

            {domain === 'food' && (
              activeStoreForMenu ? (
                <StoreMenuView
                  key={activeStoreForMenu.id}
                  store={activeStoreForMenu}
                  onBack={() => setActiveStoreForMenu(null)}
                />
              ) : (
                <FoodView
                  onBack={() => {
                    setHomeSearchQuery('');
                    setDomain('home');
                  }}
                  onSelectStore={handleSelectStore}
                  setDomain={setDomain}
                  openAuthModal={() => setAuthModalOpen(true)}
                  openNotifications={() => setNotificationsModalOpen(true)}
                  openProfile={() => setProfileModalOpen(true)}
                  initialSearchQuery={homeSearchQuery}
                />
              )
            )}

            {domain === 'grocery' && (
              activeStoreForMenu ? (
                <StoreMenuView
                  key={activeStoreForMenu.id}
                  store={activeStoreForMenu}
                  onBack={() => setActiveStoreForMenu(null)}
                />
              ) : (
                <GroceryView
                  onBack={() => {
                    setHomeSearchQuery('');
                    setDomain('home');
                  }}
                  onSelectStore={handleSelectStore}
                  setDomain={setDomain}
                  openAuthModal={() => setAuthModalOpen(true)}
                  openNotifications={() => setNotificationsModalOpen(true)}
                  openProfile={() => setProfileModalOpen(true)}
                  initialSearchQuery={homeSearchQuery}
                />
              )
            )}

            {domain === 'orders' && (
              <OrdersHistoryView
                openAuthModal={() => setAuthModalOpen(true)}
                onOpenSupport={() => setChatModalOpen(true)}
                onTrackRide={() => setDomain('transport')}
              />
            )}

            {domain === 'wishlist' && (
              <WishlistView
                onSelectStore={handleSelectStore}
                onExploreFood={() => setDomain('food')}
              />
            )}
          </>
        )}
      </main>

      {/* Slide-over Cart Drawer */}
      <CartDrawer
        openAuthModal={() => setAuthModalOpen(true)}
        onOrderPlaced={handleOrderPlaced}
        onOpenOffers={() => handleOpenOffers('all')}
      />

      {/* Single Store Conflict Confirmation Dialog */}
      <CartConflictModal />

      {/* Modals */}
      <AuthModal
        isOpen={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
      />

      <ProfileModal
        isOpen={profileModalOpen}
        onClose={() => setProfileModalOpen(false)}
        onOpenChat={() => {
          setProfileModalOpen(false);
          setChatModalOpen(true);
        }}
        onOpenTerms={() => {
          setProfileModalOpen(false);
          setTermsModalOpen(true);
        }}
        onViewOrderDetails={(_orderId) => {
          setProfileModalOpen(false);
          setDomain('orders');
        }}
      />

      <NotificationsModal
        isOpen={notificationsModalOpen}
        onClose={() => setNotificationsModalOpen(false)}
        onNavigatePromo={(dom) => {
          setActiveStoreForMenu(null);
          setIsViewingActiveOrder(false);
          const mapped: DomainType =
            dom === 'taxi'
              ? 'transport'
              : dom === 'retail' || dom === 'shops'
              ? 'grocery'
              : (['home', 'transport', 'food', 'grocery', 'orders', 'wishlist'].includes(dom)
                  ? (dom as DomainType)
                  : 'home');
          setDomain(mapped);
        }}
      />

      <ChatModal
        isOpen={chatModalOpen}
        onClose={() => setChatModalOpen(false)}
        onSelectStore={handleSelectStore}
        onTrackRide={() => {
          setChatModalOpen(false);
          setIsViewingActiveOrder(false);
          setActiveStoreForMenu(null);
          setDomain('transport');
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        openAuthModal={() => setAuthModalOpen(true)}
      />

      <TermsModal
        isOpen={termsModalOpen}
        onClose={() => setTermsModalOpen(false)}
      />

      {offersModalOpen && (
        <OffersModal
          key={offersModalDomain}
          isOpen={offersModalOpen}
          onClose={() => setOffersModalOpen(false)}
          initialDomain={offersModalDomain}
          onSelectStore={handleSelectStore}
          onNavigateDomain={(d) => setDomain(d)}
        />
      )}

      {/* Universal Ola Maps Delivery Location & Address Selection Modal */}
      <LocationPickerModal
        isOpen={isLocationModalOpen}
        onClose={() => setIsLocationModalOpen(false)}
        openAuthModal={() => setAuthModalOpen(true)}
      />

      {(domain !== 'transport' || isViewingActiveOrder) && <Footer />}

      <MobileBottomNav
        currentDomain={domain}
        isViewingActiveOrder={isViewingActiveOrder}
        activeOrder={activeOrder}
        offersModalOpen={offersModalOpen}
        chatModalOpen={chatModalOpen}
        onNavigateHome={() => {
          setDomain('home');
          setActiveStoreForMenu(null);
          setIsViewingActiveOrder(false);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        onOpenChat={() => setChatModalOpen(true)}
        onOpenOffers={() => handleOpenOffers('all')}
        onNavigateOrders={() => {
          if (activeOrder && !isViewingActiveOrder) {
            setIsViewingActiveOrder(true);
          } else {
            setIsViewingActiveOrder(false);
            setActiveStoreForMenu(null);
            setDomain('orders');
          }
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary fallbackTitle="Quickora Application">
      <LanguageProvider>
        <AuthProvider>
          <WishlistProvider>
            <CartProvider>
              <NotificationProvider>
                <AppContent />
              </NotificationProvider>
            </CartProvider>
          </WishlistProvider>
        </AuthProvider>
      </LanguageProvider>
    </ErrorBoundary>
  );
}
