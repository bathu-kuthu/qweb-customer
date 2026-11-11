import React, { useState, useEffect, useRef } from 'react';
import { supabase } from '../../config/supabase';
import { RideChatService, RideChatMessage } from '../../services/rideChatService';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import {
  ArrowLeft,
  Phone,
  Send,
  MessageSquare,
  Check,
  CheckCheck,
  WifiOff,
  X,
  Lock,
} from 'lucide-react';

export interface InRideChatModalProps {
  isOpen: boolean;
  onClose: () => void;
  rideId: string;
  otherPersonName: string;
  otherPersonRole?: 'driver' | 'customer';
  otherPersonPhone?: string;
  rideStatus?: string;
}

export const InRideChatModal: React.FC<InRideChatModalProps> = ({
  isOpen,
  onClose,
  rideId,
  otherPersonName,
  otherPersonRole = 'driver',
  otherPersonPhone,
  rideStatus,
}) => {
  const { user } = useAuth();
  const { t, lang } = useLanguage();

  const [messages, setMessages] = useState<RideChatMessage[]>([]);
  const [inputText, setInputText] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [otherUserTyping, setOtherUserTyping] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const typingTimeoutRef = useRef<any>(null);
  const presenceChannelRef = useRef<any>(null);

  const isRideEnded = rideStatus === 'completed' || rideStatus === 'cancelled';

  const quickReplies = [
    t('chat.replies.arriving'),
    t('chat.replies.where_are_you'),
    t('chat.replies.im_here'),
    t('chat.replies.five_mins'),
    t('chat.replies.ok'),
    t('chat.replies.on_the_way'),
  ];

  // Auto scroll to bottom
  const scrollToBottom = (smooth = true) => {
    messagesEndRef.current?.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto' });
  };

  useEffect(() => {
    if (!isOpen || !rideId || !user) return;

    let isMounted = true;
    setLoading(true);

    // 1. Load initial history
    RideChatService.getMessages(rideId).then((history) => {
      if (isMounted) {
        setMessages(history);
        setLoading(false);
        setTimeout(() => scrollToBottom(false), 50);
        if (user?.id && history.some((m) => m.sender_id !== user.id && !m.is_read)) {
          RideChatService.markAsRead(rideId, user.id);
        }
      }
    });

    // 2. Real-time message subscription (INSERT, UPDATE, DELETE)
    const unsubscribeMessages = RideChatService.subscribeToMessages(rideId, (payload) => {
      if (!isMounted) return;

      if (payload.eventType === 'INSERT') {
        const newMsg = payload.new;
        setMessages((prev) => {
          if (prev.some((m) => m.id === newMsg.id)) return prev;
          const optIdx = prev.findIndex(
            (m) =>
              m.id.startsWith('temp_') &&
              m.sender_id === newMsg.sender_id &&
              m.message === newMsg.message
          );
          if (optIdx !== -1) {
            const next = [...prev];
            next[optIdx] = newMsg;
            return next;
          }
          return [...prev, newMsg];
        });
        if (user?.id && newMsg.sender_id !== user.id) {
          RideChatService.markAsRead(rideId, user.id);
        }
      } else if (payload.eventType === 'UPDATE') {
        const updated = payload.new;
        setMessages((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
      } else if (payload.eventType === 'DELETE') {
        const deletedId = (payload.old as any)?.id;
        if (deletedId) {
          setMessages((prev) => prev.filter((m) => m.id !== deletedId));
        }
      }
    });

    // 3. Presence subscription for typing indicator (shared room per ride)
    const channelId = `chat_presence_${rideId}`;
    const presenceChannel = supabase.channel(channelId, {
      config: { presence: { key: user.id } },
    });
    presenceChannelRef.current = presenceChannel;

    presenceChannel
      .on('presence', { event: 'sync' }, () => {
        if (!isMounted) return;
        const state = presenceChannel.presenceState();
        let isOtherTyping = false;

        Object.keys(state).forEach((key) => {
          if (key !== user.id) {
            const presence = state[key] as any[];
            if (presence?.some((p) => p.isTyping)) {
              isOtherTyping = true;
            }
          }
        });
        setOtherUserTyping(isOtherTyping);
      })
      .subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          await presenceChannel.track({
            isTyping: false,
            lastActive: new Date().toISOString(),
          });
        }
      });

    return () => {
      isMounted = false;
      unsubscribeMessages();
      if (presenceChannelRef.current) {
        supabase.removeChannel(presenceChannelRef.current);
        presenceChannelRef.current = null;
      }
    };
  }, [isOpen, rideId, user]);

  // Scroll whenever messages or typing change
  useEffect(() => {
    if (messages.length > 0 || otherUserTyping) {
      scrollToBottom(true);
    }
  }, [messages.length, otherUserTyping]);

  const updateTypingStatus = (typing: boolean) => {
    if (presenceChannelRef.current) {
      presenceChannelRef.current.track({
        isTyping: typing,
        lastActive: new Date().toISOString(),
      });
    }
  };

  const handleInputChange = (text: string) => {
    setInputText(text);
    if (sendError) setSendError(null);

    updateTypingStatus(true);
    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    typingTimeoutRef.current = setTimeout(() => {
      updateTypingStatus(false);
    }, 2000);
  };

  const handleSendMessage = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || !user || !rideId || sending || isRideEnded) return;

    setSending(true);
    setSendError(null);
    updateTypingStatus(false);

    const role: 'driver' | 'customer' =
      otherPersonRole === 'driver'
        ? 'customer'
        : otherPersonRole === 'customer'
        ? 'driver'
        : (user as any)?.role === 'driver' || (user as any)?.is_driver
        ? 'driver'
        : 'customer';

    const tempId = `temp_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const optimisticMsg: RideChatMessage = {
      id: tempId,
      ride_id: rideId,
      sender_id: user.id,
      sender_role: role,
      message: trimmed,
      created_at: new Date().toISOString(),
      is_read: false,
    };

    setInputText('');
    setMessages((prev) => [...prev, optimisticMsg]);

    const result = await RideChatService.sendMessage(rideId, user.id, role, trimmed);

    setSending(false);

    if (result.ok) {
      if (result.data) {
        const confirmed = result.data;
        setMessages((prev) => {
          // If realtime already replaced or inserted the confirmed row, remove any lingering temp row
          if (prev.some((m) => m.id === confirmed.id)) {
            return prev.filter((m) => m.id !== tempId);
          }
          return prev.map((m) => (m.id === tempId ? confirmed : m));
        });
      }
    } else {
      // Roll back optimistic message and restore input text on failure
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      setInputText(trimmed);
      const isOffline =
        result.error?.toLowerCase().includes('internet') ||
        result.error?.toLowerCase().includes('network') ||
        result.error?.toLowerCase().includes('timeout');

      setSendError(
        isOffline
          ? lang === 'ta'
            ? 'இணைய இணைப்பு இல்லை. செய்தி அனுப்பப்படவில்லை.'
            : 'No internet connection. Message not sent.'
          : lang === 'ta'
          ? 'செய்தி அனுப்பப்படவில்லை. மீண்டும் முயற்சிக்கவும்.'
          : 'Message not sent. Please try again.'
      );
    }
  };

  const handleCall = () => {
    if (otherPersonPhone) {
      window.location.href = `tel:${otherPersonPhone}`;
    }
  };

  const formatMessageTime = (isoString: string) => {
    try {
      const d = new Date(isoString);
      return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch {
      return '';
    }
  };

  if (!isOpen) return null;

  return (
    <div className="modal-backdrop in-ride-chat-backdrop" onClick={onClose}>
      <div
        className="in-ride-chat-sheet android-faithful"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
      >
        {/* Header matching Android styles.header */}
        <div className="in-ride-chat-header">
          <button className="in-ride-back-btn" onClick={onClose} aria-label="Back">
            <ArrowLeft size={22} color="#0F172A" />
          </button>

          <div className="in-ride-header-info">
            <h3 className="in-ride-header-name">{otherPersonName || 'Partner'}</h3>
            <span className="in-ride-header-role">
              {otherPersonRole.toUpperCase()}
            </span>
          </div>

          {otherPersonPhone && (
            <button
              className="in-ride-call-btn"
              onClick={handleCall}
              title={lang === 'ta' ? 'அழைப்பு செய்' : 'Call Partner'}
              aria-label="Call"
            >
              <Phone size={18} color="#9E00B5" />
            </button>
          )}
        </div>

        {/* Chat Body */}
        {loading ? (
          <div className="in-ride-center-loading">
            <div className="in-ride-spinner" />
            <p>{lang === 'ta' ? 'செய்திகள் ஏற்றப்படுகின்றன...' : 'Loading messages...'}</p>
          </div>
        ) : (
          <div className="in-ride-messages-scroll">
            {messages.length === 0 ? (
              <div className="in-ride-empty-state">
                <div className="in-ride-empty-icon-wrap">
                  <MessageSquare size={38} color="#94A3B8" />
                </div>
                <p className="in-ride-empty-txt">{t('chat.no_messages')}</p>
              </div>
            ) : (
              <div className="in-ride-messages-list">
                {messages.map((item) => {
                  const isMe = item.sender_id === user?.id;

                  return (
                    <div
                      key={item.id}
                      className={`in-ride-bubble-wrap ${isMe ? 'my-msg' : 'their-msg'}`}
                    >
                      <div className={`in-ride-bubble ${isMe ? 'my-bubble' : 'their-bubble'}`}>
                        <p className="in-ride-bubble-text">{item.message}</p>
                      </div>

                      <div className="in-ride-bubble-status">
                        <span className="in-ride-timestamp">
                          {formatMessageTime(item.created_at)}
                        </span>
                        {isMe && (
                          <span className="in-ride-read-indicator">
                            {item.is_read ? (
                              <CheckCheck size={14} color="#9E00B5" />
                            ) : (
                              <Check size={14} color="#94A3B8" />
                            )}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Typing Indicator */}
            {otherUserTyping && (
              <div className="in-ride-typing-indicator">
                <span className="typing-dot dot-1" />
                <span className="typing-dot dot-2" />
                <span className="typing-dot dot-3" />
                <span className="typing-txt">
                  {otherPersonName} {lang === 'ta' ? 'தட்டச்சு செய்கிறார்...' : 'is typing...'}
                </span>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>
        )}

        {/* Footer Area: Error Banner + Quick Replies + Input */}
        <div className="in-ride-footer-area">
          {sendError && (
            <div className="in-ride-error-banner">
              <WifiOff size={15} color="#DC2626" />
              <span className="in-ride-error-text">{sendError}</span>
              <button
                className="in-ride-error-close"
                onClick={() => setSendError(null)}
                aria-label="Dismiss error"
              >
                <X size={14} color="#DC2626" />
              </button>
            </div>
          )}

          {isRideEnded ? (
            <div className="in-ride-ended-notice">
              <Lock size={15} color="#64748B" />
              <span>{t('chat.trip_ended')}</span>
            </div>
          ) : (
            <>
              {/* Quick Replies matching Android quickReplies */}
              <div className="in-ride-quick-replies-row">
                {quickReplies.map((reply, idx) => (
                  <button
                    key={idx}
                    type="button"
                    className="in-ride-quick-reply-pill"
                    onClick={() => handleSendMessage(reply)}
                    disabled={sending}
                  >
                    {reply}
                  </button>
                ))}
              </div>

              {/* Input Bar */}
              <form
                className="in-ride-input-bar"
                onSubmit={(e) => {
                  e.preventDefault();
                  handleSendMessage(inputText);
                }}
              >
                <input
                  type="text"
                  className="in-ride-text-input"
                  placeholder={t('chat.placeholder')}
                  value={inputText}
                  onChange={(e) => handleInputChange(e.target.value)}
                  maxLength={500}
                  disabled={sending}
                />

                <button
                  type="submit"
                  className="in-ride-send-btn"
                  disabled={!inputText.trim() || sending}
                  aria-label="Send message"
                >
                  {sending ? (
                    <div className="in-ride-send-spinner" />
                  ) : (
                    <Send size={18} color="#FFFFFF" />
                  )}
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
