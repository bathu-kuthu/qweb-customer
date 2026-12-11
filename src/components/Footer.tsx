import React from 'react';
import { ShieldCheck, Heart } from 'lucide-react';

export const Footer: React.FC = () => {
  return (
    <footer className="footer-bar">
      <div className="footer-content">
        <div className="footer-brand">
          <span className="brand-title">⚡ Quickora Delivery &amp; Local Logistics</span>
          <p>
            Coimbatore - Sathy Main Road, Punjai Puliyampatti (Punjaipuliyampatti 638459), Erode District, Tamil Nadu • Daily Delivery &amp; Rides (06:00 AM – 11:30 PM IST)
          </p>
        </div>
        <div className="footer-security">
          <ShieldCheck size={18} color="#9E00B5" />
          <span>PostgreSQL RLS Protected &amp; Cashfree 256-bit Encrypted Checkout</span>
        </div>
        <div className="footer-copy">
          <span>
            &copy; {new Date().getFullYear()}{' '}
            <a href="https://quickora.net/" style={{ color: 'inherit', fontWeight: 700, textDecoration: 'none' }}>
              Quickora (quickora.net)
            </a>
            . Serving Punjai Puliyampatti Food, Groceries &amp; Rides.
          </span>
        </div>
      </div>
    </footer>
  );
};
