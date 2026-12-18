import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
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

  const lastFetchAtRef = useRef<number>(0);

  const fetchNotifications = useCallback(async () => {
    lastFetchAtRef.current = Date.now();
    try {
      let query = supabase
        .from('notifications')
        .select('id, user_id, title, description, scope, type, created_at, is_read')
        .order('created_at', { ascending: false })
        .limit(30);

      if (user?.id) {
        query = query.or(`user_id.eq.${user.id},scope.eq.global`);
      } else {
        query = query.eq('scope', 'global');
      }

      const { data, error } = await query;
      if (error) {
        console.warn('[NotificationContext] Fetch notifications notice:', error.message);
      }

      // Safe fetch of Note Engine greeting texts (cached in sessionStorage for 30 min to cut DB egress)
      let engineNotifs: AppNotification[] = [];
      try {
        const hour = new Date().getHours();
        let col = 'morning_text';
        if (hour >= 12 && hour < 17) col = 'afternoon_text';
        else if (hour >= 17 && hour < 21) col = 'evening_text';
        else if (hour >= 21 || hour < 5) col = 'night_text';

        let engineRows: any[] | null = null;
        try {
          const cachedRaw = sessionStorage.getItem('qkr_note_engine_v1');
          if (cachedRaw) {
            const parsed = JSON.parse(cachedRaw);
            if (parsed && Array.isArray(parsed.rows) && Date.now() - (parsed.ts || 0) < 30 * 60_000) {
              engineRows = parsed.rows;
            }
          }
        } catch {}

        if (!engineRows) {
          const { data: engineData, error: engineError } = await supabase
            .from('note_engine')
            .select('morning_text, afternoon_text, evening_text, night_text')
            .limit(10);

          if (!engineError && Array.isArray(engineData)) {
            engineRows = engineData;
            try {
              sessionStorage.setItem('qkr_note_engine_v1', JSON.stringify({ rows: engineData, ts: Date.now() }));
            } catch {}
          }
        }

        if (engineRows && engineRows.length > 0) {
          const texts = engineRows.map((row: any) => row[col]).filter(Boolean);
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

  // Refresh notifications when user returns to tab (throttled to 2 min cooldown; avoids idle Realtime socket)
  useEffect(() => {
    if (!user?.id || typeof document === 'undefined') return;

    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastFetchAtRef.current > 120_000) {
        void fetchNotifications();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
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
