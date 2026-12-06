import React, { useState, useEffect, useMemo } from 'react';
import { useNotifications, AppNotification } from '../../context/NotificationContext';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import {
  Bell,
  X,
  CheckCheck,
  Tag,
  ShoppingBag,
  Car,
  UtensilsCrossed,
  Bike,
  Package,
  Heart,
  Sun,
  BellOff,
  RefreshCw,
} from 'lucide-react';

interface NotificationsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onNavigatePromo?: (domain: string) => void;
  openAuthModal?: () => void;
}

function getGroupKey(isoString: string, lang: string): string {
  try {
    const notifDate = new Date(isoString);
    const now = new Date();

    const isToday =
      notifDate.getDate() === now.getDate() &&
      notifDate.getMonth() === now.getMonth() &&
      notifDate.getFullYear() === now.getFullYear();

    const yesterday = new Date();
    yesterday.setDate(now.getDate() - 1);
    const isYesterday =
      notifDate.getDate() === yesterday.getDate() &&
      notifDate.getMonth() === yesterday.getMonth() &&
      notifDate.getFullYear() === yesterday.getFullYear();

    if (isToday) return lang === 'ta' ? 'இன்று' : 'Today';
    if (isYesterday) return lang === 'ta' ? 'நேற்று' : 'Yesterday';
    return notifDate.toLocaleDateString(lang === 'ta' ? 'ta-IN' : 'en-IN', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    });
  } catch {
    return lang === 'ta' ? 'முந்தைய' : 'Earlier';
  }
}

export const NotificationsModal: React.FC<NotificationsModalProps> = ({
  isOpen,
  onClose,
  onNavigatePromo,
  openAuthModal,
}) => {
  const { user } = useAuth();
  const { lang, t } = useLanguage();
  const {
    notifications,
    loading,
    refreshing,
    noteEngineTexts,
    refreshNotifications,
    markAllRead,
    markRead,
    clearUnreadPersonalBadge,
  } = useNotifications();

  const [activeTab, setActiveTab] = useState<'personal' | 'global'>('personal');
  const [currentNoteIndex, setCurrentNoteIndex] = useState(0);

  // Auto-mark unread personal notifications when the modal is opened
  useEffect(() => {
    if (isOpen) {
      clearUnreadPersonalBadge();
    }
  }, [isOpen, clearUnreadPersonalBadge]);

  // Rotate Note Engine greetings every 4 seconds
  useEffect(() => {
    if (noteEngineTexts.length <= 1) return;
    const interval = setInterval(() => {
      setCurrentNoteIndex(prev => (prev + 1) % noteEngineTexts.length);
    }, 4000);
    return () => clearInterval(interval);
  }, [noteEngineTexts]);

  const filteredNotifications = useMemo(() => {
    return notifications.filter(n => n.scope === activeTab);
  }, [notifications, activeTab]);

  // Group notifications by date (Today, Yesterday, or formatted date)
  const groupedData = useMemo(() => {
    const groups: { [key: string]: AppNotification[] } = {};

    filteredNotifications.forEach(notif => {
      const groupKey = getGroupKey(notif.created_at, lang);
      if (!groups[groupKey]) {
        groups[groupKey] = [];
      }
      groups[groupKey].push(notif);
    });

    return groups;
  }, [filteredNotifications, lang]);

  if (!isOpen) return null;

  const handleMarkAllRead = () => {
    markAllRead(activeTab);
  };

  const handleCardClick = (notif: AppNotification) => {
    markRead(notif);
    if (notif.domain && onNavigatePromo) {
      onNavigatePromo(notif.domain);
      onClose();
    }
  };

  const formatTime = (isoString: string) => {
    try {
      const d = new Date(isoString);
      return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch {
      return '';
    }
  };

  const getNotifIcon = (type: string, domain?: string | null) => {
    if (domain === 'food') return <UtensilsCrossed size={18} color="#9E00B5" />;
    if (domain === 'grocery') return <ShoppingBag size={18} color="#9E00B5" />;
    if (domain === 'retail' || domain === 'shops')
      return <ShoppingBag size={18} color="#9E00B5" />;
    if (domain === 'transport' || domain === 'taxi')
      return <Car size={18} color="#9E00B5" />;

    switch (type) {
      case 'ride':
      case 'ride_update':
        return <Bike size={18} color="#9E00B5" />;
      case 'order':
      case 'order_update':
        return <Package size={18} color="#9E00B5" />;
      case 'promo':
        return <Tag size={18} color="#9E00B5" />;
      case 'wishlist':
        return <Heart size={18} color="#EF4444" />;
      default:
        return <Bell size={18} color="#9E00B5" />;
    }
  };

  const getDomainThemeColor = (_type: string, _domain?: string | null) => {
    return '#9E00B5';
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="notifications-modal-sheet android-faithful"
        onClick={e => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
      >
        {/* Header matching Android styles.header */}
        <div className="notifications-header">
          <div className="notif-header-left">
            <button
              className="notif-close-btn"
              onClick={onClose}
              aria-label="Close"
            >
              <X size={20} />
            </button>
            <h3 className="notif-header-title">{t('notif.title') || 'Notifications'}</h3>
          </div>
          <div className="notif-header-actions">
            <button
              className={`notif-refresh-icon ${refreshing ? 'spinning' : ''}`}
              onClick={refreshNotifications}
              title={lang === 'ta' ? 'புதுப்பி' : 'Refresh'}
              aria-label="Refresh"
            >
              <RefreshCw size={15} />
            </button>
            <button className="notif-mark-read-btn" onClick={handleMarkAllRead}>
              <CheckCheck size={15} />
              <span>{lang === 'ta' ? 'அனைத்தையும் படி' : 'Mark All Read'}</span>
            </button>
          </div>
        </div>

        {/* Tabs: Personal vs System & Promos matching Android styles.tabsContainer */}
        <div className="notif-tabs-bar">
          <button
            className={`notif-tab ${activeTab === 'personal' ? 'active' : ''}`}
            onClick={() => setActiveTab('personal')}
          >
            <span>{lang === 'ta' ? 'தனிப்பட்டவை' : 'Personal'}</span>
          </button>
          <button
            className={`notif-tab ${activeTab === 'global' ? 'active' : ''}`}
            onClick={() => setActiveTab('global')}
          >
            <span>{lang === 'ta' ? 'அமைப்பு & சலுகைகள்' : 'System & Promos'}</span>
          </button>
        </div>

        {/* Note Engine Banner (matching Android noteEngineTexts banner) */}
        {noteEngineTexts.length > 0 && (
          <div className="notif-note-engine-banner">
            <Sun size={18} color="#9E00B5" className="banner-sun-icon" />
            <p className="banner-note-text">
              {noteEngineTexts[currentNoteIndex]}
            </p>
          </div>
        )}

        {/* List Content */}
        <div className="notif-scroll-content">
          {!user && activeTab === 'personal' ? (
            <div className="notif-empty-state">
              <div className="notif-empty-icon-wrap">
                <Bell size={40} color="#9E00B5" aria-hidden="true" />
              </div>
              <h4 className="notif-empty-title">
                {lang === 'ta' ? 'தனிப்பட்ட அறிவிப்புகளுக்கு உள்நுழையவும்' : 'Sign in for order & ride alerts'}
              </h4>
              <p className="notif-empty-desc">
                {lang === 'ta'
                  ? 'உங்கள் ஆர்டர் மற்றும் சவாரி நேரலை அறிவிப்புகளைப் பார்க்க உள்நுழையவும்.'
                  : 'Sign in with Google or Email to receive live updates for your orders and rides.'}
              </p>
              {openAuthModal && (
                <button
                  type="button"
                  className="orders-login-btn"
                  style={{ maxWidth: '240px', marginTop: '14px' }}
                  onClick={() => {
                    onClose();
                    openAuthModal();
                  }}
                >
                  {lang === 'ta' ? 'உள்நுழைக' : 'Sign In'}
                </button>
              )}
            </div>
          ) : loading ? (
            <div className="notif-center-loading">
              <div className="notif-spinner" />
              <p>
                {lang === 'ta'
                  ? 'அறிவிப்புகள் ஏற்றப்படுகின்றன...'
                  : 'Loading notifications...'}
              </p>
            </div>
          ) : filteredNotifications.length === 0 ? (
            <div className="notif-empty-state">
              <div className="notif-empty-icon-wrap">
                <BellOff size={44} color="#94A3B8" />
              </div>
              <h4 className="notif-empty-title">
                {t('notif.no_notif') || 'No notifications yet'}
              </h4>
              <p className="notif-empty-desc">
                {activeTab === 'personal'
                  ? lang === 'ta'
                    ? 'உங்கள் ஆர்டர்கள், சவாரிகள் மற்றும் விருப்பப் பட்டியல் பற்றிய புதுப்பிப்புகள் இங்கே தோன்றும்.'
                    : 'Updates about your orders, rides, and wishlist will appear here.'
                  : lang === 'ta'
                  ? 'பொது அறிவிப்புகள் மற்றும் சலுகைகள் இங்கே தோன்றும்.'
                  : 'General announcements and promotions will appear here.'}
              </p>
            </div>
          ) : (
            <div className="notif-groups-container">
              {Object.keys(groupedData).map(dateKey => (
                <div key={dateKey} className="notif-date-group">
                  <span className="notif-date-header">{dateKey}</span>
                  <div className="notif-cards-stack">
                    {groupedData[dateKey].map(notif => {
                      const isUnread = !notif.is_read;
                      const themeColor = getDomainThemeColor(
                        notif.type,
                        notif.domain
                      );

                      return (
                        <div
                          key={notif.id}
                          className={`notif-card ${isUnread ? 'unread' : ''}`}
                          onClick={() => handleCardClick(notif)}
                        >
                          <div
                            className="notif-icon-box"
                            style={{
                              backgroundColor: `${themeColor}15`,
                            }}
                          >
                            {getNotifIcon(notif.type, notif.domain)}
                          </div>
                          <div className="notif-text-col">
                            <div className="notif-card-title-row">
                              <span className="notif-item-title">
                                {notif.title}
                              </span>
                              {notif.domain && (
                                <span
                                  className="notif-domain-badge"
                                  style={{
                                    backgroundColor: `${themeColor}18`,
                                    color: themeColor,
                                  }}
                                >
                                  {notif.domain.toUpperCase()}
                                </span>
                              )}
                              <span className="notif-card-time">
                                {formatTime(notif.created_at)}
                              </span>
                            </div>
                            <p className="notif-item-desc">
                              {notif.description}
                            </p>
                          </div>
                          {isUnread && (
                            <span
                              className="notif-unread-dot"
                              style={{ backgroundColor: themeColor }}
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
