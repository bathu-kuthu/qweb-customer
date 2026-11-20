import React, { createContext, useContext, useState, useEffect, useMemo, useCallback } from 'react';
import { CartItem, CatalogItem, AppliedCoupon, DeliveryLocation, CartStoreInfo, DeliveryFeeConfig } from '../types';
import { CatalogService } from '../services/catalogService';
import { AddressService, FoodAddress } from '../services/addressService';
import { useAuth } from './AuthContext';

export function formatFoodAddress(addr: FoodAddress): string {
  return `${addr.door_flat ? addr.door_flat + ', ' : ''}${addr.street}${
    addr.landmark ? `, ${addr.landmark}` : ''
  }, ${addr.city}`;
}

export interface CartConflictInfo {
  isOpen: boolean;
  existingStoreName: string;
  newStoreName: string;
  pendingItem: CatalogItem;
  pendingQuantity?: number;
  pendingDomain: 'food' | 'grocery';
  pendingStoreDetails?: Partial<CartStoreInfo>;
}

interface CartContextType {
  items: CartItem[];
  store: CartStoreInfo | null;
  deliveryLocation: DeliveryLocation;
  setDeliveryLocation: (loc: DeliveryLocation) => void;
  savedAddresses: FoodAddress[];
  loadingAddresses: boolean;
  refreshSavedAddresses: () => Promise<FoodAddress[]>;
  customerPhone: string;
  setCustomerPhone: (phone: string) => void;
  appliedCoupon: AppliedCoupon | null;
  stagedCoupon: string | null;
  applyCoupon: (code: string) => Promise<{ success: boolean; message?: string }>;
  stageCoupon: (
    code: string,
    targetStoreId?: string | null
  ) => Promise<{ success: boolean; staged?: boolean; message?: string }>;
  clearStagedCoupon: () => void;
  removeCoupon: () => void;
  activeCoupon: string | null;
  addItem: (
    item: CatalogItem,
    storeName: string,
    domain: 'food' | 'grocery',
    storeDetails?: Partial<CartStoreInfo>,
    quantity?: number
  ) => void;
  removeItem: (itemId: string) => void;
  updateQuantity: (itemId: string, delta: number) => void;
  clearCart: () => void;
  totalItems: number;
  subtotal: number;
  distanceKm: number;
  deliveryFee: number;
  gstAmount: number;
  discount: number;
  total: number;
  isTotalValid: boolean;
  isLocationModalOpen: boolean;
  setIsLocationModalOpen: (open: boolean) => void;
  isOpen: boolean;
  setIsOpen: (open: boolean) => void;
  conflictInfo: CartConflictInfo | null;
  confirmReplaceCart: () => void;
  cancelReplaceCart: () => void;
}

const UNSELECTED_LOCATION: DeliveryLocation = {
  lat: 11.3530,
  lng: 77.1610,
  address: '',
  label: '',
};

const CartContext = createContext<CartContextType>({
  items: [],
  store: null,
  deliveryLocation: UNSELECTED_LOCATION,
  setDeliveryLocation: () => {},
  savedAddresses: [],
  loadingAddresses: false,
  refreshSavedAddresses: async () => [],
  customerPhone: '',
  setCustomerPhone: () => {},
  appliedCoupon: null,
  stagedCoupon: null,
  applyCoupon: async () => ({ success: false }),
  stageCoupon: async () => ({ success: false }),
  clearStagedCoupon: () => {},
  removeCoupon: () => {},
  activeCoupon: null,
  addItem: () => {},
  removeItem: () => {},
  updateQuantity: () => {},
  clearCart: () => {},
  totalItems: 0,
  subtotal: 0,
  distanceKm: 1.5,
  deliveryFee: 30,
  gstAmount: 5.4,
  discount: 0,
  total: 0,
  isTotalValid: false,
  isLocationModalOpen: false,
  setIsLocationModalOpen: () => {},
  isOpen: false,
  setIsOpen: () => {},
  conflictInfo: null,
  confirmReplaceCart: () => {},
  cancelReplaceCart: () => {},
});

export const CartProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const [liveFeeConfig, setLiveFeeConfig] = useState<Partial<DeliveryFeeConfig> | undefined>(undefined);
  const [items, setItems] = useState<CartItem[]>(() => {
    try {
      const raw = localStorage.getItem('quickora_web_cart');
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });

  const [store, setStore] = useState<CartStoreInfo | null>(() => {
    try {
      const raw = localStorage.getItem('quickora_web_cart_store');
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  });

  const [deliveryLocation, setDeliveryLocation] = useState<DeliveryLocation>(() => {
    try {
      const raw = localStorage.getItem('quickora_web_delivery_location');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (
          parsed &&
          parsed.addressId &&
          typeof parsed.address === 'string' &&
          parsed.address.trim().length > 0 &&
          parsed.address !== 'Plot 24, Gandhi Nagar, Punjai Puliyampatti' &&
          Number.isFinite(parsed.lat) &&
          Number.isFinite(parsed.lng)
        ) {
          return parsed;
        }
      }
      return UNSELECTED_LOCATION;
    } catch {
      return UNSELECTED_LOCATION;
    }
  });
  const [savedAddresses, setSavedAddresses] = useState<FoodAddress[]>([]);
  const [loadingAddresses, setLoadingAddresses] = useState(false);

  const [customerPhone, setCustomerPhoneState] = useState<string>(() => {
    try {
      return localStorage.getItem('quickora_web_customer_phone') || '';
    } catch {
      return '';
    }
  });

  const [appliedCoupon, setAppliedCoupon] = useState<AppliedCoupon | null>(() => {
    try {
      const raw = localStorage.getItem('quickora_web_applied_coupon');
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  });

  const [stagedCoupon, setStagedCoupon] = useState<string | null>(() => {
    try {
      return localStorage.getItem('quickora_web_staged_coupon') || null;
    } catch {
      return null;
    }
  });

  const [isOpen, setIsOpen] = useState(false);
  const [isLocationModalOpen, setIsLocationModalOpen] = useState(false);
  const [conflictInfo, setConflictInfo] = useState<CartConflictInfo | null>(null);

  // Sync to localStorage
  useEffect(() => {
    localStorage.setItem('quickora_web_cart', JSON.stringify(items));
    if (items.length === 0) {
      setStore(null);
      localStorage.removeItem('quickora_web_cart_store');
      setAppliedCoupon(null);
      localStorage.removeItem('quickora_web_applied_coupon');
    }
  }, [items]);

  useEffect(() => {
    if (store) {
      localStorage.setItem('quickora_web_cart_store', JSON.stringify(store));
    }
  }, [store]);

  useEffect(() => {
    try {
      if (deliveryLocation?.addressId && deliveryLocation?.address?.trim()) {
        localStorage.setItem('quickora_web_delivery_location', JSON.stringify(deliveryLocation));
      } else {
        localStorage.removeItem('quickora_web_delivery_location');
      }
    } catch {}
  }, [deliveryLocation]);

  const setCustomerPhone = useCallback((phone: string) => {
    const digits = phone.replace(/\D/g, '').slice(0, 10);
    setCustomerPhoneState(digits);
    try {
      localStorage.setItem('quickora_web_customer_phone', digits);
    } catch {}
  }, []);

  const refreshSavedAddresses = useCallback(async (): Promise<FoodAddress[]> => {
    if (!user?.id) {
      setSavedAddresses([]);
      setDeliveryLocation(UNSELECTED_LOCATION);
      return [];
    }
    setLoadingAddresses(true);
    try {
      const list = await AddressService.list(true);
      setSavedAddresses(list);
      if (list.length === 0) {
        setDeliveryLocation(UNSELECTED_LOCATION);
        return [];
      }
      setDeliveryLocation((prev) => {
        const matched = prev?.addressId ? list.find((a) => a.id === prev.addressId) : undefined;
        const chosen = matched || list.find((a) => a.is_default) || list[0];
        const formatted = formatFoodAddress(chosen);
        return {
          lat: chosen.lat,
          lng: chosen.lng,
          address: formatted,
          label: chosen.label || 'Home',
          addressId: chosen.id,
        };
      });
      const firstPhoneSource = list.find((a) => a.is_default) || list[0];
      if (!customerPhone && firstPhoneSource?.phone) {
        const clean = firstPhoneSource.phone.replace(/\D/g, '').slice(-10);
        if (clean.length === 10) setCustomerPhone(clean);
      }
      return list;
    } catch {
      return [];
    } finally {
      setLoadingAddresses(false);
    }
  }, [user?.id, customerPhone, setCustomerPhone]);

  useEffect(() => {
    if (!user?.id) {
      setSavedAddresses([]);
      setDeliveryLocation(UNSELECTED_LOCATION);
      try {
        localStorage.removeItem('quickora_web_delivery_location');
      } catch {}
      return;
    }
    refreshSavedAddresses();
  }, [user?.id, refreshSavedAddresses]);

  const addItem = (
    item: CatalogItem,
    storeName: string,
    domain: 'food' | 'grocery',
    storeDetails?: Partial<CartStoreInfo>,
    quantity: number = 1
  ) => {
    const safeQuantity = Math.max(1, Math.floor(Number(quantity) || 1));
    const incomingStoreId = item.storeId || storeDetails?.id;
    const incomingStoreName = storeName || item.storeName || storeDetails?.name || 'Quickora Store';

    // 1. Single-Store Constraint Check
    if (items.length > 0) {
      const currentStoreId = items[0].item.storeId || store?.id;
      const currentStoreName = items[0].storeName || store?.name || 'Current Store';

      const isMismatch =
        (currentStoreId && incomingStoreId && currentStoreId !== incomingStoreId) ||
        (currentStoreName && incomingStoreName && currentStoreName.toLowerCase().trim() !== incomingStoreName.toLowerCase().trim());

      if (isMismatch) {
        setConflictInfo({
          isOpen: true,
          existingStoreName: currentStoreName,
          newStoreName: incomingStoreName,
          pendingItem: item,
          pendingQuantity: safeQuantity,
          pendingDomain: domain,
          pendingStoreDetails: storeDetails,
        });
        return;
      }
    }

    // Set or update store info
    if (!store || items.length === 0) {
      setStore({
        id: incomingStoreId || 'store_' + Math.random().toString(36).substring(2, 8),
        name: incomingStoreName,
        domain,
        minOrder: storeDetails?.minOrder,
        latitude: storeDetails?.latitude,
        longitude: storeDetails?.longitude,
        address: storeDetails?.address,
      });
    }

    // 2. Add or increment item
    setItems(prev => {
      const idx = prev.findIndex(i => i.item.id === item.id);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx].quantity += safeQuantity;
        return copy;
      }
      return [...prev, { item, quantity: safeQuantity, storeName: incomingStoreName, domain }];
    });
  };

  const confirmReplaceCart = () => {
    if (!conflictInfo) return;
    const { pendingItem, pendingQuantity, newStoreName, pendingDomain, pendingStoreDetails } = conflictInfo;
    const safeQty = Math.max(1, Math.floor(Number(pendingQuantity) || 1));

    const newStore: CartStoreInfo = {
      id: pendingItem.storeId || pendingStoreDetails?.id || 'store_' + Math.random().toString(36).substring(2, 8),
      name: newStoreName,
      domain: pendingDomain,
      minOrder: pendingStoreDetails?.minOrder,
      latitude: pendingStoreDetails?.latitude,
      longitude: pendingStoreDetails?.longitude,
      address: pendingStoreDetails?.address,
    };

    setStore(newStore);
    setItems([
      {
        item: pendingItem,
        quantity: safeQty,
        storeName: newStoreName,
        domain: pendingDomain,
      },
    ]);
    setAppliedCoupon(null);
    localStorage.removeItem('quickora_web_applied_coupon');
    setConflictInfo(null);
  };

  const cancelReplaceCart = () => {
    setConflictInfo(null);
  };

  const removeItem = (itemId: string) => {
    setItems(prev => prev.filter(i => i.item.id !== itemId));
  };

  const updateQuantity = (itemId: string, delta: number) => {
    setItems(prev => {
      return prev
        .map(i => {
          if (i.item.id === itemId) {
            const nextQty = Math.min(99, i.quantity + Math.trunc(delta));
            return nextQty > 0 ? { ...i, quantity: nextQty } : null;
          }
          return i;
        })
        .filter(Boolean) as CartItem[];
    });
  };

  const clearCart = () => {
    setItems([]);
    setStore(null);
    setAppliedCoupon(null);
    setStagedCoupon(null);
    localStorage.removeItem('quickora_web_cart_store');
    localStorage.removeItem('quickora_web_applied_coupon');
    localStorage.removeItem('quickora_web_staged_coupon');
  };

  // ── Authoritative Financial Calculations ────────────────────────────────────
  const totalItems = useMemo(() => items.reduce((acc, cur) => acc + cur.quantity, 0), [items]);
  const subtotal = useMemo(
    () => items.reduce((acc, cur) => acc + (cur.item.price * cur.quantity), 0),
    [items]
  );

  // Compute Distance based on store coords and delivery location
  const distanceKm = useMemo(() => {
    if (store?.latitude && store?.longitude && deliveryLocation.lat && deliveryLocation.lng) {
      return CatalogService.calculateDistance(
        store.latitude,
        store.longitude,
        deliveryLocation.lat,
        deliveryLocation.lng
      );
    }
    return 1.8; // canonical default within town
  }, [store, deliveryLocation]);

  // Fetch live delivery fee config from DB for preview accuracy
  useEffect(() => {
    let cancelled = false;
    CatalogService.fetchDeliveryFeeConfig(store?.domain || 'food', false).then(cfg => {
      if (!cancelled) setLiveFeeConfig(cfg);
    });
    return () => {
      cancelled = true;
    };
  }, [store?.domain]);

  // Delivery Fee calculation (live DB fee config)
  const { deliveryFee, gstAmount } = useMemo(() => {
    if (items.length === 0) {
      return { deliveryFee: 0, gstAmount: 0 };
    }
    const feeRes = CatalogService.calculateDeliveryFee(distanceKm, liveFeeConfig);
    return {
      deliveryFee: feeRes.deliveryFee,
      gstAmount: feeRes.gstAmount,
    };
  }, [distanceKm, items.length, liveFeeConfig]);

  // Dynamic Discount calculation (recomputes cleanly when item quantities change)
  const discount = useMemo(() => {
    if (!appliedCoupon || items.length === 0) return 0;
    if (appliedCoupon.min_order_amount && subtotal < appliedCoupon.min_order_amount) {
      return 0;
    }
    if (appliedCoupon.discount_type === 'percentage' && appliedCoupon.discount_value != null) {
      let computed = Math.round((subtotal * appliedCoupon.discount_value) / 100);
      if (appliedCoupon.max_discount_amount && computed > appliedCoupon.max_discount_amount) {
        computed = appliedCoupon.max_discount_amount;
      }
      return Math.min(computed, subtotal);
    }
    const fixedVal = appliedCoupon.discount_value ?? appliedCoupon.discount ?? 0;
    return Math.min(fixedVal, subtotal);
  }, [appliedCoupon, subtotal, items.length]);

  const total = useMemo(() => {
    if (items.length === 0) return 0;
    const discountedSubtotal = Math.max(0, subtotal - discount);
    return Number((discountedSubtotal + deliveryFee + gstAmount).toFixed(2));
  }, [items.length, subtotal, discount, deliveryFee, gstAmount]);

  const isTotalValid = total > 0 && Number.isFinite(total);

  // Coupon validation & application (bound to authenticated user)
  const applyCoupon = useCallback(
    async (code: string): Promise<{ success: boolean; message?: string }> => {
      const cleanCode = code.trim().toUpperCase();
      const res = await CatalogService.validateCoupon(
        cleanCode,
        store?.id,
        subtotal,
        user?.id
      );

      if (res.valid && res.coupon && res.discount !== undefined) {
        const applied: AppliedCoupon = {
          id: res.coupon.id,
          code: res.coupon.code,
          discount: res.discount,
          discount_type: res.coupon.discount_type,
          discount_value: res.coupon.discount_value,
          max_discount_amount: res.coupon.max_discount_amount,
          min_order_amount: res.coupon.min_order_amount,
          store_id: res.coupon.store_id,
          source: res.coupon.source,
        };
        setAppliedCoupon(applied);
        localStorage.setItem('quickora_web_applied_coupon', JSON.stringify(applied));
        setStagedCoupon(null);
        localStorage.removeItem('quickora_web_staged_coupon');
        return { success: true };
      }

      return { success: false, message: res.message || 'Invalid coupon code.' };
    },
    [store, subtotal, user?.id]
  );

  // Stage a promotion code from Home/Offers/Store banner so it auto-applies once cart is ready
  const stageCoupon = useCallback(
    async (
      code: string,
      targetStoreId?: string | null
    ): Promise<{ success: boolean; staged?: boolean; message?: string }> => {
      const cleanCode = code.trim().toUpperCase();
      if (!cleanCode) return { success: false, message: 'Invalid promo code.' };

      if (items.length > 0 && targetStoreId && store?.id && store.id !== targetStoreId) {
        setStagedCoupon(cleanCode);
        localStorage.setItem('quickora_web_staged_coupon', cleanCode);
        return {
          success: true,
          staged: true,
          message: `Coupon '${cleanCode}' activated for selected store.`,
        };
      }

      if (items.length > 0) {
        const res = await applyCoupon(cleanCode);
        if (res.success) {
          return { success: true };
        }
        // If min order not met yet, stage it so it auto-applies as user adds items
        if (res.message?.toLowerCase().includes('minimum order')) {
          setStagedCoupon(cleanCode);
          localStorage.setItem('quickora_web_staged_coupon', cleanCode);
          return { success: false, staged: true, message: res.message };
        }
        return { success: false, message: res.message };
      }

      setStagedCoupon(cleanCode);
      localStorage.setItem('quickora_web_staged_coupon', cleanCode);
      return { success: true, staged: true };
    },
    [items.length, store, applyCoupon]
  );

  const clearStagedCoupon = useCallback(() => {
    setStagedCoupon(null);
    localStorage.removeItem('quickora_web_staged_coupon');
  }, []);

  const removeCoupon = useCallback(() => {
    setAppliedCoupon(null);
    setStagedCoupon(null);
    localStorage.removeItem('quickora_web_applied_coupon');
    localStorage.removeItem('quickora_web_staged_coupon');
  }, []);

  // Re-verify any persisted appliedCoupon against DB when items/store/user changes
  useEffect(() => {
    if (!appliedCoupon?.code || items.length === 0) return;
    let cancelled = false;
    CatalogService.validateCoupon(appliedCoupon.code, store?.id, subtotal, user?.id).then(res => {
      if (cancelled) return;
      if (!res.valid && !res.message?.toLowerCase().includes('minimum order')) {
        setAppliedCoupon(null);
        localStorage.removeItem('quickora_web_applied_coupon');
      }
    });
    return () => {
      cancelled = true;
    };
  }, [appliedCoupon?.code, items.length, store?.id, subtotal, user?.id]);

  // Automatically validate & apply staged coupon as items are added or subtotal increases
  useEffect(() => {
    if (!stagedCoupon || items.length === 0) return;
    if (appliedCoupon?.code === stagedCoupon) return;

    let cancelled = false;
    CatalogService.validateCoupon(stagedCoupon, store?.id, subtotal, user?.id).then(res => {
      if (cancelled) return;
      if (res.valid && res.coupon && res.discount !== undefined) {
        const applied: AppliedCoupon = {
          id: res.coupon.id,
          code: res.coupon.code,
          discount: res.discount,
          discount_type: res.coupon.discount_type,
          discount_value: res.coupon.discount_value,
          max_discount_amount: res.coupon.max_discount_amount,
          min_order_amount: res.coupon.min_order_amount,
          store_id: res.coupon.store_id,
          source: res.coupon.source,
        };
        setAppliedCoupon(applied);
        localStorage.setItem('quickora_web_applied_coupon', JSON.stringify(applied));
        setStagedCoupon(null);
        localStorage.removeItem('quickora_web_staged_coupon');
      }
    });

    return () => {
      cancelled = true;
    };
  }, [stagedCoupon, items.length, subtotal, store?.id, appliedCoupon?.code, user?.id]);

  return (
    <CartContext.Provider
      value={{
        items,
        store,
        deliveryLocation,
        setDeliveryLocation,
        savedAddresses,
        loadingAddresses,
        refreshSavedAddresses,
        customerPhone,
        setCustomerPhone,
        appliedCoupon,
        stagedCoupon,
        applyCoupon,
        stageCoupon,
        clearStagedCoupon,
        removeCoupon,
        activeCoupon: appliedCoupon?.code || stagedCoupon || null,
        addItem,
        removeItem,
        updateQuantity,
        clearCart,
        totalItems,
        subtotal,
        distanceKm,
        deliveryFee,
        gstAmount,
        discount,
        total,
        isTotalValid,
        isOpen,
        setIsOpen,
        isLocationModalOpen,
        setIsLocationModalOpen,
        conflictInfo,
        confirmReplaceCart,
        cancelReplaceCart,
      }}
    >
      {children}
    </CartContext.Provider>
  );
};

export const useCart = () => useContext(CartContext);
