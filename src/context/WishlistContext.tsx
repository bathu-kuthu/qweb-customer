import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { supabase } from '../config/supabase';
import { useAuth } from './AuthContext';

interface WishlistContextValue {
  wishlistIds: Set<string>;
  storeWishlistIds: Set<string>;
  toggleWishlist: (itemId: string) => Promise<void>;
  toggleStoreWishlist: (storeId: string) => Promise<void>;
  isInWishlist: (itemId: string) => boolean;
  isStoreInWishlist: (storeId: string) => boolean;
}

const WishlistContext = createContext<WishlistContextValue | null>(null);

export const WishlistProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const [wishlistIds, setWishlistIds] = useState<Set<string>>(new Set());
  const [storeWishlistIds, setStoreWishlistIds] = useState<Set<string>>(new Set());
  const inFlightItemsRef = useRef<Set<string>>(new Set());
  const inFlightStoresRef = useRef<Set<string>>(new Set());

  // Restore & sync user-scoped wishlist
  useEffect(() => {
    if (!user?.id) {
      setWishlistIds(new Set());
      setStoreWishlistIds(new Set());
      return;
    }

    // Read user-scoped local cache
    try {
      const itemCached = localStorage.getItem(`quickora_wishlist_items_${user.id}`);
      if (itemCached) setWishlistIds(new Set(JSON.parse(itemCached)));
      const storeCached = localStorage.getItem(`quickora_wishlist_stores_${user.id}`);
      if (storeCached) setStoreWishlistIds(new Set(JSON.parse(storeCached)));
    } catch {}

    const fetchWishlists = async () => {
      try {
        const [{ data: itemData }, { data: storeData }] = await Promise.all([
          supabase
            .from('wishlists')
            .select('item_id')
            .eq('user_id', user.id),
          supabase
            .from('store_wishlists')
            .select('store_id')
            .eq('user_id', user.id),
        ]);

        if (itemData) {
          const ids = new Set(itemData.map(w => w.item_id));
          setWishlistIds(ids);
          try {
            localStorage.setItem(`quickora_wishlist_items_${user.id}`, JSON.stringify(Array.from(ids)));
          } catch {}
        }

        if (storeData) {
          const storeIds = new Set(storeData.map(w => w.store_id));
          setStoreWishlistIds(storeIds);
          try {
            localStorage.setItem(`quickora_wishlist_stores_${user.id}`, JSON.stringify(Array.from(storeIds)));
          } catch {}
        }
      } catch {
        // Fallback silently to user cache
      }
    };

    fetchWishlists();
  }, [user?.id]);

  useEffect(() => {
    if (user?.id) {
      try {
        localStorage.setItem(`quickora_wishlist_items_${user.id}`, JSON.stringify(Array.from(wishlistIds)));
      } catch {}
    }
  }, [wishlistIds, user?.id]);

  useEffect(() => {
    if (user?.id) {
      try {
        localStorage.setItem(`quickora_wishlist_stores_${user.id}`, JSON.stringify(Array.from(storeWishlistIds)));
      } catch {}
    }
  }, [storeWishlistIds, user?.id]);

  const toggleWishlist = useCallback(async (itemId: string) => {
    if (!user?.id) {
      window.dispatchEvent(new CustomEvent('quickora:require-auth'));
      return;
    }
    if (!itemId || inFlightItemsRef.current.has(itemId)) return;
    inFlightItemsRef.current.add(itemId);

    const wasPresent = wishlistIds.has(itemId);
    setWishlistIds(prev => {
      const next = new Set(prev);
      if (wasPresent) next.delete(itemId);
      else next.add(itemId);
      return next;
    });

    try {
      const { error } = wasPresent
        ? await supabase.from('wishlists').delete().eq('user_id', user.id).eq('item_id', itemId)
        : await supabase
            .from('wishlists')
            .upsert({ user_id: user.id, item_id: itemId }, { onConflict: 'user_id,item_id', ignoreDuplicates: true });

      if (error && (error as any).code !== '23505') {
        throw error;
      }
    } catch (err: any) {
      console.warn('[WishlistContext] toggleWishlist rollback:', err?.message || err);
      setWishlistIds(prev => {
        const reverted = new Set(prev);
        if (wasPresent) reverted.add(itemId);
        else reverted.delete(itemId);
        return reverted;
      });
    } finally {
      inFlightItemsRef.current.delete(itemId);
    }
  }, [user?.id, wishlistIds]);

  const toggleStoreWishlist = useCallback(async (storeId: string) => {
    if (!user?.id) {
      window.dispatchEvent(new CustomEvent('quickora:require-auth'));
      return;
    }
    if (!storeId || inFlightStoresRef.current.has(storeId)) return;
    inFlightStoresRef.current.add(storeId);

    const wasPresent = storeWishlistIds.has(storeId);
    setStoreWishlistIds(prev => {
      const next = new Set(prev);
      if (wasPresent) next.delete(storeId);
      else next.add(storeId);
      return next;
    });

    try {
      const { error } = wasPresent
        ? await supabase.from('store_wishlists').delete().eq('user_id', user.id).eq('store_id', storeId)
        : await supabase
            .from('store_wishlists')
            .upsert({ user_id: user.id, store_id: storeId }, { onConflict: 'user_id,store_id', ignoreDuplicates: true });

      if (error && (error as any).code !== '23505') {
        throw error;
      }
    } catch (err: any) {
      console.warn('[WishlistContext] toggleStoreWishlist rollback:', err?.message || err);
      setStoreWishlistIds(prev => {
        const reverted = new Set(prev);
        if (wasPresent) reverted.add(storeId);
        else reverted.delete(storeId);
        return reverted;
      });
    } finally {
      inFlightStoresRef.current.delete(storeId);
    }
  }, [user?.id, storeWishlistIds]);

  const isInWishlist = useCallback((itemId: string) => {
    return wishlistIds.has(itemId);
  }, [wishlistIds]);

  const isStoreInWishlist = useCallback((storeId: string) => {
    return storeWishlistIds.has(storeId);
  }, [storeWishlistIds]);

  return (
    <WishlistContext.Provider value={{
      wishlistIds,
      storeWishlistIds,
      toggleWishlist,
      toggleStoreWishlist,
      isInWishlist,
      isStoreInWishlist
    }}>
      {children}
    </WishlistContext.Provider>
  );
};

export const useWishlist = () => {
  const ctx = useContext(WishlistContext);
  if (!ctx) throw new Error('useWishlist must be used within WishlistProvider');
  return ctx;
};
