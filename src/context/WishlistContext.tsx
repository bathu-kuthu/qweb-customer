import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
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
        const { data: itemData } = await supabase
          .from('wishlists')
          .select('item_id')
          .eq('user_id', user.id);

        if (itemData) {
          const ids = new Set(itemData.map(w => w.item_id));
          setWishlistIds(ids);
          try {
            localStorage.setItem(`quickora_wishlist_items_${user.id}`, JSON.stringify(Array.from(ids)));
          } catch {}
        }

        const { data: storeData } = await supabase
          .from('store_wishlists')
          .select('store_id')
          .eq('user_id', user.id);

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
    setWishlistIds(prev => {
      const newSet = new Set(prev);
      if (newSet.has(itemId)) {
        newSet.delete(itemId);
        supabase.from('wishlists').delete().eq('user_id', user.id).eq('item_id', itemId).then();
      } else {
        newSet.add(itemId);
        supabase.from('wishlists').insert({ user_id: user.id, item_id: itemId }).then();
      }
      return newSet;
    });
  }, [user?.id]);

  const toggleStoreWishlist = useCallback(async (storeId: string) => {
    if (!user?.id) {
      window.dispatchEvent(new CustomEvent('quickora:require-auth'));
      return;
    }
    setStoreWishlistIds(prev => {
      const newSet = new Set(prev);
      if (newSet.has(storeId)) {
        newSet.delete(storeId);
        supabase.from('store_wishlists').delete().eq('user_id', user.id).eq('store_id', storeId).then();
      } else {
        newSet.add(storeId);
        supabase.from('store_wishlists').insert({ user_id: user.id, store_id: storeId }).then();
      }
      return newSet;
    });
  }, [user?.id]);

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
