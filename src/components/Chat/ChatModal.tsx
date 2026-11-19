import React, { useState } from 'react';
import { ChatMessage } from '../../types';
import { useAuth } from '../../context/AuthContext';
import { X, Send, Bot, User, Sparkles, PhoneCall, HelpCircle } from 'lucide-react';

interface ChatModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const ChatModal: React.FC<ChatModalProps> = ({ isOpen, onClose }) => {
  const { user } = useAuth();
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'm1',
      sender: 'bot',
      text: `Hello ${user?.name || 'there'}! 👋 Welcome to Quickora Support. How can we assist you today?`,
      timestamp: 'Just now',
    },
  ]);
  const [inputText, setInputText] = useState('');

  if (!isOpen) return null;

  const quickPrompts = [
    'Where is my food order?',
    'Driver phone number for my ride',
    'How do I use promo coupons?',
    'Report payment or refund issue',
  ];

  const handleSend = (text: string) => {
    if (!text.trim()) return;

    const userMsg: ChatMessage = {
      id: 'msg_' + Date.now(),
      sender: 'user',
      text: text.trim(),
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };

    setMessages(prev => [...prev, userMsg]);
    setInputText('');

    // Generate responsive smart reply
    setTimeout(() => {
      let reply = 'Thank you for reaching out! Our support executive has received your message and is reviewing your request.';
      const lower = text.toLowerCase();
      if (lower.includes('order') || lower.includes('food')) {
        reply = 'You can track your live food order on the "My Activity" tab or on the live tracker banner. Orders typically arrive within 20-25 minutes.';
      } else if (lower.includes('driver') || lower.includes('ride') || lower.includes('taxi')) {
        reply = 'Your assigned driver contact and 4-digit ride OTP are displayed directly on the live ride tracker screen.';
      } else if (lower.includes('coupon') || lower.includes('promo')) {
        reply = 'You can apply coupon code QUICKORA50 at checkout to get ₹50 off on orders above ₹199!';
      } else if (lower.includes('refund') || lower.includes('payment')) {
        reply = 'Refunds for online Cashfree transactions are processed back to your original source account within 24 to 48 hours.';
      }

      const botReply: ChatMessage = {
        id: 'reply_' + Date.now(),
        sender: 'support',
        text: reply,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };
      setMessages(prev => [...prev, botReply]);
    }, 700);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="chat-modal-sheet" onClick={e => e.stopPropagation()}>
        {/* Chat Header */}
        <div className="chat-modal-header">
          <div className="chat-agent-info">
            <div className="agent-avatar-wrap">
              <Bot size={20} color="#fff" />
              <span className="online-indicator" />
            </div>
            <div>
              <h3>Quickora Helpdesk</h3>
              <span className="agent-sub">Always online • Instant resolution</span>
            </div>
          </div>
          <button className="modal-close-icon" onClick={onClose}>
            <X size={20} />
          </button>
        </div>

        {/* Quick Help Prompts */}
        <div className="chat-prompts-bar">
          {quickPrompts.map((q, i) => (
            <button key={i} className="prompt-pill" onClick={() => handleSend(q)}>
              {q}
            </button>
          ))}
        </div>

        {/* Messages Scroll Area */}
        <div className="chat-messages-area">
          {messages.map(m => (
            <div key={m.id} className={'chat-bubble-row ' + m.sender}>
              {m.sender !== 'user' && (
                <div className="chat-avatar bot">
                  <Bot size={15} />
                </div>
              )}
              <div className="chat-bubble">
                <p className="bubble-text">{m.text}</p>
                <span className="bubble-time">{m.timestamp}</span>
              </div>
              {m.sender === 'user' && (
                <div className="chat-avatar user">
                  <User size={15} />
                </div>
              )}
            </div>
          ))}
        </div>

        {/* Input Footer */}
        <form
          className="chat-input-bar"
          onSubmit={e => {
            e.preventDefault();
            handleSend(inputText);
          }}
        >
          <input
            type="text"
            placeholder="Type your message or question..."
            value={inputText}
            onChange={e => setInputText(e.target.value)}
          />
          <button type="submit" className="send-msg-btn" disabled={!inputText.trim()}>
            <Send size={18} />
          </button>
        </form>
      </div>
    </div>
  );
};
