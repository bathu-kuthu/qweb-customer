import React, { useState, useEffect } from 'react';
import { normalizePhone10, useAuth } from '../../context/AuthContext';
import { useCart } from '../../context/CartContext';
import { useLanguage } from '../../context/LanguageContext';
import { supabase } from '../../config/supabase';
import { SavedAddressesModal } from './SavedAddressesModal';
import { PaymentsModal } from './PaymentsModal';
import {
  X,
  User as UserIcon,
  CreditCard,
  HelpCircle,
  Settings,
  FileText,
  LogOut,
  Camera,
  ChevronRight,
  PhoneCall,
  MessageSquare,
  Shield,
  Star,
  ShoppingBag,
  Mail,
  Phone,
  MapPin,
  Heart,
  ReceiptText,
} from 'lucide-react';

interface ProfileModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenTerms: () => void;
  onOpenChat?: () => void;
  onViewOrderDetails?: (orderId: string) => void;
  onNavigateOrders?: () => void;
  onNavigateWishlist?: () => void;
  initialSection?: 'main' | 'addresses' | 'settings';
}

export const ProfileModal: React.FC<ProfileModalProps> = ({
  isOpen,
  onClose,
  onOpenTerms,
  onOpenChat: _onOpenChat,
  onViewOrderDetails,
  onNavigateOrders,
  onNavigateWishlist,
  initialSection = 'main',
}) => {
  const { user, updateProfile, refreshProfile: reloadProfile, signOut } = useAuth();
  const { deliveryLocation, setDeliveryLocation, setCustomerPhone, setSecondaryPhone } = useCart();
  const { lang, toggleLanguage, t } = useLanguage();

  // Modal states matching Android
  const [editModal, setEditModal] = useState(false);
  const [personalModal, setPersonalModal] = useState(false);
  const [helpModal, setHelpModal] = useState(false);
  const [reasonModal, setReasonModal] = useState(false);
  const [logoutModal, setLogoutModal] = useState(false);
  const [addressesModal, setAddressesModal] = useState(false);
  const [paymentsModal, setPaymentsModal] = useState(false);
  const [logoutLoading, setLogoutLoading] = useState(false);

  // Form states for Edit Profile
  const [newName, setNewName] = useState(user?.name || '');
  const [newEmail, setNewEmail] = useState(user?.email || '');
  const [newPhone, setNewPhone] = useState(normalizePhone10(user?.phone) || '');
  const [updating, setUpdating] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);

  // Toast state
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 3000);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!isOpen) return;
    if (initialSection === 'addresses') {
      setAddressesModal(true);
    } else if (initialSection === 'settings') {
      setPersonalModal(true);
    }
  }, [isOpen, initialSection]);

  const showToast = (msg: string, type: 'success' | 'error') => {
    setToast({ msg, type });
  };

  // Real statistics seeded from user identity matching Android
  const [stats, setStats] = useState({
    total_rides: user?.total_rides ?? 0,
    total_spent: user?.total_spent ?? 0,
    rating: user?.rating ?? 5.0,
  });

  // Sync real statistics from Supabase matching Android lines 84-105
  useEffect(() => {
    if (!user?.id) return;
    const currentUserId = user.id;

    supabase
      .from('users')
      .select('total_rides, total_spent, rating')
      .eq('id', currentUserId)
      .single()
      .then(({ data }) => {
        if (data) {
          setStats({
            total_rides: data.total_rides ?? 0,
            total_spent: data.total_spent ?? 0,
            rating: data.rating ?? 5.0,
          });
        }
      });
  }, [user?.id]);

  if (!isOpen || !user) return null;

  const getInitials = (nameStr: string) => {
    if (!nameStr) return 'Q';
    return nameStr
      .split(' ')
      .map((n) => n[0])
      .join('')
      .toUpperCase()
      .slice(0, 2);
  };

  // Language toggle matching Android line 126
  const handleToggleLanguage = async () => {
    await toggleLanguage();
    showToast(
      lang === 'en'
        ? 'மொழி தமிழுக்கு மாற்றப்பட்டது'
        : 'Language changed to English',
      'success'
    );
  };

  // Profile update matching Android line 140
  const handleUpdateProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = newName.trim();
    if (!cleanName) {
      showToast('Name cannot be empty.', 'error');
      return;
    }
    if (cleanName.length > 100) {
      showToast('Name must be less than 100 characters.', 'error');
      return;
    }

    const cleanEmail = newEmail.trim();
    if (cleanEmail && (!cleanEmail.includes('@') || cleanEmail.length > 150)) {
      showToast('Please enter a valid email address.', 'error');
      return;
    }

    const cleanPhone = normalizePhone10(newPhone);
    if (!cleanPhone || cleanPhone.length !== 10) {
      showToast('Please enter a valid 10-digit mobile number.', 'error');
      return;
    }

    setUpdating(true);
    try {
      const ok = await updateProfile({
        name: cleanName,
        email: cleanEmail || undefined,
        phone: cleanPhone,
      });
      if (ok) {
        showToast(t('profile.update_success'), 'success');
        setEditModal(false);
      } else {
        throw new Error('Update failed');
      }
    } catch {
      showToast(t('profile.update_error'), 'error');
    } finally {
      setUpdating(false);
    }
  };

  // Avatar upload matching Android line 203 with strict security checks
  const handleAvatarChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !user?.id) return;

    // Security validation: MIME type and file size
    const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
    const MAX_SIZE = 5 * 1024 * 1024; // 5 MB

    if (!ALLOWED_TYPES.includes(file.type.toLowerCase())) {
      showToast('Please select a valid image file (JPG, PNG, or WebP).', 'error');
      if (e.target) e.target.value = '';
      return;
    }

    if (file.size > MAX_SIZE) {
      showToast('Avatar file size exceeds 5MB limit.', 'error');
      if (e.target) e.target.value = '';
      return;
    }

    try {
      setUpdating(true);
      const rawExt = file.name.split('.').pop()?.toLowerCase() || 'jpg';
      const ext = ['jpg', 'jpeg', 'png', 'webp'].includes(rawExt) ? rawExt : 'jpg';
      const fileName = `${user.id}-${Date.now()}.${ext}`;

      const { error: uploadError } = await supabase.storage
        .from('avatars')
        .upload(fileName, file, {
          contentType: file.type,
          upsert: true,
        });

      if (uploadError) throw uploadError;

      const {
        data: { publicUrl },
      } = supabase.storage.from('avatars').getPublicUrl(fileName);

      await updateProfile({ avatar: publicUrl });
      await reloadProfile();
      setAvatarFailed(false);
      showToast('Profile photo updated!', 'success');
    } catch (err: any) {
      showToast(err?.message || 'Photo upload failed. Please try again.', 'error');
    } finally {
      setUpdating(false);
      if (e.target) e.target.value = '';
    }
  };

  // Logout handler matching Android line 113
  const handleLogout = async () => {
    setLogoutModal(false);
    setLogoutLoading(true);
    try {
      await signOut();
      onClose();
    } catch {
      showToast('Failed to log out. Please try again.', 'error');
    } finally {
      setLogoutLoading(false);
    }
  };

  // Help & Support SMS Action matching Android line 162
  const handleHelpAction = async (reason: string) => {
    const supportNumber = '9715749855';
    let bookingId = 'N/A';
    try {
      const { data } = await supabase
        .from('rides')
        .select('id')
        .eq('user_id', user?.id)
        .order('created_at', { ascending: false })
        .limit(1)
        .single();
      if (data?.id) bookingId = data.id.slice(0, 8).toUpperCase();
    } catch {}

    const message = t('support.msg_template', {
      id: bookingId,
      name: user?.name || 'Customer',
      phone: user?.phone || 'N/A',
      issue: reason,
    });
    try {
      await navigator.clipboard.writeText(message);
    } catch {}

    setReasonModal(false);
    setHelpModal(false);
    window.open(`sms:${supportNumber}?body=${encodeURIComponent(message)}`, '_blank');
  };

  const REASONS = [
    t('support.reasons.no_driver'),
    t('support.reasons.fare_error'),
    t('support.reasons.payment_issue'),
    t('support.reasons.lost_item'),
    t('support.reasons.safety'),
    t('support.reasons.vehicle'),
    t('support.reasons.behavior'),
    t('support.reasons.cancellation'),
    t('support.reasons.app_error'),
    t('support.reasons.other'),
  ];

  const menuItems = [
    ...(onNavigateOrders
      ? [
          {
            id: 'orders',
            title: lang === 'ta' ? 'என் ஆர்டர்கள்' : 'My Orders',
            icon: ReceiptText,
            sub: lang === 'ta' ? 'உணவு, மளிகை மற்றும் சவாரி வரலாறு' : 'Track deliveries, details & reorder',
            action: () => {
              onClose();
              onNavigateOrders();
            },
          },
        ]
      : []),
    {
      id: 'personal',
      title: t('profile.personal_info'),
      icon: UserIcon,
      sub: t('profile.personal_info_sub'),
      action: () => setPersonalModal(true),
    },
    ...(onNavigateWishlist
      ? [
          {
            id: 'wishlist',
            title: lang === 'ta' ? 'என் விருப்பப் பட்டியல்' : 'My Wishlist',
            icon: Heart,
            sub: lang === 'ta' ? 'சேமித்த உணவுகள் & கடைகள்' : 'Saved dishes and favorite stores',
            action: () => {
              onClose();
              onNavigateWishlist();
            },
          },
        ]
      : []),
    {
      id: 'addresses',
      title: t('profile.addresses'),
      icon: MapPin,
      sub: t('profile.addresses_sub'),
      action: () => setAddressesModal(true),
    },
    {
      id: 'payments',
      title: t('profile.payments'),
      icon: CreditCard,
      sub: t('profile.payments_sub'),
      action: () => setPaymentsModal(true),
    },
    {
      id: 'help',
      title: t('profile.help'),
      icon: HelpCircle,
      sub: t('profile.help_sub'),
      action: () => setHelpModal(true),
    },
    {
      id: 'settings',
      title: t('profile.settings'),
      icon: Settings,
      sub: `${t('profile.settings_sub')} (${lang === 'en' ? 'English' : 'தமிழ்'})`,
      action: handleToggleLanguage,
    },
  ];

  return (
    <>
      <div className="modal-backdrop" onClick={onClose}>
        <div
          className="profile-modal-sheet android-faithful"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Toast Notification */}
          {toast && (
            <div className={`profile-toast-badge ${toast.type}`}>
              <span>{toast.msg}</span>
            </div>
          )}

          {/* Modal Top Header */}
          <div className="profile-modal-header">
            <h2 className="profile-header-title">{t('profile.title')}</h2>
            <button
              className="modal-close-icon"
              onClick={onClose}
              aria-label="Close"
            >
              <X size={20} />
            </button>
          </div>

          <div className="profile-modal-scrollable">
            {/* ── Profile Card matching Android st.profileCard ── */}
            <div className="android-profile-card">
              <div className="avatar-wrap">
                <div className="avatar-circle">
                  {!avatarFailed && (user?.avatar || user?.avatar_url) ? (
                    <img
                      src={user.avatar || user.avatar_url || ''}
                      alt={user.name}
                      className="avatar-img"
                      onError={() => setAvatarFailed(true)}
                    />
                  ) : (
                    <span className="avatar-initials">
                      {getInitials(user?.name || '')}
                    </span>
                  )}
                </div>
                <label className="avatar-camera-badge" title="Change photo">
                  <Camera size={14} color="#FFFFFF" />
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleAvatarChange}
                    style={{ display: 'none' }}
                  />
                </label>
              </div>

              <div className="profile-info-center">
                <h3 className="profile-user-name">
                  {user?.name || 'Guest User'}
                </h3>
                <span className="profile-user-phone">
                  {normalizePhone10(user?.phone) ? `+91 ${normalizePhone10(user?.phone)}` : 'No phone set'}
                </span>
              </div>

              <button
                className="edit-profile-pill-btn"
                onClick={() => {
                  setNewName(user?.name || '');
                  setNewEmail(user?.email || '');
                  setNewPhone(normalizePhone10(user?.phone) || '');
                  setEditModal(true);
                }}
              >
                {t('profile.edit_profile')}
              </button>
            </div>

            {/* ── Stats Row matching Android st.statsRow ── */}
            <div className="android-stats-row">
              <div className="stat-col">
                <span className="stat-number">{stats.total_rides}</span>
                <span className="stat-label">{t('profile.rides')}</span>
              </div>
              <div className="stat-divider" />
              <div className="stat-col">
                <span className="stat-number">
                  {Number(stats.rating).toFixed(1)}
                </span>
                <span className="stat-label">{t('profile.rating')}</span>
              </div>
              <div className="stat-divider" />
              <div className="stat-col">
                <span className="stat-number">
                  ₹{Math.round(Number(stats.total_spent))}
                </span>
                <span className="stat-label">{t('profile.spent')}</span>
              </div>
            </div>

            {/* ── Primary Menu Container matching Android menuContainer ── */}
            <div className="android-menu-container">
              {menuItems.map((item) => {
                const IconComponent = item.icon;
                return (
                  <button
                    key={item.id}
                    className="android-menu-item"
                    onClick={item.action}
                  >
                    <div className="menu-icon-box">
                      <IconComponent size={20} color="#9E00B5" />
                    </div>
                    <div className="menu-text-wrap">
                      <span className="menu-item-title">{item.title}</span>
                      <span className="menu-item-sub">{item.sub}</span>
                    </div>
                    <ChevronRight size={18} color="#94A3B8" />
                  </button>
                );
              })}
            </div>

            {/* ── Legal Menu Container matching Android legalMenuItems ── */}
            <div className="android-legal-container">
              <button
                className="android-menu-item"
                onClick={() => {
                  onClose();
                  onOpenTerms();
                }}
              >
                <div className="menu-icon-box">
                  <FileText size={20} color="#9E00B5" />
                </div>
                <div className="menu-text-wrap">
                  <span className="menu-item-title">Terms & Conditions</span>
                  <span className="menu-item-sub">
                    Review our terms of service
                  </span>
                </div>
                <ChevronRight size={18} color="#94A3B8" />
              </button>
            </div>

            {/* ── Logout Button matching Android st.logoutBtn ── */}
            <button
              className="android-logout-btn"
              onClick={() => setLogoutModal(true)}
              disabled={logoutLoading}
            >
              <LogOut size={18} color="#EF4444" />
              <span>{t('common.logout')}</span>
            </button>

            {/* ── Footer matching Android st.footer ── */}
            <div className="android-profile-footer">
              <span className="footer-version">{t('profile.version')}</span>
              <a
                href="https://sites.google.com/view/quickoraprivacypolicy/home"
                target="_blank"
                rel="noreferrer"
                className="footer-privacy-link"
              >
                <Shield size={13} color="#9E00B5" />
                <span>Privacy Policy</span>
              </a>
              <span className="footer-copyright">
                © 2025 Quickora. All rights reserved.
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* ── SUB-MODAL 1: Edit Profile ── */}
      {editModal && (
        <div className="modal-backdrop-inner" onClick={() => setEditModal(false)}>
          <div
            className="inner-modal-card"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="inner-modal-title">{t('profile.edit_profile')}</h3>
            <form onSubmit={handleUpdateProfile}>
              <div className="inner-form-group">
                <label>{lang === 'ta' ? 'பெயர்' : 'Full Name'}</label>
                <input
                  type="text"
                  required
                  placeholder={t('profile.name_placeholder')}
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                />
              </div>
              <div className="inner-form-group">
                <label>{lang === 'ta' ? 'கைபேசி எண் (10 இலக்கம்)' : 'Mobile Number (10 digits)'}</label>
                <input
                  type="tel"
                  inputMode="numeric"
                  maxLength={10}
                  required
                  placeholder="9876543210"
                  value={newPhone}
                  onChange={(e) => setNewPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                />
              </div>
              <div className="inner-form-group">
                <label>{lang === 'ta' ? 'மின்னஞ்சல்' : 'Email Address'}</label>
                <input
                  type="email"
                  placeholder={t('profile.email_placeholder')}
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                />
              </div>
              <div className="inner-modal-actions">
                <button
                  type="button"
                  className="inner-cancel-btn"
                  onClick={() => setEditModal(false)}
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  className="inner-save-btn"
                  disabled={updating}
                >
                  {updating ? (
                    <span className="btn-spinner" />
                  ) : (
                    t('common.save')
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── SUB-MODAL 2: Personal Info ── */}
      {personalModal && (
        <div
          className="modal-backdrop-inner"
          onClick={() => setPersonalModal(false)}
        >
          <div
            className="inner-modal-card"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="inner-modal-title">{t('profile.personal_info')}</h3>
            <div className="personal-info-rows">
              <div className="personal-info-item">
                <UserIcon size={18} color="#9E00B5" />
                <span>{user?.name || '—'}</span>
              </div>
              <div className="personal-info-item">
                <Mail size={18} color="#9E00B5" />
                <span>{user?.email || '—'}</span>
              </div>
              <div className="personal-info-item">
                <Phone size={18} color="#9E00B5" />
                <span>{normalizePhone10(user?.phone) ? `+91 ${normalizePhone10(user?.phone)}` : '—'}</span>
              </div>
              <div className="personal-info-item">
                <Star size={18} color="#F59E0B" />
                <span>{Number(stats.rating).toFixed(1)} ★</span>
              </div>
              <div className="personal-info-item">
                <ShoppingBag size={18} color="#9E00B5" />
                <span>
                  {stats.total_rides} {t('profile.rides')}
                </span>
              </div>
            </div>
            <button
              className="inner-close-full-btn"
              onClick={() => setPersonalModal(false)}
            >
              {t('common.close')}
            </button>
          </div>
        </div>
      )}

      {/* ── SUB-MODAL 3: Help & Support ── */}
      {helpModal && (
        <div className="modal-backdrop-inner" onClick={() => setHelpModal(false)}>
          <div
            className="inner-modal-card"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="inner-modal-title">{t('support.title')}</h3>

            <a
              href="tel:9715749855"
              className="support-action-tile"
              onClick={() => setHelpModal(false)}
            >
              <div className="support-icon-circle green">
                <PhoneCall size={20} color="#16A34A" />
              </div>
              <div className="support-tile-text">
                <span className="tile-title">{t('support.call_support')}</span>
                <span className="tile-sub">+91 97157 49855</span>
              </div>
              <ChevronRight size={18} color="#94A3B8" />
            </a>

            <button
              type="button"
              className="support-action-tile"
              onClick={() => {
                setHelpModal(false);
                setReasonModal(true);
              }}
            >
              <div className="support-icon-circle blue">
                <MessageSquare size={20} color="#9E00B5" />
              </div>
              <div className="support-tile-text">
                <span className="tile-title">{t('support.send_msg')}</span>
                <span className="tile-sub">
                  SMS format with booking reference
                </span>
              </div>
              <ChevronRight size={18} color="#94A3B8" />
            </button>

            <button
              className="inner-close-full-btn"
              onClick={() => setHelpModal(false)}
            >
              {t('common.close')}
            </button>
          </div>
        </div>
      )}

      {/* ── SUB-MODAL 4: Select Support Reason ── */}
      {reasonModal && (
        <div
          className="modal-backdrop-inner"
          onClick={() => setReasonModal(false)}
        >
          <div
            className="inner-modal-card reason-picker-card"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="reason-header-row">
              <h3 className="inner-modal-title">
                {t('support.select_reason')}
              </h3>
              <button
                className="close-x-btn"
                onClick={() => setReasonModal(false)}
              >
                <X size={18} />
              </button>
            </div>
            <div className="reason-list-scroll">
              {REASONS.map((r, i) => (
                <button
                  key={i}
                  className="reason-choice-btn"
                  onClick={() => handleHelpAction(r)}
                >
                  <span>{r}</span>
                  <ChevronRight size={16} color="#94A3B8" />
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ── SUB-MODAL 5: Payments & Receipts ── */}
      <PaymentsModal
        isOpen={paymentsModal}
        onClose={() => setPaymentsModal(false)}
        onViewOrderDetails={onViewOrderDetails}
      />

      {/* ── SUB-MODAL 6: Logout Confirm ── */}
      {logoutModal && (
        <div
          className="modal-backdrop-inner"
          onClick={() => setLogoutModal(false)}
        >
          <div
            className="inner-modal-card logout-confirm-card"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="logout-icon-circle">
              <LogOut size={28} color="#EF4444" />
            </div>
            <h3 className="logout-title">{t('common.logout')}</h3>
            <p className="logout-subtitle">{t('common.logout_confirm')}</p>
            <div className="inner-modal-actions">
              <button
                type="button"
                className="inner-cancel-btn"
                onClick={() => setLogoutModal(false)}
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="inner-danger-btn"
                onClick={handleLogout}
              >
                {t('common.logout')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── SAVED ADDRESSES MODAL ── */}
      <SavedAddressesModal
        isOpen={addressesModal}
        onClose={() => setAddressesModal(false)}
        selectedAddressId={deliveryLocation?.addressId}
        onSelectAddress={(addr) => {
          const formatted = `${addr.door_flat ? `${addr.door_flat}, ` : ''}${addr.street}${
            addr.landmark ? `, ${addr.landmark}` : ''
          }, ${addr.city}`;
          setDeliveryLocation({
            lat: addr.lat,
            lng: addr.lng,
            address: formatted,
            label: (addr.label || 'HOME').toUpperCase(),
            addressId: addr.id,
            recipientName: addr.name,
            primaryPhone: addr.phone,
            secondaryPhone: addr.secondary_phone || undefined,
            doorFlat: addr.door_flat,
            street: addr.street,
            landmark: addr.landmark || undefined,
          });
          if (addr.phone) setCustomerPhone(addr.phone);
          if (addr.secondary_phone) setSecondaryPhone(addr.secondary_phone);
          setAddressesModal(false);
          showToast(
            lang === 'ta' ? 'டெலிவரி முகவரி தேர்ந்தெடுக்கப்பட்டது' : 'Delivery address updated',
            'success'
          );
        }}
      />
    </>
  );
};
