import React, { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import { supabase } from '../config/supabase';
import { useAuth } from './AuthContext';

export interface AppNotification {
  id: string;
  user_id?: string | null;
  title: string;
  description: string;
  scope: 'personal' | 'global';
  type: string;
  domain?: string | null;
  created_at: string;
  is_read: boolean;
}

interface NotificationContextValue {
  notifications: AppNotification[];
  personalNotifications: AppNotification[];
  globalNotifications: AppNotification[];
  unreadCount: number;
  loading: boolean;
  refreshing: boolean;
  noteEngineTexts: string[];
  refreshNotifications: () => Promise<void>;
  markAllRead: (scope?: 'personal' | 'global') => Promise<void>;
  markRead: (notif: AppNotification) => Promise<void>;
  clearUnreadPersonalBadge: () => Promise<void>;
}

const NotificationContext = createContext<NotificationContextValue | null>(null);

export const NotificationProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [globalReadIds, setGlobalReadIds] = useState<Set<string>>(() => {
    try {
      const stored = localStorage.getItem('@global_notifs_read');
      return stored ? new Set(JSON.parse(stored)) : new Set();
    } catch {
      return new Set();
    }
  });
  const [noteEngineTexts, setNoteEngineTexts] = useState<string[]>([]);

  const loadGlobalReadState = useCallback(() => {
    try {
      const stored = localStorage.getItem('@global_notifs_read');
      if (stored) {
        setGlobalReadIds(new Set(JSON.parse(stored)));
      }
    } catch {
      // Ignored
    }
  }, []);

  const fetchNotifications = useCallback(async () => {
    try {
      let query = supabase
        .from('notifications')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(40);

      if (user?.id) {
        query = query.or(`user_id.eq.${user.id},scope.eq.global`);
      } else {
        query = query.eq('scope', 'global');
      }

      const [notifRes, engineRes] = await Promise.all([
        query,
        supabase.from('note_engine').select('*'),
      ]);

      const { data, error } = notifRes;
      if (error) {
        console.warn('[NotificationContext] Fetch notifications notice:', error.message);
      }

      // Safe fetch of Note Engine greeting texts to inject as global notifications
      let engineNotifs: AppNotification[] = [];
      try {
        const { data: engineData, error: engineError } = engineRes;

        if (!engineError && engineData && engineData.length > 0) {
          const hour = new Date().getHours();
          let col = 'morning_text';
          if (hour >= 12 && hour < 17) col = 'afternoon_text';
          else if (hour >= 17 && hour < 21) col = 'evening_text';
          else if (hour >= 21 || hour < 5) col = 'night_text';

          const texts = engineData.map((row: any) => row[col]).filter(Boolean);
          setNoteEngineTexts(texts);

          engineNotifs = texts.map((text: string, idx: number) => ({
            id: `engine-${idx}`,
            title: 'Quickora Update',
            description: text,
            scope: 'global' as const,
            type: 'promo',
            domain: null,
            created_at: new Date().toISOString(),
            is_read: false,
          }));
        }
      } catch {
        // Table note_engine may not exist or be empty
      }

      const fetchedList = (data as AppNotification[]) || [];
      setNotifications([...engineNotifs, ...fetchedList]);
      loadGlobalReadState();
    } catch (err) {
      console.warn('[NotificationContext] Error in fetchNotifications:', err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [user?.id, loadGlobalReadState]);

  useEffect(() => {
    fetchNotifications();
  }, [fetchNotifications]);

  // Realtime subscription for authenticated user's notifications
  useEffect(() => {
    if (!user?.id) return;

    const channelId = Math.random().toString(36).substring(7);
    const channel = supabase
      .channel(`web-user-notifs-${user.id}-${channelId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'notifications',
          filter: `user_id=eq.${user.id}`,
        },
        () => {
          fetchNotifications();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [user?.id, fetchNotifications]);

  const refreshNotifications = useCallback(async () => {
    setRefreshing(true);
    await fetchNotifications();
  }, [fetchNotifications]);

  // Auto-mark unread personal notifications when viewed
  const clearUnreadPersonalBadge = useCallback(async () => {
    if (!user?.id) return;
    try {
      await supabase
        .from('notifications')
        .update({ is_read: true })
        .eq('user_id', user.id)
        .eq('is_read', false);

      setNotifications(prev =>
        prev.map(n => (n.scope === 'personal' ? { ...n, is_read: true } : n))
      );
    } catch (err) {
      console.warn('[NotificationContext] Failed to clear unread personal badge:', err);
    }
  }, [user?.id]);

  const markAllRead = useCallback(
    async (scope: 'personal' | 'global' = 'personal') => {
      if (scope === 'personal') {
        if (!user?.id) return;
        try {
          await supabase
            .from('notifications')
            .update({ is_read: true })
            .eq('user_id', user.id);

          setNotifications(prev =>
            prev.map(n => (n.scope === 'personal' ? { ...n, is_read: true } : n))
          );
        } catch (err) {
          console.warn('[NotificationContext] Error marking personal as read:', err);
        }
      } else {
        const globalIds = notifications
          .filter(n => n.scope === 'global')
          .map(n => n.id);
        const newSet = new Set([...globalReadIds, ...globalIds]);
        setGlobalReadIds(newSet);
        try {
          localStorage.setItem(
            '@global_notifs_read',
            JSON.stringify(Array.from(newSet))
          );
        } catch {
          // Ignored
        }
      }
    },
    [user?.id, notifications, globalReadIds]
  );

  const markRead = useCallback(
    async (notif: AppNotification) => {
      try {
        if (notif.scope === 'personal') {
          if (user?.id) {
            await supabase
              .from('notifications')
              .update({ is_read: true })
              .eq('id', notif.id);
          }
          setNotifications(prev =>
            prev.map(n => (n.id === notif.id ? { ...n, is_read: true } : n))
          );
        } else {
          const newSet = new Set(globalReadIds);
          newSet.add(notif.id);
          setGlobalReadIds(newSet);
          localStorage.setItem(
            '@global_notifs_read',
            JSON.stringify(Array.from(newSet))
          );
        }
      } catch (err) {
        console.warn('[NotificationContext] Error marking single read:', err);
      }
    },
    [user?.id, globalReadIds]
  );

  const personalNotifications = useMemo(
    () => notifications.filter(n => n.scope === 'personal'),
    [notifications]
  );

  const globalNotifications = useMemo(
    () => notifications.filter(n => n.scope === 'global'),
    [notifications]
  );

  const unreadCount = useMemo(() => {
    let count = 0;
    // Personal unread
    count += personalNotifications.filter(n => !n.is_read).length;
    // Global unread
    count += globalNotifications.filter(n => !globalReadIds.has(n.id)).length;
    return count;
  }, [personalNotifications, globalNotifications, globalReadIds]);

  return (
    <NotificationContext.Provider
      value={{
        notifications,
        personalNotifications,
        globalNotifications,
        unreadCount,
        loading,
        refreshing,
        noteEngineTexts,
        refreshNotifications,
        markAllRead,
        markRead,
        clearUnreadPersonalBadge,
      }}
    >
      {children}
    </NotificationContext.Provider>
  );
};

export const useNotifications = () => {
  const context = useContext(NotificationContext);
  if (!context) {
    throw new Error('useNotifications must be used within a NotificationProvider');
  }
  return context;
};
