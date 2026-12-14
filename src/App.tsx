import React, { useState, useEffect, useRef, lazy, Suspense } from 'react';
import { CheckCircle2, Loader2 } from 'lucide-react';
import { supabase } from './config/supabase';
import { LanguageProvider } from './context/LanguageContext';
import { AuthProvider, useAuth, normalizePhone10 } from './context/AuthContext';
import { CartProvider, useCart } from './context/CartContext';
import { WishlistProvider } from './context/WishlistContext';
import { NotificationProvider } from './context/NotificationContext';
import { DomainType, Store, Order } from './types';
import { Navbar } from './components/Navbar';
import { HomeView } from './components/Home/HomeView';
import { Footer } from './components/Footer';
import { MobileBottomNav } from './components/MobileBottomNav';
import { CatalogService } from './services/catalogService';
import { ErrorBoundary } from './components/Common/ErrorBoundary';
import { initializeAndPromptGoogleOneTap } from './utils/googleIdentity';

const AuthModal = lazy(() => import('./components/AuthModal').then(m => ({ default: m.AuthModal })));
const TransportView = lazy(() => import('./components/Transport/TransportView').then(m => ({ default: m.TransportView })));
const FoodView = lazy(() => import('./components/Food/FoodView').then(m => ({ default: m.FoodView })));
const StoreMenuView = lazy(() => import('./components/Food/StoreMenuView').then(m => ({ default: m.StoreMenuView })));
const GroceryView = lazy(() => import('./components/Grocery/GroceryView').then(m => ({ default: m.GroceryView })));
const CartDrawer = lazy(() => import('./components/Cart/CartDrawer').then(m => ({ default: m.CartDrawer })));
const CartConflictModal = lazy(() => import('./components/Cart/CartConflictModal').then(m => ({ default: m.CartConflictModal })));
const OrdersHistoryView = lazy(() => import('./components/Orders/OrdersHistoryView').then(m => ({ default: m.OrdersHistoryView })));
const ActiveFoodOrderTracker = lazy(() => import('./components/Orders/ActiveFoodOrderTracker').then(m => ({ default: m.ActiveFoodOrderTracker })));
const WishlistView = lazy(() => import('./components/Wishlist/WishlistView').then(m => ({ default: m.WishlistView })));
const ProfileModal = lazy(() => import('./components/Profile/ProfileModal').then(m => ({ default: m.ProfileModal })));
const NotificationsModal = lazy(() => import('./components/Notifications/NotificationsModal').then(m => ({ default: m.NotificationsModal })));
const ChatModal = lazy(() => import('./components/Chat/ChatModal').then(m => ({ default: m.ChatModal })));
const TermsModal = lazy(() => import('./components/Terms/TermsModal').then(m => ({ default: m.TermsModal })));
const OffersModal = lazy(() => import('./components/Offers/OffersModal').then(m => ({ default: m.OffersModal })));
const LocationPickerModal = lazy(() => import('./components/Location/LocationPickerModal').then(m => ({ default: m.LocationPickerModal })));

const ViewChunkFallback: React.FC = () => (
  <div
    style={{
      minHeight: '55vh',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      color: '#7C008E',
      fontSize: '14px',
      fontWeight: 600,
    }}
    role="status"
    aria-live="polite"
  >
    <Loader2 size={22} className="spin" aria-hidden="true" style={{ marginRight: 8 }} />
    <span>Loading view...</span>
  </div>
);

const DOMAIN_PATHS: Record<DomainType, string> = {
  home: '/',
  food: '/food',
  grocery: '/groceries',
  transport: '/taxi-rides',
  orders: '/orders',
  wishlist: '/wishlist',
};

const DOMAIN_SEO_META: Record<DomainType, { title: string; description: string }> = {
  home: {
    title: 'Quickora (quickora.net) — Food Delivery, Groceries & Instant Rides in Punjai Puliyampatti',
    description:
      'Order fresh groceries, farm-fresh chicken & meats, restaurant biryani & meals, or book instant auto, bike taxi & parcel delivery in Punjai Puliyampatti (Punjaipuliyampatti 638459), Erode, Tamil Nadu.',
  },
  food: {
    title: 'Food Delivery in Punjai Puliyampatti | Biryani, Tiffin & Hotels — Quickora',
    description:
      'Order hot biryani, South Indian meals, tiffin, grills & fast food online from top restaurants in Punjai Puliyampatti & Sathyamangalam Road with 15-min delivery on Quickora.',
  },
  grocery: {
    title: 'Fresh Groceries, Chicken & Daily Needs in Punjai Puliyampatti — Quickora',
    description:
      'Shop fresh chicken cuts, vegetables, fruits, dairy, rice & supermarket essentials online in Punjai Puliyampatti (638459) with express local delivery on Quickora.',
  },
  transport: {
    title: 'Auto, Bike Taxi, Cab & Parcel Delivery in Punjai Puliyampatti — Quickora Rides',
    description:
      'Book affordable local bike taxi, auto rickshaw, cab rides & parcel pickup across Punjai Puliyampatti, Bhavanisagar, Sathyamangalam & Nambiyur on Quickora.',
  },
  orders: {
    title: 'Track Orders & Rides — Quickora Punjai Puliyampatti',
    description: 'Track your live Quickora food orders, fresh grocery deliveries, and local rides in real time.',
  },
  wishlist: {
    title: 'Saved Stores & Favorites — Quickora Punjai Puliyampatti',
    description: 'Your favorite restaurants, meat shops, and supermarkets in Punjai Puliyampatti on Quickora.',
  },
};

function getInitialDomainFromPath(): DomainType {
  if (typeof window === 'undefined') return 'home';
  const p = window.location.pathname.toLowerCase();
  if (p.startsWith('/food')) return 'food';
  if (p.startsWith('/grocer')) return 'grocery';
  if (p.startsWith('/taxi') || p.startsWith('/transport') || p.startsWith('/parcel') || p.startsWith('/rides')) {
    return 'transport';
  }
  if (p.startsWith('/orders')) return 'orders';
  if (p.startsWith('/wishlist')) return 'wishlist';
  return 'home';
}

export function AppContent() {
  const { user, loading: authLoading, profileSyncing, signInWithGoogleIdToken } = useAuth();
  const { isLocationModalOpen, setIsLocationModalOpen, isOpen: isCartOpen, conflictInfo } = useCart();
  const [hasOpenedCart, setHasOpenedCart] = useState(false);
  useEffect(() => {
    if (isCartOpen && !hasOpenedCart) {
      setHasOpenedCart(true);
    }
  }, [isCartOpen, hasOpenedCart]);
  const [domain, setDomain] = useState<DomainType>(getInitialDomainFromPath);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authToast, setAuthToast] = useState<{ message: string; kind: 'loading' | 'success' } | null>(null);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [notificationsModalOpen, setNotificationsModalOpen] = useState(false);
  const [chatModalOpen, setChatModalOpen] = useState(false);
  const [termsModalOpen, setTermsModalOpen] = useState(false);
  const [offersModalOpen, setOffersModalOpen] = useState(false);
  const [offersModalDomain, setOffersModalDomain] = useState<'all' | 'food' | 'grocery'>('all');
  const lastAuthPromptDomainRef = useRef<DomainType | null>(null);
  const popstateUpdatingRef = useRef<boolean>(false);
  const hasMountedHistoryRef = useRef<boolean>(false);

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

  // Active tracking order (strictly scoped to signed-in user & synced with Supabase)
  const [activeOrder, setActiveOrder] = useState<Order | null>(() => {
    return CatalogService.getActiveOrderLocal(user?.id);
  });
  const [isViewingActiveOrder, setIsViewingActiveOrder] = useState(false);

  useEffect(() => {
    if (!user?.id) {
      setActiveOrder(null);
      setIsViewingActiveOrder(false);
      return;
    }

    let cancelled = false;
    setActiveOrder(CatalogService.getActiveOrderLocal(user.id));

    void CatalogService.fetchActiveUserOrder(user.id).then((liveOrder) => {
      if (!cancelled) {
        setActiveOrder(liveOrder);
      }
    });

    const channel = supabase
      .channel(`app_active_order_${user.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'orders', filter: `user_id=eq.${user.id}` },
        () => {
          void CatalogService.fetchActiveUserOrder(user.id).then((liveOrder) => {
            if (!cancelled) {
              setActiveOrder(liveOrder);
            }
          });
        }
      )
      .subscribe();

    return () => {
      cancelled = true;
      void supabase.removeChannel(channel);
    };
  }, [user?.id]);

  // Background-warm stores, categories, and active offers while AuthModal or Home mounts
  // so that the moment login completes, Home / Food / Grocery render in 0ms!
  useEffect(() => {
    void CatalogService.warmInitialCatalog();
  }, []);

  // Trigger Google One Tap bottom account chooser (FedCM / GIS) when browsing signed out
  useEffect(() => {
    if (authLoading || user) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      void initializeAndPromptGoogleOneTap(async (credential, nonce) => {
        if (cancelled) return;
        setAuthToast({ message: 'Signing you in with Google...', kind: 'loading' });
        const res = await signInWithGoogleIdToken(credential, nonce);
        if (res.success) {
          setAuthToast({ message: 'Signed in with Google!', kind: 'success' });
          window.setTimeout(() => {
            setAuthToast(null);
          }, 2600);
        } else {
          setAuthToast(null);
          setAuthModalOpen(true);
        }
      });
    }, 650);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [authLoading, user, signInWithGoogleIdToken]);

  // Listen for child contexts requesting authentication (e.g., Wishlist toggles)
  useEffect(() => {
    const onRequireAuth = () => setAuthModalOpen(true);
    window.addEventListener('quickora:require-auth', onRequireAuth);
    return () => window.removeEventListener('quickora:require-auth', onRequireAuth);
  }, []);

  // Prompt sign-in once when navigating directly to a protected route while signed out
  useEffect(() => {
    if (authLoading) return;
    if (user) {
      lastAuthPromptDomainRef.current = null;
      return;
    }
    if ((domain === 'orders' || domain === 'wishlist') && lastAuthPromptDomainRef.current !== domain) {
      lastAuthPromptDomainRef.current = domain;
      setAuthModalOpen(true);
    } else if (domain !== 'orders' && domain !== 'wishlist') {
      lastAuthPromptDomainRef.current = null;
    }
  }, [authLoading, user, domain]);

  const handleSelectStore = (store: Store) => {
    setIsViewingActiveOrder(false);
    // Grocery has no public storefront page; route grocery references directly to unified catalog
    if (store.category === 'grocery') {
      setActiveStoreForMenu(null);
      setDomain('grocery');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    setActiveStoreForMenu(store);
    setDomain('food');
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

  // Global visualViewport + virtual keyboard + sticky header measurement observer
  // Prevents mobile keypad from obscuring focused inputs/CTAs, keeps floating bottom nav
  // hidden while typing, and computes live sticky offsets so sub-headers never overlap Navbar.
  const [isKeyboardOpen, setIsKeyboardOpen] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const rootEl = document.documentElement;
    let baselineHeight = window.visualViewport?.height || window.innerHeight;
    let focusTimer: number | null = null;

    const isEditableElement = (el: Element | null): el is HTMLElement => {
      if (!el) return false;
      const tag = el.tagName;
      if (tag === 'TEXTAREA') return !(el as HTMLTextAreaElement).readOnly && !(el as HTMLAreaElement & { disabled?: boolean }).disabled;
      if (tag === 'SELECT') return !(el as HTMLSelectElement).disabled;
      if (tag === 'INPUT') {
        const inp = el as HTMLInputElement;
        if (inp.readOnly || inp.disabled) return false;
        const ignoredTypes = ['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'file', 'color', 'hidden'];
        return !ignoredTypes.includes((inp.type || 'text').toLowerCase());
      }
      return el instanceof HTMLElement && el.isContentEditable;
    };

    const syncViewportMetrics = () => {
      const vv = window.visualViewport;
      const vvh = Math.round(vv?.height || window.innerHeight);
      const active = document.activeElement;
      const editing = isEditableElement(active);

      if (!editing && vvh > 0) {
        // Keep baseline up to date when keyboard is closed or orientation changes
        if (Math.abs(vvh - baselineHeight) > 40 || vvh >= baselineHeight) {
          baselineHeight = vvh;
        }
      } else if (vvh > baselineHeight) {
        baselineHeight = vvh;
      }

      const coarsePointer = window.matchMedia('(pointer: coarse)').matches;
      const heightDrop = baselineHeight - vvh;
      const kbActive = editing && (heightDrop > 110 || (coarsePointer && window.innerWidth <= 900));

      if (kbActive && heightDrop > 40) {
        rootEl.style.setProperty('--vvh', `${vvh}px`);
      } else {
        rootEl.style.removeProperty('--vvh');
      }

      rootEl.classList.toggle('q-kb-open', kbActive);
      setIsKeyboardOpen(kbActive);
    };

    const scrollActiveFieldIntoView = () => {
      const active = document.activeElement;
      if (!isEditableElement(active)) return;
      const vvHeight = window.visualViewport?.height || window.innerHeight;
      const rect = active.getBoundingClientRect();
      // Ensure comfortable breathing room above the software keypad / sticky footers
      const safeBottom = vvHeight - 84;
      const safeTop = parseInt(getComputedStyle(rootEl).getPropertyValue('--navbar-height') || '64', 10) + 12;
      if (rect.bottom > safeBottom || rect.top < safeTop) {
        active.scrollIntoView({
          block: 'center',
          inline: 'nearest',
          behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
        });
      }
    };

    const handleFocusIn = (e: FocusEvent) => {
      const target = e.target as Element | null;
      if (!isEditableElement(target)) return;
      syncViewportMetrics();
      if (focusTimer) window.clearTimeout(focusTimer);
      focusTimer = window.setTimeout(() => {
        syncViewportMetrics();
        scrollActiveFieldIntoView();
      }, 260);
    };

    const handleFocusOut = () => {
      if (focusTimer) window.clearTimeout(focusTimer);
      focusTimer = window.setTimeout(() => {
        syncViewportMetrics();
      }, 120);
    };

    let offsetRafId: number | null = null;
    let lastNavH = -1;
    let lastGroceryH = -1;

    const syncStickyOffsets = () => {
      if (offsetRafId !== null) return;
      offsetRafId = window.requestAnimationFrame(() => {
        offsetRafId = null;
        // Read all measurements before writing CSS variables to prevent forced reflow
        const navEl = document.querySelector('.unified-navbar-root') as HTMLElement | null;
        const gHeaderEl = document.querySelector('.grocery-top-header') as HTMLElement | null;
        const nextNavH = navEl ? Math.round(navEl.getBoundingClientRect().height) : -1;
        const nextGroceryH = gHeaderEl ? Math.round(gHeaderEl.getBoundingClientRect().height) : -1;

        if (nextNavH > 0 && nextNavH !== lastNavH) {
          lastNavH = nextNavH;
          rootEl.style.setProperty('--navbar-height', `${nextNavH}px`);
        }
        if (nextGroceryH > 0 && nextGroceryH !== lastGroceryH) {
          lastGroceryH = nextGroceryH;
          rootEl.style.setProperty('--grocery-header-height', `${nextGroceryH}px`);
        }
      });
    };

    syncViewportMetrics();
    syncStickyOffsets();

    const vv = window.visualViewport;
    vv?.addEventListener('resize', syncViewportMetrics);
    vv?.addEventListener('scroll', syncViewportMetrics);
    window.addEventListener('resize', syncViewportMetrics);
    window.addEventListener('resize', syncStickyOffsets);
    document.addEventListener('focusin', handleFocusIn, true);
    document.addEventListener('focusout', handleFocusOut, true);

    const ro = new ResizeObserver(() => syncStickyOffsets());
    const mo = new MutationObserver(() => {
      syncStickyOffsets();
      const navEl = document.querySelector('.unified-navbar-root');
      const gHeaderEl = document.querySelector('.grocery-top-header');
      if (navEl) ro.observe(navEl);
      if (gHeaderEl) ro.observe(gHeaderEl);
    });
    const navElInit = document.querySelector('.unified-navbar-root');
    const gHeaderInit = document.querySelector('.grocery-top-header');
    if (navElInit) ro.observe(navElInit);
    if (gHeaderInit) ro.observe(gHeaderInit);
    mo.observe(document.body, { childList: true, subtree: true });

    return () => {
      if (focusTimer) window.clearTimeout(focusTimer);
      if (offsetRafId !== null) window.cancelAnimationFrame(offsetRafId);
      vv?.removeEventListener('resize', syncViewportMetrics);
      vv?.removeEventListener('scroll', syncViewportMetrics);
      window.removeEventListener('resize', syncViewportMetrics);
      window.removeEventListener('resize', syncStickyOffsets);
      document.removeEventListener('focusin', handleFocusIn, true);
      document.removeEventListener('focusout', handleFocusOut, true);
      ro.disconnect();
      mo.disconnect();
    };
  }, [domain, activeStoreForMenu, isViewingActiveOrder]);

  // Dynamic per-domain SEO titles, descriptions, OG tags & canonical URL sync
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const seo = DOMAIN_SEO_META[domain] || DOMAIN_SEO_META.home;
    const targetPath = DOMAIN_PATHS[domain] || '/';
    const resolvedTitle = activeStoreForMenu
      ? `${activeStoreForMenu.name} in Punjai Puliyampatti — Order Online | Quickora`
      : seo.title;
    const resolvedDesc = activeStoreForMenu
      ? `Order online from ${activeStoreForMenu.name} in Punjai Puliyampatti via Quickora (quickora.net). Fast 15-minute local delivery across 638459.`
      : seo.description;
    const resolvedUrl = `https://quickora.net${targetPath}`;

    document.title = resolvedTitle;

    const descEl = document.querySelector('meta[name="description"]');
    if (descEl) descEl.setAttribute('content', resolvedDesc);

    const ogTitleEl = document.querySelector('meta[property="og:title"]');
    if (ogTitleEl) ogTitleEl.setAttribute('content', resolvedTitle);

    const ogDescEl = document.querySelector('meta[property="og:description"]');
    if (ogDescEl) ogDescEl.setAttribute('content', resolvedDesc);

    const ogUrlEl = document.querySelector('meta[property="og:url"]');
    if (ogUrlEl) ogUrlEl.setAttribute('content', resolvedUrl);

    const canonicalEl = document.querySelector('link[rel="canonical"]');
    if (canonicalEl) canonicalEl.setAttribute('href', resolvedUrl);

    // Preserve OAuth / WhatsApp auth query params if present until auth consumes them
    const hasAuthParams = window.location.search.includes('code=') || window.location.search.includes('wa_session=');
    if (!hasAuthParams && !popstateUpdatingRef.current && window.location.pathname !== targetPath) {
      try {
        if (hasMountedHistoryRef.current) {
          window.history.pushState({ domain }, '', targetPath);
        } else {
          window.history.replaceState({ domain }, '', targetPath);
        }
      } catch {}
    }
    hasMountedHistoryRef.current = true;
    popstateUpdatingRef.current = false;
  }, [domain, activeStoreForMenu]);

  // Support browser / Android hardware Back navigation predictably
  useEffect(() => {
    const onPopState = () => {
      popstateUpdatingRef.current = true;
      if (isViewingActiveOrder) {
        setIsViewingActiveOrder(false);
        return;
      }
      if (activeStoreForMenu) {
        setActiveStoreForMenu(null);
        return;
      }
      setDomain(getInitialDomainFromPath());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [isViewingActiveOrder, activeStoreForMenu]);

  // Keep signed-in users without a 10-digit mobile number on the profile phone completion step
  // without unmounting the underlying app shell or interrupting profile sync on Google One-Tap login.
  const hasValidUserPhone = Boolean(normalizePhone10(user?.phone));
  // Phone is collected at cart/checkout/address time — never block login with a profile card.
  void hasValidUserPhone;
  void profileSyncing;
  const needsPhoneCompletion = false;

  // Close any login card the moment the user is signed in so they land straight on Home.
  useEffect(() => {
    if (user && authModalOpen) setAuthModalOpen(false);
  }, [user, authModalOpen]);

  return (
    <div
      className={`app-root ${domain === 'transport' && !isViewingActiveOrder ? 'app-root--transport' : ''} ${
        isKeyboardOpen ? 'app-root--kb-open' : ''
      }`}
    >
      {authToast && (
        <div className="home-promo-toast" role="status" aria-live="polite" style={{ zIndex: 4200 }}>
          {authToast.kind === 'loading' ? (
            <Loader2 size={17} className="spin" aria-hidden="true" />
          ) : (
            <CheckCircle2 size={17} aria-hidden="true" />
          )}
          <span>{authToast.message}</span>
        </div>
      )}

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
        openProfile={() => (user ? setProfileModalOpen(true) : setAuthModalOpen(true))}
        openOffers={() => handleOpenOffers('all')}
      />

      <main className="main-viewport">
        {/* If user is actively tracking an order */}
        {isViewingActiveOrder && activeOrder ? (
          <Suspense fallback={<ViewChunkFallback />}>
            <ActiveFoodOrderTracker
              order={activeOrder}
              onBack={() => setIsViewingActiveOrder(false)}
              onOpenSupport={() => setChatModalOpen(true)}
            />
          </Suspense>
        ) : (
          <Suspense fallback={<ViewChunkFallback />}>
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
            )}

            {domain === 'orders' && (
              <OrdersHistoryView
                openAuthModal={() => setAuthModalOpen(true)}
                onOpenSupport={() => setChatModalOpen(true)}
                onTrackRide={() => setDomain('transport')}
                onExploreStores={() => setDomain('food')}
              />
            )}

            {domain === 'wishlist' && (
              <WishlistView
                onSelectStore={handleSelectStore}
                onExploreFood={() => setDomain('food')}
                openAuthModal={() => setAuthModalOpen(true)}
              />
            )}
          </Suspense>
        )}
      </main>

      {/* Slide-over Cart Drawer (lazy loaded once opened) */}
      {(isCartOpen || hasOpenedCart) && (
        <Suspense fallback={null}>
          <CartDrawer
            openAuthModal={() => setAuthModalOpen(true)}
            onOrderPlaced={handleOrderPlaced}
            onOpenOffers={() => handleOpenOffers('all')}
          />
        </Suspense>
      )}

      {/* Single Store Conflict Confirmation Dialog */}
      {conflictInfo?.isOpen && (
        <Suspense fallback={null}>
          <CartConflictModal />
        </Suspense>
      )}

      {/* Modals (deferred until opened) */}
      {(authModalOpen || needsPhoneCompletion) && (
        <Suspense fallback={null}>
          <AuthModal
            isOpen={authModalOpen || needsPhoneCompletion}
            requirePhoneCompletion={needsPhoneCompletion}
            onClose={() => {
              if (!needsPhoneCompletion) setAuthModalOpen(false);
            }}
          />
        </Suspense>
      )}

      {profileModalOpen && (
        <Suspense fallback={null}>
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
        </Suspense>
      )}

      {notificationsModalOpen && (
        <Suspense fallback={null}>
          <NotificationsModal
            isOpen={notificationsModalOpen}
            onClose={() => setNotificationsModalOpen(false)}
            openAuthModal={() => setAuthModalOpen(true)}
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
        </Suspense>
      )}

      {chatModalOpen && (
        <Suspense fallback={null}>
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
        </Suspense>
      )}

      {termsModalOpen && (
        <Suspense fallback={null}>
          <TermsModal
            isOpen={termsModalOpen}
            onClose={() => setTermsModalOpen(false)}
          />
        </Suspense>
      )}

      {offersModalOpen && (
        <Suspense fallback={null}>
          <OffersModal
            key={offersModalDomain}
            isOpen={offersModalOpen}
            onClose={() => setOffersModalOpen(false)}
            initialDomain={offersModalDomain}
            onSelectStore={handleSelectStore}
            onNavigateDomain={(d) => setDomain(d)}
          />
        </Suspense>
      )}

      {/* Universal Ola Maps Delivery Location & Address Selection Modal */}
      {isLocationModalOpen && (
        <Suspense fallback={null}>
          <LocationPickerModal
            isOpen={isLocationModalOpen}
            onClose={() => setIsLocationModalOpen(false)}
            openAuthModal={() => setAuthModalOpen(true)}
          />
        </Suspense>
      )}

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
          setIsViewingActiveOrder(false);
          setActiveStoreForMenu(null);
          setDomain('orders');
          if (!user) {
            setAuthModalOpen(true);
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
