import React from 'react';
import { X, ShieldCheck, FileText, CheckCircle2 } from 'lucide-react';

interface TermsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const TermsModal: React.FC<TermsModalProps> = ({ isOpen, onClose }) => {
  if (!isOpen) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="terms-modal-sheet" onClick={e => e.stopPropagation()}>
        <div className="terms-modal-header">
          <div className="title-row">
            <FileText size={20} color="#0066FF" />
            <h2>Quickora Terms &amp; Policies</h2>
          </div>
          <button className="modal-close-icon" onClick={onClose}>
            <X size={20} />
          </button>
        </div>

        <div className="terms-modal-body">
          <div className="terms-highlight-box">
            <ShieldCheck size={20} color="#10B981" />
            <p>Welcome to Quickora. By accessing our platform, you agree to reliable, secure, and respectful service for all users, merchants, and delivery partners.</p>
          </div>

          <div className="terms-section">
            <h3>1. Service Offerings</h3>
            <p>Quickora provides hyper-local food ordering, 15-minute quick-commerce grocery delivery, and on-demand taxi ride bookings across Punjai Puliyampatti and surrounding regions in Tamil Nadu.</p>
          </div>

          <div className="terms-section">
            <h3>2. Pricing &amp; Fare Estimates</h3>
            <p>Fares for transport (Bike, Auto, Cab) are computed using distance, base charges, and real-time route conditions as per regional regulatory guidelines. Delivery charges for food &amp; groceries are waived for orders above ₹199.</p>
          </div>

          <div className="terms-section">
            <h3>3. Cancellations &amp; Refunds</h3>
            <p>Orders can be cancelled before merchant preparation commences. For transport bookings, cancellation after driver assignment is subject to minimum driver compensation standards. Online payment refunds are credited within 24-48 hours.</p>
          </div>

          <div className="terms-section">
            <h3>4. Safety &amp; Conduct</h3>
            <p>All drivers and riders are verified. Quickora strictly enforces safety, courteous conduct, and customer data privacy under Indian IT Acts.</p>
          </div>
        </div>

        <div className="terms-modal-footer">
          <button className="accept-terms-btn" onClick={onClose}>
            <CheckCircle2 size={18} />
            <span>I Understand &amp; Agree</span>
          </button>
        </div>
      </div>
    </div>
  );
};
