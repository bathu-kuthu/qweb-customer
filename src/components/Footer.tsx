import React from 'react';
import { ShieldCheck, Heart } from 'lucide-react';

export const Footer: React.FC = () => {
  return (
    <footer className="footer-bar">
      <div className="footer-content">
        <div className="footer-brand">
          <span className="brand-title">⚡ Quickora Logistics &amp; Delivery</span>
          <p>Punjai Puliyampatti, Tamil Nadu • 24x7 Fast Local Services</p>
        </div>
        <div className="footer-security">
          <ShieldCheck size={18} color="#9E00B5" />
          <span>PostgreSQL RLS Protected &amp; Razorpay 256-bit Encrypted Checkout</span>
        </div>
        <div className="footer-copy">
          <span>&copy; {new Date().getFullYear()} Quickora. Built for speed and reliability.</span>
        </div>
      </div>
    </footer>
  );
};
