import React, { createContext, useContext, useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { CartItem, CatalogItem, AppliedCoupon, DeliveryLocation, CartStoreInfo, DeliveryFeeConfig } from '../types';
import { CatalogService } from '../services/catalogService';
import { AddressService, FoodAddress } from '../services/addressService';
import { useAuth } from './AuthContext';
import {
  MULTI_STORE_RULE_DEFAULTS,
  MultiStoreFeeBreakdown,
  calculateMultiStoreDeliveryFee,
  getMaxInterStoreDistanceKm,
} from '../utils/multiStoreFee';
import { GROCERY_DEFAULT_LOCATION, GROCERY_STORE_ID } from '../constants/hubs';
import { subscribeFeeConfigUpdates } from '../services/feeEngine';

export function formatFoodAddress(addr: FoodAddress): string {
  return `${addr.door_flat ? addr.door_flat + ', ' : ''}${addr.street}${addr.landmark ? `, ${addr.landmark}` : ''
    }, ${addr.city}`;
}

export interface CartConflictInfo {
  isOpen: boolean;
  reason: 'max_stores' | 'too_far' | 'disabled';
  existingStoreName: string;
  newStoreName: string;
  interStoreDistanceKm?: number;
  maxInterStoreKm?: number;
  maxStores?: number;
  pendingItem: CatalogItem;
  pendingQuantity?: number;
  pendingDomain: 'food' | 'grocery';
  pendingStoreDetails?: Partial<CartStoreInfo>;
}

export interface CartStoreGroup {
  store: CartStoreInfo;
  items: CartItem[];
  subtotal: number;
  isPrimary: boolean;
  minRequired: number;
  isMinSatisfied: boolean;
}

export interface MultiStoreRuleConfig {
  enabled: boolean;
  maxStores: number;
  maxInterStoreKm: number;
  minExtraStoreSubtotal: number;
  extraStopFee: number;
  extraStopIncludedKm: number;
}

interface CartContextType {
  items: CartItem[];
  store: CartStoreInfo | null;
  stores: CartStoreInfo[];
  storeGroups: CartStoreGroup[];
  feeBreakdown: MultiStoreFeeBreakdown;
  multiStoreConfig: MultiStoreRuleConfig;
  deliveryLocation: DeliveryLocation;
  setDeliveryLocation: (loc: DeliveryLocation) => void;
  hasConfirmedAddress: boolean;
  requireDeliveryAddress: () => boolean;
  savedAddresses: FoodAddress[];
  loadingAddresses: boolean;
  refreshSavedAddresses: () => Promise<FoodAddress[]>;
  customerPhone: string;
  setCustomerPhone: (phone: string) => void;
  secondaryPhone: string;
  setSecondaryPhone: (phone: string) => void;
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
  removeStore: (storeId: string) => void;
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

const EMPTY_FEE_BREAKDOWN = calculateMultiStoreDeliveryFee(
  [],
  GROCERY_DEFAULT_LOCATION.lat,
  GROCERY_DEFAULT_LOCATION.lng
);

const DEFAULT_RULE_CONFIG: MultiStoreRuleConfig = {
  enabled: MULTI_STORE_RULE_DEFAULTS.multi_store_enabled,
  maxStores: MULTI_STORE_RULE_DEFAULTS.max_stores_per_order,
  maxInterStoreKm: MULTI_STORE_RULE_DEFAULTS.max_inter_store_km,
  minExtraStoreSubtotal: MULTI_STORE_RULE_DEFAULTS.min_extra_store_subtotal,
  extraStopFee: MULTI_STORE_RULE_DEFAULTS.extra_stop_fee,
  extraStopIncludedKm: MULTI_STORE_RULE_DEFAULTS.extra_stop_included_km,
};

const CartContext = createContext<CartContextType>({
  items: [],
  store: null,
  stores: [],
  storeGroups: [],
  feeBreakdown: EMPTY_FEE_BREAKDOWN,
  multiStoreConfig: DEFAULT_RULE_CONFIG,
  deliveryLocation: UNSELECTED_LOCATION,
  setDeliveryLocation: () => { },
  hasConfirmedAddress: false,
  requireDeliveryAddress: () => false,
  savedAddresses: [],
  loadingAddresses: false,
  refreshSavedAddresses: async () => [],
  customerPhone: '',
  setCustomerPhone: () => { },
  secondaryPhone: '',
  setSecondaryPhone: () => { },
  appliedCoupon: null,
  stagedCoupon: null,
  applyCoupon: async () => ({ success: false }),
  stageCoupon: async () => ({ success: false }),
  clearStagedCoupon: () => { },
  removeCoupon: () => { },
  activeCoupon: null,
  addItem: () => { },
  removeItem: () => { },
  removeStore: () => { },
  updateQuantity: () => { },
  clearCart: () => { },
  totalItems: 0,
  subtotal: 0,
  distanceKm: 1.5,
  deliveryFee: 30,
  gstAmount: 5.4,
  discount: 0,
  total: 0,
  isTotalValid: false,
  isLocationModalOpen: false,
  setIsLocationModalOpen: () => { },
  isOpen: false,
  setIsOpen: () => { },
  conflictInfo: null,
  confirmReplaceCart: () => { },
  cancelReplaceCart: () => { },
});

function resolveItemStoreId(ci: CartItem, fallbackStore?: CartStoreInfo | null): string {
  return ci.item.storeId || fallbackStore?.id || `store_${ci.storeName.toLowerCase().trim()}`;
}

export const CartProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const [liveFeeConfig, setLiveFeeConfig] = useState<Partial<DeliveryFeeConfig> | undefined>(undefined);
  const [items, setItems] = useState<CartItem[]>(() => {
    try {
      const raw = localStorage.getItem('quickora_web_cart');
      const parsed: CartItem[] = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(parsed)) return [];
      return parsed.map((ci) =>
        ci?.domain === 'grocery'
          ? {
            ...ci,
            storeName: GROCERY_DEFAULT_LOCATION.name,
            item: {
              ...ci.item,
              storeId: GROCERY_STORE_ID,
              storeName: GROCERY_DEFAULT_LOCATION.name,
            },
          }
          : ci
      );
    } catch {
      return [];
    }
  });

  const [stores, setStores] = useState<CartStoreInfo[]>(() => {
    const normalizeStores = (list: CartStoreInfo[]) => {
      if (list.length > 0 && list.every((s) => s.domain === 'grocery')) {
        return [
          {
            id: GROCERY_STORE_ID,
            name: GROCERY_DEFAULT_LOCATION.name,
            domain: 'grocery' as const,
            minOrder: GROCERY_DEFAULT_LOCATION.minOrder,
            latitude: GROCERY_DEFAULT_LOCATION.lat,
            longitude: GROCERY_DEFAULT_LOCATION.lng,
            address: 'Punjai Puliyampatti, Tamil Nadu 638459',
          },
        ];
      }
      return list;
    };
    try {
      const rawMulti = localStorage.getItem('quickora_web_cart_stores');
      if (rawMulti) {
        const parsed = JSON.parse(rawMulti);
        if (Array.isArray(parsed) && parsed.length > 0) return normalizeStores(parsed);
      }
      const rawSingle = localStorage.getItem('quickora_web_cart_store');
      if (rawSingle) {
        const parsedSingle = JSON.parse(rawSingle);
        if (parsedSingle && parsedSingle.id) return normalizeStores([parsedSingle]);
      }
      return [];
    } catch {
      return [];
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

  const [secondaryPhone, setSecondaryPhoneState] = useState<string>(() => {
    try {
      return localStorage.getItem('quickora_web_secondary_phone') || '';
    } catch {
      return '';
    }
  });

  const pendingAddressItemRef = useRef<{
    item: CatalogItem;
    storeName: string;
    domain: 'food' | 'grocery';
    storeDetails?: Partial<CartStoreInfo>;
    quantity?: number;
  } | null>(null);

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

  // Primary store for backward compatibility across existing consumers
  const store = stores[0] || null;

  const multiStoreConfig: MultiStoreRuleConfig = useMemo(
    () => ({
      enabled: liveFeeConfig?.multi_store_enabled ?? MULTI_STORE_RULE_DEFAULTS.multi_store_enabled,
      maxStores: Math.max(1, Number(liveFeeConfig?.max_stores_per_order ?? MULTI_STORE_RULE_DEFAULTS.max_stores_per_order)),
      maxInterStoreKm: Number(liveFeeConfig?.max_inter_store_km ?? MULTI_STORE_RULE_DEFAULTS.max_inter_store_km),
      minExtraStoreSubtotal: Number(
        liveFeeConfig?.min_extra_store_subtotal ?? MULTI_STORE_RULE_DEFAULTS.min_extra_store_subtotal
      ),
      extraStopFee: Number(liveFeeConfig?.extra_stop_fee ?? MULTI_STORE_RULE_DEFAULTS.extra_stop_fee),
      extraStopIncludedKm: Number(
        liveFeeConfig?.extra_stop_included_km ?? MULTI_STORE_RULE_DEFAULTS.extra_stop_included_km
      ),
    }),
    [liveFeeConfig]
  );

  // Sync items & prune stores that no longer have items
  useEffect(() => {
    localStorage.setItem('quickora_web_cart', JSON.stringify(items));
    if (items.length === 0) {
      setStores([]);
      localStorage.removeItem('quickora_web_cart_stores');
      localStorage.removeItem('quickora_web_cart_store');
      setAppliedCoupon(null);
      localStorage.removeItem('quickora_web_applied_coupon');
      return;
    }

    const activeStoreIds = new Set(items.map((ci) => resolveItemStoreId(ci, stores[0])));
    setStores((prev) => {
      const pruned = prev.filter((s) => activeStoreIds.has(s.id));
      const existingIds = new Set(pruned.map((s) => s.id));
      for (const ci of items) {
        const sid = resolveItemStoreId(ci, prev[0]);
        if (!existingIds.has(sid)) {
          existingIds.add(sid);
          pruned.push({
            id: sid,
            name: ci.storeName || ci.item.storeName || 'Quickora Store',
            domain: ci.domain,
          });
        }
      }
      if (pruned.length === prev.length && pruned.every((s, idx) => s.id === prev[idx]?.id)) {
        return prev;
      }
      return pruned;
    });
  }, [items]);

  useEffect(() => {
    if (stores.length > 0) {
      localStorage.setItem('quickora_web_cart_stores', JSON.stringify(stores));
      localStorage.setItem('quickora_web_cart_store', JSON.stringify(stores[0]));
    }
  }, [stores]);

  useEffect(() => {
    try {
      if (deliveryLocation?.addressId && deliveryLocation?.address?.trim()) {
        localStorage.setItem('quickora_web_delivery_location', JSON.stringify(deliveryLocation));
      } else {
        localStorage.removeItem('quickora_web_delivery_location');
      }
    } catch { }
  }, [deliveryLocation]);

  const setCustomerPhone = useCallback((phone: string) => {
    const digits = phone.replace(/\D/g, '').slice(0, 10);
    setCustomerPhoneState(digits);
    try {
      localStorage.setItem('quickora_web_customer_phone', digits);
    } catch { }
  }, []);

  const setSecondaryPhone = useCallback((phone: string) => {
    const digits = phone.replace(/\D/g, '').slice(0, 10);
    setSecondaryPhoneState(digits);
    try {
      if (digits) localStorage.setItem('quickora_web_secondary_phone', digits);
      else localStorage.removeItem('quickora_web_secondary_phone');
    } catch { }
  }, []);

  const hasConfirmedAddress = useMemo(
    () =>
      Boolean(
        deliveryLocation?.addressId &&
        typeof deliveryLocation?.address === 'string' &&
        deliveryLocation.address.trim().length > 0 &&
        Number.isFinite(deliveryLocation.lat) &&
        Number.isFinite(deliveryLocation.lng)
      ),
    [deliveryLocation]
  );

  const requireDeliveryAddress = useCallback((): boolean => {
    if (hasConfirmedAddress) return true;
    setIsLocationModalOpen(true);
    return false;
  }, [hasConfirmedAddress]);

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
          recipientName: chosen.name,
          primaryPhone: chosen.phone,
          secondaryPhone: chosen.secondary_phone || undefined,
          doorFlat: chosen.door_flat,
          street: chosen.street,
          landmark: chosen.landmark || undefined,
        };
      });
      const firstPhoneSource = list.find((a) => a.is_default) || list[0];
      if (!customerPhone && firstPhoneSource?.phone) {
        const clean = firstPhoneSource.phone.replace(/\D/g, '').slice(-10);
        if (clean.length === 10) setCustomerPhone(clean);
      }
      if (firstPhoneSource?.secondary_phone) {
        const cleanSec = firstPhoneSource.secondary_phone.replace(/\D/g, '').slice(-10);
        if (cleanSec.length === 10) setSecondaryPhone(cleanSec);
      }
      return list;
    } catch {
      return [];
    } finally {
      setLoadingAddresses(false);
    }
  }, [user?.id, customerPhone, setCustomerPhone, setSecondaryPhone]);

  useEffect(() => {
    if (!user?.id) {
      setSavedAddresses([]);
      setDeliveryLocation(UNSELECTED_LOCATION);
      try {
        localStorage.removeItem('quickora_web_delivery_location');
      } catch { }
      return;
    }
    try {
      const prevOwnerId = localStorage.getItem('quickora_web_cart_owner_id');
      if (prevOwnerId && prevOwnerId !== user.id) {
        setItems([]);
        setStores([]);
        setAppliedCoupon(null);
        setStagedCoupon(null);
        localStorage.removeItem('quickora_web_cart');
        localStorage.removeItem('quickora_web_cart_stores');
        localStorage.removeItem('quickora_web_cart_store');
        localStorage.removeItem('quickora_web_applied_coupon');
        localStorage.removeItem('quickora_web_staged_coupon');
      }
      localStorage.setItem('quickora_web_cart_owner_id', user.id);
    } catch { }
    refreshSavedAddresses();
  }, [user?.id, refreshSavedAddresses]);

  const addItem = (
    item: CatalogItem,
    storeName: string,
    domain: 'food' | 'grocery',
    storeDetails?: Partial<CartStoreInfo>,
    quantity: number = 1
  ) => {
    // STRICT GATE for Food: Grocery allows immediate multi-product selection and confirms map address in Cart/Checkout
    if (!hasConfirmedAddress && domain !== 'grocery') {
      pendingAddressItemRef.current = {
        item,
        storeName,
        domain,
        storeDetails,
        quantity,
      };
      setIsLocationModalOpen(true);
      return;
    }

    const safeQuantity = Math.max(1, Math.floor(Number(quantity) || 1));
    const isGroceryMerge =
      domain === 'grocery' && (stores.length === 0 || stores.every((s) => s.domain === 'grocery'));

    const incomingStoreId = isGroceryMerge
      ? GROCERY_STORE_ID
      : item.storeId || storeDetails?.id || `store_${storeName.toLowerCase().trim()}`;
    const incomingStoreName = isGroceryMerge
      ? GROCERY_DEFAULT_LOCATION.name
      : storeName || item.storeName || storeDetails?.name || 'Quickora Store';

    const incomingStoreObj: CartStoreInfo = isGroceryMerge
      ? {
        id: incomingStoreId,
        name: incomingStoreName,
        domain: 'grocery',
        minOrder: GROCERY_DEFAULT_LOCATION.minOrder,
        latitude: GROCERY_DEFAULT_LOCATION.lat,
        longitude: GROCERY_DEFAULT_LOCATION.lng,
        address: GROCERY_DEFAULT_LOCATION.label,
      }
      : {
        id: incomingStoreId,
        name: incomingStoreName,
        domain,
        minOrder: storeDetails?.minOrder,
        latitude: storeDetails?.latitude,
        longitude: storeDetails?.longitude,
        address: storeDetails?.address,
      };

    const existingStoreMatch = isGroceryMerge
      ? stores[0] || null
      : stores.find(
        (s) =>
          s.id === incomingStoreId ||
          s.name.toLowerCase().trim() === incomingStoreName.toLowerCase().trim()
      );

    if (!isGroceryMerge && items.length > 0 && !existingStoreMatch) {
      const existingNames = stores.map((s) => s.name).join(' & ') || items[0].storeName || 'Current Store';

      if (!multiStoreConfig.enabled) {
        setConflictInfo({
          isOpen: true,
          reason: 'disabled',
          existingStoreName: existingNames,
          newStoreName: incomingStoreName,
          pendingItem: item,
          pendingQuantity: safeQuantity,
          pendingDomain: domain,
          pendingStoreDetails: storeDetails,
        });
        return;
      }

      if (stores.length >= multiStoreConfig.maxStores) {
        setConflictInfo({
          isOpen: true,
          reason: 'max_stores',
          existingStoreName: existingNames,
          newStoreName: incomingStoreName,
          maxStores: multiStoreConfig.maxStores,
          pendingItem: item,
          pendingQuantity: safeQuantity,
          pendingDomain: domain,
          pendingStoreDetails: storeDetails,
        });
        return;
      }

      const maxPairKm = getMaxInterStoreDistanceKm(stores, incomingStoreObj);
      if (maxPairKm > multiStoreConfig.maxInterStoreKm) {
        setConflictInfo({
          isOpen: true,
          reason: 'too_far',
          existingStoreName: existingNames,
          newStoreName: incomingStoreName,
          interStoreDistanceKm: maxPairKm,
          maxInterStoreKm: multiStoreConfig.maxInterStoreKm,
          pendingItem: item,
          pendingQuantity: safeQuantity,
          pendingDomain: domain,
          pendingStoreDetails: storeDetails,
        });
        return;
      }
    }

    // Add or enrich store metadata
    setStores((prev) => {
      const idx = prev.findIndex((s) => s.id === incomingStoreId);
      if (idx >= 0) {
        const existing = prev[idx];
        const merged: CartStoreInfo = {
          ...existing,
          name: existing.name || incomingStoreName,
          minOrder: existing.minOrder ?? storeDetails?.minOrder,
          latitude: existing.latitude ?? storeDetails?.latitude,
          longitude: existing.longitude ?? storeDetails?.longitude,
          address: existing.address ?? storeDetails?.address,
        };
        const copy = [...prev];
        copy[idx] = merged;
        return copy;
      }
      return [...prev, incomingStoreObj];
    });

    // Add or increment item
    const normalizedItem: CatalogItem = {
      ...item,
      storeId: incomingStoreId,
      storeName: incomingStoreName,
    };

    setItems((prev) => {
      const idx = prev.findIndex((i) => i.item.id === normalizedItem.id);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = { ...copy[idx], quantity: Math.min(99, copy[idx].quantity + safeQuantity) };
        return copy;
      }
      return [...prev, { item: normalizedItem, quantity: safeQuantity, storeName: incomingStoreName, domain }];
    });
  };

  const confirmReplaceCart = () => {
    if (!conflictInfo) return;
    const { pendingItem, pendingQuantity, newStoreName, pendingDomain, pendingStoreDetails } = conflictInfo;
    const safeQty = Math.max(1, Math.floor(Number(pendingQuantity) || 1));
    const isGroceryPending = pendingDomain === 'grocery';
    const storeId = isGroceryPending
      ? GROCERY_STORE_ID
      : pendingItem.storeId || pendingStoreDetails?.id || 'store_' + Math.random().toString(36).substring(2, 8);
    const resolvedName = isGroceryPending ? GROCERY_DEFAULT_LOCATION.name : newStoreName;

    const newStore: CartStoreInfo = {
      id: storeId,
      name: resolvedName,
      domain: pendingDomain,
      minOrder: isGroceryPending ? GROCERY_DEFAULT_LOCATION.minOrder : pendingStoreDetails?.minOrder,
      latitude: isGroceryPending ? GROCERY_DEFAULT_LOCATION.lat : pendingStoreDetails?.latitude,
      longitude: isGroceryPending ? GROCERY_DEFAULT_LOCATION.lng : pendingStoreDetails?.longitude,
      address: isGroceryPending ? GROCERY_DEFAULT_LOCATION.label : pendingStoreDetails?.address,
    };

    setStores([newStore]);
    setItems([
      {
        item: { ...pendingItem, storeId, storeName: resolvedName },
        quantity: safeQty,
        storeName: resolvedName,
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
    setItems((prev) => prev.filter((i) => i.item.id !== itemId));
  };

  const removeStore = (storeId: string) => {
    setItems((prev) => prev.filter((ci) => resolveItemStoreId(ci, stores[0]) !== storeId));
  };

  const updateQuantity = (itemId: string, delta: number) => {
    setItems((prev) =>
      prev
        .map((i) => {
          if (i.item.id === itemId) {
            const nextQty = Math.min(99, i.quantity + Math.trunc(delta));
            return nextQty > 0 ? { ...i, quantity: nextQty } : null;
          }
          return i;
        })
        .filter(Boolean) as CartItem[]
    );
  };

  const clearCart = () => {
    setItems([]);
    setStores([]);
    setAppliedCoupon(null);
    setStagedCoupon(null);
    localStorage.removeItem('quickora_web_cart_stores');
    localStorage.removeItem('quickora_web_cart_store');
    localStorage.removeItem('quickora_web_applied_coupon');
    localStorage.removeItem('quickora_web_staged_coupon');
  };

  const [osrmRoadKm, setOsrmRoadKm] = useState<number | null>(null);
  const activeCartDomain: 'food' | 'grocery' = useMemo(() => {
    if (store?.domain === 'grocery' || items.some((i) => i.domain === 'grocery')) {
      return 'grocery';
    }
    return 'food';
  }, [store?.domain, items]);

  // Fetch live delivery fee config from Supabase `fee_config` and stay subscribed to realtime edits
  useEffect(() => {
    let cancelled = false;
    const loadConfig = (force = false) => {
      CatalogService.fetchDeliveryFeeConfig(activeCartDomain, force)
        .then((cfg) => {
          if (!cancelled) setLiveFeeConfig(cfg);
        })
        .catch(() => {
          // Avoid crashing cart drawer if transient network error happens before retry
        });
    };
    loadConfig(false);
    const unsubscribe = subscribeFeeConfigUpdates(() => loadConfig(true));
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [activeCartDomain]);

  // Grouped store breakdown (with per-store minimum checks)
  const storeGroups: CartStoreGroup[] = useMemo(() => {
    const isMulti = stores.length > 1;
    return stores
      .map((s, idx) => {
        const groupItems = items.filter((ci) => resolveItemStoreId(ci, stores[0]) === s.id);
        const groupSubtotal = Number(
          groupItems.reduce((acc, cur) => acc + cur.item.price * cur.quantity, 0).toFixed(2)
        );
        const isPrimary = idx === 0;
        const minRequired = isMulti && !isPrimary
          ? Math.max(Number(s.minOrder || 0), multiStoreConfig.minExtraStoreSubtotal)
          : Number(s.minOrder || 0);
        return {
          store: s,
          items: groupItems,
          subtotal: groupSubtotal,
          isPrimary,
          minRequired,
          isMinSatisfied: minRequired === 0 || groupSubtotal >= minRequired,
        };
      })
      .filter((g) => g.items.length > 0);
  }, [stores, items, multiStoreConfig.minExtraStoreSubtotal]);

  // Measure live OSRM road route distance for Grocery delivery fee transparency
  useEffect(() => {
    if (activeCartDomain !== 'grocery' || storeGroups.length === 0) {
      setOsrmRoadKm(null);
      return;
    }
    const targetLat = Number(deliveryLocation.lat);
    const targetLng = Number(deliveryLocation.lng);
    if (!Number.isFinite(targetLat) || !Number.isFinite(targetLng) || targetLat === 0) {
      setOsrmRoadKm(null);
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const stops = storeGroups.map((g) => g.store);
        const resolveStopCoord = (s: CartStoreInfo) => {
          if (s.domain === 'grocery') {
            return { lat: GROCERY_DEFAULT_LOCATION.lat, lng: GROCERY_DEFAULT_LOCATION.lng };
          }
          const lat = Number(s.latitude);
          const lng = Number(s.longitude);
          if (Number.isFinite(lat) && Number.isFinite(lng) && lat !== 0 && lng !== 0) {
            return { lat, lng };
          }
          return { lat: GROCERY_DEFAULT_LOCATION.lat, lng: GROCERY_DEFAULT_LOCATION.lng };
        };
        let { lat: prevLat, lng: prevLng } = resolveStopCoord(stops[0]);
        let totalRoad = 0;
        for (let i = 1; i < stops.length; i++) {
          const { lat: nLat, lng: nLng } = resolveStopCoord(stops[i]);
          const leg = await CatalogService.calculateRoadDistanceKm(prevLat, prevLng, nLat, nLng);
          totalRoad += leg.distanceKm;
          prevLat = nLat;
          prevLng = nLng;
        }
        const finalLeg = await CatalogService.calculateRoadDistanceKm(prevLat, prevLng, targetLat, targetLng);
        totalRoad += finalLeg.distanceKm;
        if (!cancelled && Number.isFinite(totalRoad) && totalRoad > 0) {
          setOsrmRoadKm(Number(totalRoad.toFixed(2)));
        }
      } catch {
        if (!cancelled) setOsrmRoadKm(null);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeCartDomain, storeGroups, deliveryLocation.lat, deliveryLocation.lng]);

  // Authoritative Financial Calculations
  const totalItems = useMemo(() => items.reduce((acc, cur) => acc + cur.quantity, 0), [items]);
  const subtotal = useMemo(
    () => Number(items.reduce((acc, cur) => acc + cur.item.price * cur.quantity, 0).toFixed(2)),
    [items]
  );

  // Pooled Optimal-Route Multi-Store Fee Breakdown
  const feeBreakdown = useMemo(() => {
    if (storeGroups.length === 0) {
      return calculateMultiStoreDeliveryFee([], deliveryLocation.lat, deliveryLocation.lng, liveFeeConfig, {
        isGrocery: activeCartDomain === 'grocery',
      });
    }
    return calculateMultiStoreDeliveryFee(
      storeGroups.map((g) => g.store),
      deliveryLocation.lat,
      deliveryLocation.lng,
      liveFeeConfig,
      {
        roadRouteKmOverride: activeCartDomain === 'grocery' ? osrmRoadKm : null,
        isGrocery: activeCartDomain === 'grocery',
      }
    );
  }, [storeGroups, deliveryLocation.lat, deliveryLocation.lng, liveFeeConfig, activeCartDomain, osrmRoadKm]);

  const distanceKm = feeBreakdown.optimalRouteKm || 1.8;
  const deliveryFee = items.length > 0 ? feeBreakdown.deliveryFee : 0;
  const gstAmount = items.length > 0 ? feeBreakdown.gstAmount : 0;

  // Store-scoped Coupon Isolation (Loophole 7 defense):
  // Store-specific coupons compute eligibility & discount ONLY against that store's subtotal.
  const getEligibleSubtotalForCoupon = useCallback(
    (couponStoreId?: string | null) => {
      if (!couponStoreId) return subtotal;
      const match = storeGroups.find((g) => g.store.id === couponStoreId);
      return match ? match.subtotal : 0;
    },
    [subtotal, storeGroups]
  );

  const discount = useMemo(() => {
    if (!appliedCoupon || items.length === 0) return 0;
    const eligibleSubtotal = getEligibleSubtotalForCoupon(appliedCoupon.store_id);
    if (eligibleSubtotal <= 0) return 0;
    if (appliedCoupon.min_order_amount && eligibleSubtotal < appliedCoupon.min_order_amount) {
      return 0;
    }
    if (appliedCoupon.discount_type === 'percentage' && appliedCoupon.discount_value != null) {
      let computed = Math.round((eligibleSubtotal * appliedCoupon.discount_value) / 100);
      if (appliedCoupon.max_discount_amount && computed > appliedCoupon.max_discount_amount) {
        computed = appliedCoupon.max_discount_amount;
      }
      return Math.min(computed, eligibleSubtotal);
    }
    const fixedVal = appliedCoupon.discount_value ?? appliedCoupon.discount ?? 0;
    return Math.min(fixedVal, eligibleSubtotal);
  }, [appliedCoupon, items.length, getEligibleSubtotalForCoupon]);

  const total = useMemo(() => {
    if (items.length === 0) return 0;
    const discountedSubtotal = Math.max(0, subtotal - discount);
    return Number((discountedSubtotal + deliveryFee + gstAmount).toFixed(2));
  }, [items.length, subtotal, discount, deliveryFee, gstAmount]);

  const isTotalValid = total > 0 && Number.isFinite(total);

  // Coupon validation & application (supports multi-store carts with store-specific isolation)
  const applyCoupon = useCallback(
    async (code: string): Promise<{ success: boolean; message?: string }> => {
      const cleanCode = code.trim().toUpperCase();

      // Try validating against each store in cart (for store-specific promos) or platform-wide
      let lastRes: { valid: boolean; coupon?: any; discount?: number; message?: string } = {
        valid: false,
        message: 'Invalid coupon code.',
      };

      const candidateTargets: Array<{ storeId?: string; sub: number }> =
        storeGroups.length > 0
          ? storeGroups.map((g) => ({ storeId: g.store.id, sub: g.subtotal }))
          : [{ storeId: store?.id, sub: subtotal }];

      for (const target of candidateTargets) {
        const res = await CatalogService.validateCoupon(cleanCode, target.storeId, target.sub, user?.id);
        if (res.valid && res.coupon && res.discount !== undefined) {
          // If platform-wide coupon (no store_id), re-evaluate on full cart subtotal
          const finalRes =
            !res.coupon.store_id && storeGroups.length > 1
              ? await CatalogService.validateCoupon(cleanCode, undefined, subtotal, user?.id)
              : res;
          if (finalRes.valid && finalRes.coupon && finalRes.discount !== undefined) {
            const applied: AppliedCoupon = {
              id: finalRes.coupon.id,
              code: finalRes.coupon.code,
              discount: finalRes.discount,
              discount_type: finalRes.coupon.discount_type,
              discount_value: finalRes.coupon.discount_value,
              max_discount_amount: finalRes.coupon.max_discount_amount,
              min_order_amount: finalRes.coupon.min_order_amount,
              store_id: finalRes.coupon.store_id,
              source: finalRes.coupon.source,
            };
            setAppliedCoupon(applied);
            localStorage.setItem('quickora_web_applied_coupon', JSON.stringify(applied));
            setStagedCoupon(null);
            localStorage.removeItem('quickora_web_staged_coupon');
            return { success: true };
          }
        }
        lastRes = res;
      }

      return { success: false, message: lastRes.message || 'Invalid coupon code.' };
    },
    [storeGroups, store?.id, subtotal, user?.id]
  );

  const stageCoupon = useCallback(
    async (
      code: string,
      targetStoreId?: string | null
    ): Promise<{ success: boolean; staged?: boolean; message?: string }> => {
      const cleanCode = code.trim().toUpperCase();
      if (!cleanCode) return { success: false, message: 'Invalid promo code.' };

      const hasTargetStore = !targetStoreId || stores.some((s) => s.id === targetStoreId);
      if (items.length > 0 && targetStoreId && !hasTargetStore) {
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
        if (res.success) return { success: true };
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
    [items.length, stores, applyCoupon]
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

  // Re-verify applied coupon against DB when items/stores change
  useEffect(() => {
    if (!appliedCoupon?.code || items.length === 0) return;
    let cancelled = false;
    const eligibleSub = getEligibleSubtotalForCoupon(appliedCoupon.store_id);
    if (appliedCoupon.store_id && eligibleSub <= 0) {
      setAppliedCoupon(null);
      localStorage.removeItem('quickora_web_applied_coupon');
      return;
    }
    CatalogService.validateCoupon(appliedCoupon.code, appliedCoupon.store_id || store?.id, eligibleSub, user?.id).then((res) => {
      if (cancelled) return;
      if (!res.valid && !res.message?.toLowerCase().includes('minimum order')) {
        setAppliedCoupon(null);
        localStorage.removeItem('quickora_web_applied_coupon');
      }
    });
    return () => {
      cancelled = true;
    };
  }, [appliedCoupon?.code, appliedCoupon?.store_id, items.length, store?.id, getEligibleSubtotalForCoupon, user?.id]);

  // Auto-apply staged coupon once cart becomes eligible
  useEffect(() => {
    if (!stagedCoupon || items.length === 0) return;
    if (appliedCoupon?.code === stagedCoupon) return;
    let cancelled = false;
    applyCoupon(stagedCoupon).then(() => {
      if (cancelled) return;
    });
    return () => {
      cancelled = true;
    };
  }, [stagedCoupon, items.length, subtotal, appliedCoupon?.code, applyCoupon]);

  // Auto-add any queued item immediately once the user sets and saves their delivery address
  useEffect(() => {
    if (!hasConfirmedAddress || !pendingAddressItemRef.current) return;
    const queued = pendingAddressItemRef.current;
    pendingAddressItemRef.current = null;
    addItem(queued.item, queued.storeName, queued.domain, queued.storeDetails, queued.quantity);
  }, [hasConfirmedAddress]);

  return (
    <CartContext.Provider
      value={{
        items,
        store,
        stores,
        storeGroups,
        feeBreakdown,
        multiStoreConfig,
        deliveryLocation,
        setDeliveryLocation,
        hasConfirmedAddress,
        requireDeliveryAddress,
        savedAddresses,
        loadingAddresses,
        refreshSavedAddresses,
        customerPhone,
        setCustomerPhone,
        secondaryPhone,
        setSecondaryPhone,
        appliedCoupon,
        stagedCoupon,
        applyCoupon,
        stageCoupon,
        clearStagedCoupon,
        removeCoupon,
        activeCoupon: appliedCoupon?.code || stagedCoupon || null,
        addItem,
        removeItem,
        removeStore,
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
