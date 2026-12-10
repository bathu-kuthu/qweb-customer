import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { supabase } from './config/supabase';
import { useAuth, normalizePhone10, isProfileOnboardingComplete } from './context/AuthContext';
import { CartProvider, useCart } from './context/CartContext';
import { WishlistProvider, useWishlist } from './context/WishlistContext';
import { NotificationProvider } from './context/NotificationContext';
import { DomainType, Store, Order } from './types';
import { Navbar } from './components/Navbar';
import { HomeView } from './components/Home/HomeView';
import { Footer } from './components/Footer';
import { MobileBottomNav } from './components/MobileBottomNav';
import { CatalogService } from './services/catalogService';
import { TrendingService } from './services/trendingService';
import { OfferService } from './services/offerService';
import { ErrorBoundary } from './components/Common/ErrorBoundary';

// Lazy-loaded domain views & heavy modals (keeps initial Login + Home bundles tiny & maplibre-free)
const TransportView = lazy(() =>
  import('./components/Transport/TransportView').then((m) => ({ default: m.TransportView }))
);
const FoodView = lazy(() =>
  import('./components/Food/FoodView').then((m) => ({ default: m.FoodView }))
);
const StoreMenuView = lazy(() =>
  import('./components/Food/StoreMenuView').then((m) => ({ default: m.StoreMenuView }))
);
const GroceryView = lazy(() =>
  import('./components/Grocery/GroceryView').then((m) => ({ default: m.GroceryView }))
);
const OrdersHistoryView = lazy(() =>
  import('./components/Orders/OrdersHistoryView').then((m) => ({ default: m.OrdersHistoryView }))
);
const ActiveFoodOrderTracker = lazy(() =>
  import('./components/Orders/ActiveFoodOrderTracker').then((m) => ({ default: m.ActiveFoodOrderTracker }))
);
const WishlistView = lazy(() =>
  import('./components/Wishlist/WishlistView').then((m) => ({ default: m.WishlistView }))
);
const CartDrawer = lazy(() =>
  import('./components/Cart/CartDrawer').then((m) => ({ default: m.CartDrawer }))
);
const CartConflictModal = lazy(() =>
  import('./components/Cart/CartConflictModal').then((m) => ({ default: m.CartConflictModal }))
);
const AuthModal = lazy(() =>
  import('./components/AuthModal').then((m) => ({ default: m.AuthModal }))
);
const ProfileModal = lazy(() =>
  import('./components/Profile/ProfileModal').then((m) => ({ default: m.ProfileModal }))
);
const NotificationsModal = lazy(() =>
  import('./components/Notifications/NotificationsModal').then((m) => ({ default: m.NotificationsModal }))
);
const ChatModal = lazy(() =>
  import('./components/Chat/ChatModal').then((m) => ({ default: m.ChatModal }))
);
const TermsModal = lazy(() =>
  import('./components/Terms/TermsModal').then((m) => ({ default: m.TermsModal }))
);
const OffersModal = lazy(() =>
  import('./components/Offers/OffersModal').then((m) => ({ default: m.OffersModal }))
);
const LocationPickerModal = lazy(() =>
  import('./components/Location/LocationPickerModal').then((m) => ({ default: m.LocationPickerModal }))
);

const RouteLoadingFallback: React.FC = () => (
  <div
    style={{
      minHeight: '42vh',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '32px',
    }}
    role="status"
    aria-live="polite"
  >
    <div
      style={{
        width: '28px',
        height: '28px',
        borderRadius: '9999px',
        border: '3px solid #F3C4FA',
        borderTopColor: '#9E00B5',
        animation: 'qSpin 0.7s linear infinite',
      }}
    />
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

function getInitialStoreIdFromPath(): string | null {
  if (typeof window === 'undefined') return null;
  const match = window.location.pathname.match(/^\/stores?\/([^/]+)\/?$/i);
  return match?.[1] ? decodeURIComponent(match[1]) : null;
}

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
  const { user, loading: authLoading, profileSyncing, signOut } = useAuth();
  const { wishlistIds, storeWishlistIds } = useWishlist();
  const totalWishlistCount = wishlistIds.size + storeWishlistIds.size;
  const {
    isLocationModalOpen,
    setIsLocationModalOpen,
    isOpen: isCartOpen,
    setIsOpen: setCartOpen,
    conflictInfo,
  } = useCart();
  const [domain, setDomain] = useState<DomainType>(getInitialDomainFromPath);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [profileInitialSection, setProfileInitialSection] = useState<'main' | 'addresses' | 'settings'>('main');
  const [profileModalOpen, setProfileModalOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.location.pathname.toLowerCase().startsWith('/profile');
  });
  const [notificationsModalOpen, setNotificationsModalOpen] = useState(false);
  const [chatModalOpen, setChatModalOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.location.pathname.toLowerCase().startsWith('/ai');
  });
  const [termsModalOpen, setTermsModalOpen] = useState(false);
  const [offersModalOpen, setOffersModalOpen] = useState(false);
  const [offersModalDomain, setOffersModalDomain] = useState<'all' | 'food' | 'grocery'>('all');
  const popstateUpdatingRef = useRef<boolean>(false);
  const hasMountedHistoryRef = useRef<boolean>(false);

  const handleOpenOffers = (initialDomain: 'all' | 'food' | 'grocery' = 'all') => {
    setOffersModalDomain(initialDomain);
    setOffersModalOpen(true);
  };

  // Deep linking to a specific store menu & search state
  const [activeStoreForMenu, setActiveStoreForMenu] = useState<Store | null>(null);
  const [deepLinkStoreId, setDeepLinkStoreId] = useState<string | null>(getInitialStoreIdFromPath);
  const [deepLinkStoreLoading, setDeepLinkStoreLoading] = useState<boolean>(() => Boolean(getInitialStoreIdFromPath()));
  const [unavailableStoreId, setUnavailableStoreId] = useState<string | null>(null);
  const activeStoreRef = useRef<Store | null>(null);
  activeStoreRef.current = activeStoreForMenu;
  const [transportCategory, setTransportCategory] = useState<'taxi' | 'logistics'>(() => {
    if (typeof window !== 'undefined' && window.location.pathname.toLowerCase().startsWith('/parcel')) {
      return 'logistics';
    }
    return 'taxi';
  });
  const [homeSearchQuery, setHomeSearchQuery] = useState('');

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const p = window.location.pathname.toLowerCase();
      if (p.startsWith('/cart') || p.startsWith('/checkout')) {
        setCartOpen(true);
      }
    }
  }, [setCartOpen]);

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
        (payload: any) => {
          if (cancelled) return;
          const nextRow = payload?.new;
          if (nextRow && nextRow.id) {
            if (
              nextRow.status === 'delivered' ||
              nextRow.status === 'cancelled' ||
              nextRow.payment_status === 'failed'
            ) {
              CatalogService.clearActiveOrderLocal();
              setActiveOrder(null);
              return;
            }
            setActiveOrder((prev) => {
              if (prev && prev.id === nextRow.id) {
                const merged = { ...prev, ...nextRow } as Order;
                CatalogService.saveActiveOrderLocal(merged);
                return merged;
              }
              return prev;
            });
            if (payload.eventType === 'INSERT') {
              void CatalogService.fetchActiveUserOrder(user.id).then((liveOrder) => {
                if (!cancelled) setActiveOrder(liveOrder);
              });
            }
            return;
          }
          void CatalogService.fetchActiveUserOrder(user.id).then((liveOrder) => {
            if (!cancelled) setActiveOrder(liveOrder);
          });
        }
      )
      .subscribe();

    return () => {
      cancelled = true;
      void supabase.removeChannel(channel);
    };
  }, [user?.id]);

  // Direct /store/:id deep-link loader with strict active-only validation
  useEffect(() => {
    if (!user?.id || !deepLinkStoreId) {
      setDeepLinkStoreLoading(false);
      return;
    }

    let cancelled = false;
    setDeepLinkStoreLoading(true);
    setUnavailableStoreId(null);

    void CatalogService.fetchStoreDetails(deepLinkStoreId).then((liveStore) => {
      if (cancelled) return;
      if (liveStore && liveStore.is_active !== false) {
        setActiveStoreForMenu(liveStore);
        setUnavailableStoreId(null);
        setDomain(liveStore.category === 'grocery' ? 'grocery' : 'food');
      } else {
        setActiveStoreForMenu(null);
        setUnavailableStoreId(deepLinkStoreId);
      }
      setDeepLinkStoreLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [user?.id, deepLinkStoreId]);

  // Centralized Supabase Realtime synchronization for QVendor stores & catalog items
  useEffect(() => {
    if (!user?.id) return;

    let syncTimer: number | null = null;
    const emitSync = (detail: { table: string; storeId?: string; isActive?: boolean }) => {
      if (syncTimer) window.clearTimeout(syncTimer);
      syncTimer = window.setTimeout(() => {
        window.dispatchEvent(new CustomEvent('quickora:catalog-sync', { detail }));
      }, 120);
    };

    const catalogChannel = supabase
      .channel(`app_catalog_sync_${user.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'stores' },
        (payload: any) => {
          const row = payload?.new || payload?.old;
          const storeId = row?.id as string | undefined;
          const nextIsActive = payload?.eventType === 'DELETE' ? false : payload?.new?.is_active;

          CatalogService.invalidateCatalogCache(storeId);
          TrendingService.invalidateTrendingCache();
          OfferService.invalidateOffersCache();

          if (storeId && activeStoreRef.current?.id === storeId && nextIsActive === false) {
            setActiveStoreForMenu((prev) =>
              prev ? { ...prev, is_active: false, isActive: false } : prev
            );
          }

          if (storeId && unavailableStoreId === storeId && nextIsActive === true) {
            setUnavailableStoreId(null);
            setDeepLinkStoreId(storeId);
          }

          emitSync({ table: 'stores', storeId, isActive: nextIsActive });
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'catalog_items' },
        (payload: any) => {
          const row = payload?.new || payload?.old;
          const storeId = row?.store_id as string | undefined;
          CatalogService.invalidateCatalogCache(storeId);
          emitSync({ table: 'catalog_items', storeId });
        }
      )
      .subscribe();

    const triggerCatalogSync = () => {
      CatalogService.invalidateCatalogCache(activeStoreRef.current?.id);
      TrendingService.invalidateTrendingCache();
      OfferService.invalidateOffersCache();
      emitSync({ table: 'stores', storeId: activeStoreRef.current?.id });
    };

    const onForegroundSync = () => {
      if (document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now - lastForegroundSyncAt < 3000) return;
      lastForegroundSyncAt = now;
      triggerCatalogSync();
    };
    let lastForegroundSyncAt = 0;
    window.addEventListener('focus', onForegroundSync);
    document.addEventListener('visibilitychange', onForegroundSync);

    // Fallback periodic sync for open tabs (since public.stores may not broadcast Realtime postgres_changes)
    const syncIntervalId = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      lastForegroundSyncAt = Date.now();
      triggerCatalogSync();
    }, 8000);

    return () => {
      if (syncTimer) window.clearTimeout(syncTimer);
      window.clearInterval(syncIntervalId);
      window.removeEventListener('focus', onForegroundSync);
      document.removeEventListener('visibilitychange', onForegroundSync);
      void supabase.removeChannel(catalogChannel);
    };
  }, [user?.id, unavailableStoreId]);

  // Listen for child contexts requesting authentication
  useEffect(() => {
    const onRequireAuth = () => setAuthModalOpen(true);
    window.addEventListener('quickora:require-auth', onRequireAuth);
    return () => window.removeEventListener('quickora:require-auth', onRequireAuth);
  }, []);

  const handleSelectStore = (store: Store) => {
    setUnavailableStoreId(null);
    setDeepLinkStoreId(null);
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

  // Global visualViewport + virtual keyboard + sticky header measurement observer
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

    const syncStickyOffsets = () => {
      const navEl = document.querySelector('.unified-navbar-root') as HTMLElement | null;
      if (navEl) {
        rootEl.style.setProperty('--navbar-height', `${Math.round(navEl.getBoundingClientRect().height)}px`);
      }
      const gHeaderEl = document.querySelector('.grocery-top-header') as HTMLElement | null;
      if (gHeaderEl) {
        rootEl.style.setProperty('--grocery-header-height', `${Math.round(gHeaderEl.getBoundingClientRect().height)}px`);
      }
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
    const navElInit = document.querySelector('.unified-navbar-root');
    const gHeaderInit = document.querySelector('.grocery-top-header');
    if (navElInit) ro.observe(navElInit);
    if (gHeaderInit) ro.observe(gHeaderInit);

    return () => {
      if (focusTimer) window.clearTimeout(focusTimer);
      vv?.removeEventListener('resize', syncViewportMetrics);
      vv?.removeEventListener('scroll', syncViewportMetrics);
      window.removeEventListener('resize', syncViewportMetrics);
      window.removeEventListener('resize', syncStickyOffsets);
      document.removeEventListener('focusin', handleFocusIn, true);
      document.removeEventListener('focusout', handleFocusOut, true);
      ro.disconnect();
    };
  }, [domain, activeStoreForMenu, isViewingActiveOrder]);

  // Dynamic per-domain SEO titles, descriptions, canonical URL & clean URL path sync
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const seo = DOMAIN_SEO_META[domain] || DOMAIN_SEO_META.home;
    const targetPath = chatModalOpen
      ? '/ai'
      : unavailableStoreId
      ? `/store/${encodeURIComponent(unavailableStoreId)}`
      : activeStoreForMenu
      ? `/store/${encodeURIComponent(activeStoreForMenu.id)}`
      : deepLinkStoreId && deepLinkStoreLoading
      ? `/store/${encodeURIComponent(deepLinkStoreId)}`
      : DOMAIN_PATHS[domain] || '/';
    document.title = chatModalOpen
      ? 'Quickora AI — Food, Grocery & Instant Ride Assistant | Quickora'
      : activeStoreForMenu
      ? `${activeStoreForMenu.name} in Punjai Puliyampatti — Order Online | Quickora`
      : seo.title;

    const descEl = document.querySelector('meta[name="description"]');
    if (descEl) {
      descEl.setAttribute(
        'content',
        activeStoreForMenu
          ? `Order online from ${activeStoreForMenu.name} in Punjai Puliyampatti via Quickora (quickora.net). Fast 15-minute local delivery across 638459.`
          : seo.description
      );
    }

    const canonicalEl = document.querySelector('link[rel="canonical"]');
    if (canonicalEl) {
      canonicalEl.setAttribute('href', `https://quickora.net${targetPath}`);
    }

    const hasAuthParams = window.location.search.includes('code=') || window.location.search.includes('wa_session=');
    if (!hasAuthParams && !popstateUpdatingRef.current && window.location.pathname !== targetPath) {
      try {
        if (hasMountedHistoryRef.current) {
          window.history.pushState({ domain, ai: chatModalOpen }, '', targetPath);
        } else {
          window.history.replaceState({ domain, ai: chatModalOpen }, '', targetPath);
        }
      } catch {}
    }
    hasMountedHistoryRef.current = true;
    popstateUpdatingRef.current = false;
  }, [domain, activeStoreForMenu, chatModalOpen, unavailableStoreId, deepLinkStoreId, deepLinkStoreLoading]);

  // Support browser / Android hardware Back navigation predictably
  useEffect(() => {
    const onPopState = () => {
      popstateUpdatingRef.current = true;
      if (window.location.pathname.toLowerCase().startsWith('/ai')) {
        setChatModalOpen(true);
        return;
      }
      if (chatModalOpen) {
        setChatModalOpen(false);
      }
      const nextStoreId = getInitialStoreIdFromPath();
      if (nextStoreId) {
        setDeepLinkStoreId(nextStoreId);
        return;
      }
      setDeepLinkStoreId(null);
      setUnavailableStoreId(null);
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
  }, [isViewingActiveOrder, activeStoreForMenu, chatModalOpen]);

  const profileCompleted = isProfileOnboardingComplete(user);
  const checkingProfile = Boolean(user && (authLoading || profileSyncing) && !profileCompleted);
  const needsOnboarding = Boolean(user && !authLoading && !profileSyncing && !profileCompleted);

  // Post-login & post-onboarding AI Model auto-open (opens existing Quickora AI on / or /ai once per login)
  useEffect(() => {
    if (!user?.id || !profileCompleted || typeof window === 'undefined') return;
    const sessionAiKey = `quickora_post_login_ai_done_${user.id}`;
    try {
      if (sessionStorage.getItem(sessionAiKey) === '1') return;
      sessionStorage.setItem(sessionAiKey, '1');
    } catch {
      // ignore storage restriction
    }
    const cleanPath = window.location.pathname.toLowerCase().replace(/\/+$/, '') || '/';
    if (cleanPath === '/' || cleanPath === '/ai') {
      setChatModalOpen(true);
    }
  }, [user?.id, profileCompleted]);

  if (checkingProfile) {
    return <RouteLoadingFallback />;
  }

  if (needsOnboarding) {
    return (
      <Suspense fallback={<RouteLoadingFallback />}>
        <AuthModal
          isOpen={true}
          isGate={true}
          requirePhoneCompletion={true}
          onClose={() => {}}
        />
      </Suspense>
    );
  }

  const hasValidUserPhone = Boolean(normalizePhone10(user?.phone));
  const needsPhoneCompletion = Boolean(user && !authLoading && !profileSyncing && !hasValidUserPhone);

  return (
    <div
      className={`app-root ${domain === 'transport' && !isViewingActiveOrder ? 'app-root--transport' : ''} ${
        isKeyboardOpen ? 'app-root--kb-open' : ''
      }`}
    >
      <Navbar
        currentDomain={domain}
        setDomain={(d) => {
          setDomain(d);
          setActiveStoreForMenu(null);
          setDeepLinkStoreId(null);
          setUnavailableStoreId(null);
          setIsViewingActiveOrder(false);
          if (d !== 'food' && d !== 'grocery') {
            setHomeSearchQuery('');
          }
        }}
        openAuthModal={() => setAuthModalOpen(true)}
        openNotifications={() => setNotificationsModalOpen(true)}
        openChat={() => setChatModalOpen(true)}
        openProfile={() => {
          if (user) {
            setProfileInitialSection('main');
            setProfileModalOpen(true);
          } else {
            setAuthModalOpen(true);
          }
        }}
        openOffers={() => handleOpenOffers('all')}
        wishlistCount={totalWishlistCount}
        profileOpen={profileModalOpen}
        onOpenSavedAddresses={() => {
          if (user) {
            setProfileInitialSection('addresses');
            setProfileModalOpen(true);
          } else {
            setAuthModalOpen(true);
          }
        }}
        onOpenAccountSettings={() => {
          if (user) {
            setProfileInitialSection('settings');
            setProfileModalOpen(true);
          } else {
            setAuthModalOpen(true);
          }
        }}
        onLogout={async () => {
          await signOut();
        }}
      />

      <main className="main-viewport">
        {deepLinkStoreLoading ? (
          <RouteLoadingFallback />
        ) : unavailableStoreId ? (
          <div style={{ minHeight: '68vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px' }}>
            <div style={{ maxWidth: '420px', width: '100%', background: '#FFFFFF', borderRadius: '20px', padding: '28px 24px', textAlign: 'center', boxShadow: '0 10px 30px rgba(17, 24, 39, 0.08)', border: '1px solid #F3F4F6' }}>
              <div style={{ width: '56px', height: '56px', borderRadius: '9999px', background: '#FEF2F2', color: '#DC2626', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', marginBottom: '14px', fontSize: '24px' }}>
                🔒
              </div>
              <h2 style={{ margin: '0 0 8px', fontSize: '20px', fontWeight: 800, color: '#111827' }}>
                Store Unavailable
              </h2>
              <p style={{ margin: '0 0 20px', fontSize: '14px', lineHeight: 1.5, color: '#6B7280' }}>
                This store is currently inactive or no longer available for new orders. Existing historical orders remain accessible in your Orders tab.
              </p>
              <div style={{ display: 'flex', gap: '10px', justifyContent: 'center', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={() => {
                    setUnavailableStoreId(null);
                    setDeepLinkStoreId(null);
                    setActiveStoreForMenu(null);
                    setDomain('food');
                  }}
                  style={{ border: 'none', borderRadius: '14px', padding: '12px 18px', fontSize: '14px', fontWeight: 700, background: 'linear-gradient(135deg, #9E00B5 0%, #7C008E 100%)', color: '#FFFFFF', cursor: 'pointer' }}
                >
                  Explore Active Stores
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setUnavailableStoreId(null);
                    setDeepLinkStoreId(null);
                    setActiveStoreForMenu(null);
                    setDomain('orders');
                  }}
                  style={{ border: '1px solid #E5E7EB', borderRadius: '14px', padding: '12px 18px', fontSize: '14px', fontWeight: 700, background: '#FFFFFF', color: '#374151', cursor: 'pointer' }}
                >
                  View My Orders
                </button>
              </div>
            </div>
          </div>
        ) : isViewingActiveOrder && activeOrder ? (
          <Suspense fallback={<RouteLoadingFallback />}>
            <ActiveFoodOrderTracker
              order={activeOrder}
              onBack={() => setIsViewingActiveOrder(false)}
              onOpenSupport={() => setChatModalOpen(true)}
            />
          </Suspense>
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
                <Suspense fallback={<RouteLoadingFallback />}>
                  <TransportView
                    openAuthModal={() => setAuthModalOpen(true)}
                    openNotifications={() => setNotificationsModalOpen(true)}
                    openProfile={() => setProfileModalOpen(true)}
                    setDomain={setDomain}
                    initialVehicleCategory={transportCategory}
                  />
                </Suspense>
              </ErrorBoundary>
            )}

            {domain === 'food' && (
              <Suspense fallback={<RouteLoadingFallback />}>
                {activeStoreForMenu ? (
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
                )}
              </Suspense>
            )}

            {domain === 'grocery' && (
              <Suspense fallback={<RouteLoadingFallback />}>
                {activeStoreForMenu ? (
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
                )}
              </Suspense>
            )}

            {domain === 'orders' && (
              <Suspense fallback={<RouteLoadingFallback />}>
                <OrdersHistoryView
                  openAuthModal={() => setAuthModalOpen(true)}
                  onOpenSupport={() => setChatModalOpen(true)}
                  onTrackRide={() => setDomain('transport')}
                  onExploreStores={() => setDomain('food')}
                />
              </Suspense>
            )}

            {domain === 'wishlist' && (
              <Suspense fallback={<RouteLoadingFallback />}>
                <WishlistView
                  onSelectStore={handleSelectStore}
                  onExploreFood={() => setDomain('food')}
                  openAuthModal={() => setAuthModalOpen(true)}
                />
              </Suspense>
            )}
          </>
        )}
      </main>

      {isCartOpen && (
        <Suspense fallback={null}>
          <CartDrawer
            openAuthModal={() => setAuthModalOpen(true)}
            onOrderPlaced={handleOrderPlaced}
            onOpenOffers={() => handleOpenOffers('all')}
          />
        </Suspense>
      )}

      {conflictInfo?.isOpen && (
        <Suspense fallback={null}>
          <CartConflictModal />
        </Suspense>
      )}

      {(authModalOpen || needsPhoneCompletion) && (
        <Suspense fallback={null}>
          <AuthModal
            isOpen={true}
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
            initialSection={profileInitialSection}
            onNavigateOrders={() => {
              setIsViewingActiveOrder(false);
              setActiveStoreForMenu(null);
              setDomain('orders');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onNavigateWishlist={() => {
              setIsViewingActiveOrder(false);
              setActiveStoreForMenu(null);
              setDomain('wishlist');
              window.scrollTo({ top: 0, behavior: 'smooth' });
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
          <TermsModal isOpen={termsModalOpen} onClose={() => setTermsModalOpen(false)} />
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

export default function AuthenticatedApp() {
  return (
    <WishlistProvider>
      <CartProvider>
        <NotificationProvider>
          <AppContent />
        </NotificationProvider>
      </CartProvider>
    </WishlistProvider>
  );
}
