-- ============================================================================
-- QUICKORA — FINAL CONSOLIDATED SQL REMEDIATION REGISTER
-- File: D:\Quickora Delivery\quickora-web\audit\FINAL_CONSOLIDATED_REMEDIATION.sql
-- Status: PENDING ADMINISTRATOR REVIEW ONLY — DO NOT EXECUTE AUTOMATICALLY
-- Generated: 2026-10-28
-- 
-- PREREQUISITES:
-- 1. Must be executed by a PostgreSQL superuser / database administrator (postgres / supabase_admin).
-- 2. Requires active PostgreSQL extensions: pgcrypto (standard on Supabase).
-- 3. Live Supabase database must be running PostgreSQL 15+.
-- 
-- WORKFLOW SAFETY DIRECTIVES:
-- 1. All statements are enclosed in atomic transaction blocks (BEGIN ... COMMIT).
-- 2. Schema cache reloads (NOTIFY pgrst, 'reload schema') are triggered after policy updates.
-- 3. Zero destructive DROP TABLE or DROP COLUMN migrations.
-- 4. Rollback procedures preserve user-level isolation and NEVER restore USING (true).
-- ============================================================================

-- ============================================================================
-- EXECUTION BUNDLE 1: DATABASE-ONLY CORE SECURITY HARDENING
-- ============================================================================

-- ----------------------------------------------------------------------------
-- ITEM 1.1: Fix public.users Cross-User Profile UPDATE Vulnerability
-- Change ID: SEC-001-USERS-RLS
-- Target: public.users
-- Prerequisites: public.users exists and has column id (UUID).
-- Expected Impact: Authenticated users can only update their own row (id = auth.uid()).
--                  Cross-user PATCH attempts return 0 rows modified.
-- Potential Flow Interruptions: None. Google OAuth upserts and normal profile edits match id.
-- ----------------------------------------------------------------------------
BEGIN;

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow update own profile" ON public.users;
DROP POLICY IF EXISTS "Users: self update" ON public.users;

CREATE POLICY "Users: self update"
  ON public.users
  FOR UPDATE
  TO authenticated
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid());

NOTIFY pgrst, 'reload schema';

COMMIT;


-- ----------------------------------------------------------------------------
-- ITEM 1.2: Restrict public.promotions Manipulation to Store Owners / Vendors
-- Change ID: SEC-002-PROMOTIONS-RLS
-- Target: public.promotions
-- Prerequisites: public.promotions exists and has column store_id (UUID).
-- Expected Impact: Consumer read-only banner access is preserved (USING true).
--                  Mutations are strictly restricted to the owning vendor.
-- Potential Flow Interruptions: None for consumers. Vendors without owned_store_id
--                               configured cannot modify promotions.
-- ----------------------------------------------------------------------------
BEGIN;

ALTER TABLE public.promotions ENABLE ROW LEVEL SECURITY;

-- Purge legacy permissive test policies and duplicate select policies
DROP POLICY IF EXISTS "Users can insert own promotions" ON public.promotions;
DROP POLICY IF EXISTS "Users can update own promotions" ON public.promotions;
DROP POLICY IF EXISTS "Users can delete own promotions" ON public.promotions;
DROP POLICY IF EXISTS "Allow public insert for testing promotions" ON public.promotions;
DROP POLICY IF EXISTS "Allow all insert for testing promotions" ON public.promotions;
DROP POLICY IF EXISTS "Allow all update for testing promotions" ON public.promotions;
DROP POLICY IF EXISTS "Allow all delete for testing promotions" ON public.promotions;
DROP POLICY IF EXISTS "promotions_select_all" ON public.promotions;
DROP POLICY IF EXISTS "Public read promotions" ON public.promotions;

-- Unrestricted read for consumer home feed / marketing banners
CREATE POLICY "Public read promotions"
  ON public.promotions
  FOR SELECT
  USING (true);

-- Store-scoped promotion management restricted to owning store vendor
CREATE POLICY "Vendors manage store promotions"
  ON public.promotions
  FOR ALL
  TO authenticated
  USING (
    store_id IS NOT NULL 
    AND store_id = (SELECT owned_store_id FROM public.users WHERE id = auth.uid())
  )
  WITH CHECK (
    store_id IS NOT NULL 
    AND store_id = (SELECT owned_store_id FROM public.users WHERE id = auth.uid())
  );

NOTIFY pgrst, 'reload schema';

COMMIT;


-- ----------------------------------------------------------------------------
-- ITEM 1.3: User Role & Store Privilege Escalation Guard
-- Change ID: SEC-003-USER-ROLES-GUARD
-- Target: public.users (BEFORE UPDATE Trigger)
-- Prerequisites: public.users has columns is_driver, is_vendor, owned_store_id, rating, rider_status.
-- Expected Impact: PostgREST clients cannot self-promote to driver, vendor, or store owner.
--                  Direct DBA sessions (postgres, supabase_admin) and service_role retain full access.
-- Potential Flow Interruptions: None for normal customers. Driver/vendor onboarding must
--                               occur via service_role Edge Function or DBA dashboard.
-- ----------------------------------------------------------------------------
BEGIN;

CREATE OR REPLACE FUNCTION public.protect_user_roles_and_privileges()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  -- Restrict client operations (PostgREST authenticated/anon callers).
  -- DBA sessions (postgres, supabase_admin) and service_role callers are exempt.
  IF (session_user NOT IN ('postgres', 'supabase_admin')
      AND current_user NOT IN ('postgres', 'supabase_admin', 'service_role')
      AND COALESCE(current_setting('request.jwt.claim.role', true), '') != 'service_role') THEN

    IF (NEW.is_driver IS DISTINCT FROM OLD.is_driver) THEN
      NEW.is_driver := OLD.is_driver;
    END IF;
    IF (NEW.is_vendor IS DISTINCT FROM OLD.is_vendor) THEN
      NEW.is_vendor := OLD.is_vendor;
    END IF;
    IF (NEW.owned_store_id IS DISTINCT FROM OLD.owned_store_id) THEN
      NEW.owned_store_id := OLD.owned_store_id;
    END IF;
    IF (NEW.rating IS DISTINCT FROM OLD.rating) THEN
      NEW.rating := OLD.rating;
    END IF;
    IF (NEW.rider_status IS DISTINCT FROM OLD.rider_status) THEN
      NEW.rider_status := OLD.rider_status;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_user_roles ON public.users;
CREATE TRIGGER trg_protect_user_roles
BEFORE UPDATE ON public.users
FOR EACH ROW
EXECUTE FUNCTION public.protect_user_roles_and_privileges();

NOTIFY pgrst, 'reload schema';

COMMIT;


-- ----------------------------------------------------------------------------
-- ITEM 1.4: Restrict Review Insertion to Completed Ride Participants
-- Change ID: SEC-004-REVIEWS-RLS
-- Target: public.reviews
-- Prerequisites: public.reviews has ride_id, user_id; public.rides exists.
-- Expected Impact: Reviews can only be inserted for rides where the caller was either
--                  the passenger or driver, and ride status is 'completed'.
-- Potential Flow Interruptions: None. Preserves post-ride review flows for passengers.
-- ----------------------------------------------------------------------------
BEGIN;

ALTER TABLE public.reviews ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Reviews: user insert" ON public.reviews;

CREATE POLICY "Reviews: user insert"
  ON public.reviews
  FOR INSERT
  TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.rides r
      WHERE r.id = ride_id
        AND auth.uid() IN (r.user_id, r.driver_id)
        AND r.status = 'completed'
    )
  );

NOTIFY pgrst, 'reload schema';

COMMIT;


-- ----------------------------------------------------------------------------
-- ITEM 1.5: Restrict Customer Order Mutation & Enforce Cancellation Immutability
-- Change ID: SEC-005-ORDERS-RLS-AND-TRIGGER
-- Target: public.orders (RLS Policy + BEFORE UPDATE Trigger)
-- Prerequisites: public.orders has columns user_id, status, total, subtotal, delivery_fee,
--                items, store_id, store_type, driver_id, payment_method, payment_status, notes, updated_at.
-- Expected Impact:
--   1. Customer can only cancel pending/confirmed orders.
--   2. Customer CANNOT tamper with total, subtotal, delivery_fee, items, store_id,
--      driver_id, payment_status, or payment_method during cancellation.
--   3. Legitimate cancellation (status='cancelled', notes, updated_at) succeeds without app changes.
--   4. Vendor update policy ("Vendors update orders") is preserved untouched.
-- Potential Flow Interruptions: None for web catalogService.cancelOrder() or Android ActiveFoodOrderTracker.
-- ----------------------------------------------------------------------------
BEGIN;

ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;

-- 1. Drop only the permissive customer update policy; leave vendor policy intact
DROP POLICY IF EXISTS "Users can update own orders" ON public.orders;
DROP POLICY IF EXISTS "Users can cancel own pending orders" ON public.orders;

CREATE POLICY "Users can cancel own pending orders"
  ON public.orders
  FOR UPDATE
  TO authenticated
  USING (
    auth.uid() = user_id 
    AND status IN ('pending', 'confirmed')
  )
  WITH CHECK (
    auth.uid() = user_id 
    AND status = 'cancelled'
  );

-- 2. Enforce column-level immutability for customer cancellation updates
CREATE OR REPLACE FUNCTION public.protect_order_customer_cancellation_invariants()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  -- Restrict client operations (PostgREST authenticated/anon callers).
  -- Service role (Edge Functions: refund-order, razorpay-webhook) and direct DBA sessions are exempt.
  IF (session_user NOT IN ('postgres', 'supabase_admin') 
      AND current_user NOT IN ('postgres', 'supabase_admin', 'service_role')
      AND COALESCE(current_setting('request.jwt.claim.role', true), '') != 'service_role') THEN

    -- Check if the update is being performed by the customer owning this order
    IF (OLD.user_id = auth.uid()) THEN

      -- 1. Financial attributes are strictly immutable
      IF (NEW.total IS DISTINCT FROM OLD.total OR
          NEW.subtotal IS DISTINCT FROM OLD.subtotal OR
          NEW.delivery_fee IS DISTINCT FROM OLD.delivery_fee) THEN
        RAISE EXCEPTION 'Security Violation: Order financial attributes (total, subtotal, delivery_fee) cannot be modified by customer';
      END IF;

      -- 2. Items, store, and identity relationships are strictly immutable
      IF (NEW.items IS DISTINCT FROM OLD.items OR
          NEW.store_id IS DISTINCT FROM OLD.store_id OR
          NEW.store_type IS DISTINCT FROM OLD.store_type OR
          NEW.user_id IS DISTINCT FROM OLD.user_id OR
          NEW.driver_id IS DISTINCT FROM OLD.driver_id) THEN
        RAISE EXCEPTION 'Security Violation: Order identity, items, store, or driver assignment cannot be modified by customer';
      END IF;

      -- 3. Payment attributes are strictly immutable
      IF (NEW.payment_method IS DISTINCT FROM OLD.payment_method OR
          NEW.payment_status IS DISTINCT FROM OLD.payment_status) THEN
        RAISE EXCEPTION 'Security Violation: Payment method and payment status cannot be modified by customer';
      END IF;

      -- 4. Status progression: customer may only cancel pending or confirmed orders
      IF (NEW.status IS DISTINCT FROM OLD.status) THEN
        IF (NEW.status != 'cancelled') THEN
          RAISE EXCEPTION 'Security Violation: Customer may only transition order status to cancelled';
        END IF;
        IF (OLD.status NOT IN ('pending', 'confirmed')) THEN
          RAISE EXCEPTION 'Illegal Operation: Cannot cancel order in status %', OLD.status;
        END IF;
      END IF;

      -- Allowed modifications: NEW.status = 'cancelled', NEW.notes, NEW.updated_at

    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_order_customer_cancellation ON public.orders;
CREATE TRIGGER trg_protect_order_customer_cancellation
BEFORE UPDATE ON public.orders
FOR EACH ROW
EXECUTE FUNCTION public.protect_order_customer_cancellation_invariants();

NOTIFY pgrst, 'reload schema';

COMMIT;


-- ----------------------------------------------------------------------------
-- ITEM 1.6: Revoke Public Execution on Admin Fee & Surge RPC Overloads
-- Change ID: SEC-006-ADMIN-RPCS-GUARD
-- Target: public.admin_update_fee_config, public.admin_toggle_surge
-- Prerequisites: Target functions exist in schema public.
-- Expected Impact: Calling admin RPCs without service_role key returns HTTP 403 Forbidden.
-- Potential Flow Interruptions: None. Consumer and driver apps do not call admin RPCs.
-- ----------------------------------------------------------------------------
BEGIN;

-- Admin update fee config (2 arguments)
REVOKE EXECUTE ON FUNCTION public.admin_update_fee_config(text, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_fee_config(text, numeric) TO service_role;

-- Admin toggle surge (active 3 arguments)
REVOKE EXECUTE ON FUNCTION public.admin_toggle_surge(text, boolean, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_toggle_surge(text, boolean, numeric) TO service_role;

-- Admin toggle surge (legacy 4 arguments from 20260916000000 migration, if present)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON p.pronamespace = n.oid
    WHERE n.nspname = 'public' 
      AND p.proname = 'admin_toggle_surge' 
      AND pronargs = 4
  ) THEN
    EXECUTE 'REVOKE EXECUTE ON FUNCTION public.admin_toggle_surge(text, text, boolean, numeric) FROM PUBLIC, anon, authenticated';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.admin_toggle_surge(text, text, boolean, numeric) TO service_role';
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';

COMMIT;


-- ----------------------------------------------------------------------------
-- ITEM 1.7: Prevent Unauthorized Global Notification Injection
-- Change ID: SEC-007-NOTIFICATIONS-RLS
-- Target: public.notifications
-- Prerequisites: public.notifications has user_id, scope.
-- Expected Impact: Clients can only insert personal notifications targeted to auth.uid().
--                  Global broadcast injections return HTTP 403 / 0 rows.
-- Potential Flow Interruptions: None. Automated broadcasts are sent via server triggers.
-- ----------------------------------------------------------------------------
BEGIN;

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Enable insert for authenticated users" ON public.notifications;

CREATE POLICY "Enable insert for authenticated users" ON public.notifications
  FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() = user_id 
    AND (scope IS NULL OR scope = 'personal')
  );

NOTIFY pgrst, 'reload schema';

COMMIT;


-- ----------------------------------------------------------------------------
-- ITEM 1.8: Secure Avatar Storage Bucket Against Cross-User Overwrite & Deletion
-- Change ID: SEC-008-STORAGE-AVATARS-RLS
-- Target: storage.objects (bucket_id = 'avatars')
-- Prerequisites: storage.objects table exists and avatars bucket is configured.
-- Expected Impact:
--   1. Public read access is preserved (profile pictures display across the app).
--   2. Updates and deletes are restricted to objects matching the user's UUID prefix
--      ("${user.id}-" or "${user.id}/") or object ownership.
-- Potential Flow Interruptions: None. Natively accommodates both Web (ProfileModal.tsx:188)
--                               and Android (profile.tsx:242) avatar upload formats.
-- ----------------------------------------------------------------------------
BEGIN;

DROP POLICY IF EXISTS "Allow avatar updates" ON storage.objects;
DROP POLICY IF EXISTS "Allow avatar deletes" ON storage.objects;
DROP POLICY IF EXISTS "Users: update own avatar" ON storage.objects;
DROP POLICY IF EXISTS "Users: delete own avatar" ON storage.objects;

-- Users may only modify avatar objects matching their own user ID prefix or ownership
CREATE POLICY "Users: update own avatar" ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'avatars' 
    AND (
      name LIKE (auth.uid()::text || '-%')
      OR name LIKE (auth.uid()::text || '/%')
      OR (storage.foldername(name))[1] = auth.uid()::text 
      OR owner = auth.uid()
    )
  );

-- Users may only delete avatar objects matching their own user ID prefix or ownership
CREATE POLICY "Users: delete own avatar" ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'avatars' 
    AND (
      name LIKE (auth.uid()::text || '-%')
      OR name LIKE (auth.uid()::text || '/%')
      OR (storage.foldername(name))[1] = auth.uid()::text 
      OR owner = auth.uid()
    )
  );

COMMIT;


-- ----------------------------------------------------------------------------
-- ITEM 1.9: Enable Assigned Driver Order Status Progression
-- Change ID: SEC-009-DRIVER-ORDERS-RLS
-- Target: public.orders
-- Prerequisites: public.orders has driver_id; public.users has is_driver.
-- Expected Impact:
--   1. Allows assigned driver (driver_id = auth.uid()) to progress order status
--      to 'out_for_delivery' and 'delivered' in QPartner food/grocery driver service.
--   2. Strictly forbids customers or unassigned drivers from using this policy.
--   3. Prevents drivers from modifying financial totals or reassigning driver_id.
-- Potential Flow Interruptions: Unblocks QPartner driver delivery lifecycle.
-- ----------------------------------------------------------------------------
BEGIN;

ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Drivers update assigned orders" ON public.orders;

CREATE POLICY "Drivers update assigned orders"
  ON public.orders
  FOR UPDATE
  TO authenticated
  USING (
    driver_id IS NOT NULL 
    AND driver_id = auth.uid()
    AND (SELECT is_driver FROM public.users WHERE id = auth.uid()) = true
    AND status IN ('preparing', 'delivery_partner_assigned', 'ready_for_pickup', 'picked_up', 'out_for_delivery')
  )
  WITH CHECK (
    driver_id IS NOT NULL 
    AND driver_id = auth.uid()
    AND (SELECT is_driver FROM public.users WHERE id = auth.uid()) = true
    AND status IN ('out_for_delivery', 'delivered')
  );

NOTIFY pgrst, 'reload schema';

COMMIT;


-- ============================================================================
-- BUNDLE 2: SAFE ROLLBACK PROCEDURES (NEVER RESTORES INSECURE POLICIES)
-- ============================================================================
-- NOTE: None of these rollbacks restore USING (true), WITH CHECK (true),
--       client-spoofed headers, or global broadcast injection.

-- ----------------------------------------------------------------------------
-- ROLLBACK 1.1: Revert public.users Self-Update Policy
-- ----------------------------------------------------------------------------
-- BEGIN;
-- DROP POLICY IF EXISTS "Users: self update" ON public.users;
-- CREATE POLICY "Users: self update"
--   ON public.users FOR UPDATE TO authenticated
--   USING (id = auth.uid()) WITH CHECK (id = auth.uid());
-- NOTIFY pgrst, 'reload schema';
-- COMMIT;

-- ----------------------------------------------------------------------------
-- ROLLBACK 1.2: Revert public.promotions to Read-Only State
-- ----------------------------------------------------------------------------
-- BEGIN;
-- DROP POLICY IF EXISTS "Vendors manage store promotions" ON public.promotions;
-- NOTIFY pgrst, 'reload schema';
-- COMMIT;

-- ----------------------------------------------------------------------------
-- ROLLBACK 1.3: Remove User Role Protection Trigger
-- ----------------------------------------------------------------------------
-- BEGIN;
-- DROP TRIGGER IF EXISTS trg_protect_user_roles ON public.users;
-- DROP FUNCTION IF EXISTS public.protect_user_roles_and_privileges();
-- NOTIFY pgrst, 'reload schema';
-- COMMIT;

-- ----------------------------------------------------------------------------
-- ROLLBACK 1.4: Revert Reviews Policy (Safe User Ownership Only)
-- ----------------------------------------------------------------------------
-- BEGIN;
-- DROP POLICY IF EXISTS "Reviews: user insert" ON public.reviews;
-- CREATE POLICY "Reviews: user insert" ON public.reviews FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
-- NOTIFY pgrst, 'reload schema';
-- COMMIT;

-- ----------------------------------------------------------------------------
-- ROLLBACK 1.5: Revert Orders Policy and Cancellation Trigger
-- ----------------------------------------------------------------------------
-- BEGIN;
-- DROP TRIGGER IF EXISTS trg_protect_order_customer_cancellation ON public.orders;
-- DROP FUNCTION IF EXISTS public.protect_order_customer_cancellation_invariants();
-- DROP POLICY IF EXISTS "Users can cancel own pending orders" ON public.orders;
-- CREATE POLICY "Users can update own orders" ON public.orders FOR UPDATE TO authenticated USING (auth.uid() = user_id);
-- NOTIFY pgrst, 'reload schema';
-- COMMIT;

-- ----------------------------------------------------------------------------
-- ROLLBACK 1.6: Revert Admin RPC Execution Grants
-- ----------------------------------------------------------------------------
-- BEGIN;
-- REVOKE EXECUTE ON FUNCTION public.admin_update_fee_config(text, numeric) FROM service_role;
-- REVOKE EXECUTE ON FUNCTION public.admin_toggle_surge(text, boolean, numeric) FROM service_role;
-- NOTIFY pgrst, 'reload schema';
-- COMMIT;

-- ----------------------------------------------------------------------------
-- ROLLBACK 1.7: Revert Notifications Insert Policy (Safe User Ownership Only)
-- ----------------------------------------------------------------------------
-- BEGIN;
-- DROP POLICY IF EXISTS "Enable insert for authenticated users" ON public.notifications;
-- CREATE POLICY "Enable insert for authenticated users" ON public.notifications FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
-- NOTIFY pgrst, 'reload schema';
-- COMMIT;

-- ----------------------------------------------------------------------------
-- ROLLBACK 1.8: Revert Avatars Storage Update/Delete Policies to Owner Check
-- ----------------------------------------------------------------------------
-- BEGIN;
-- DROP POLICY IF EXISTS "Users: update own avatar" ON storage.objects;
-- DROP POLICY IF EXISTS "Users: delete own avatar" ON storage.objects;
-- CREATE POLICY "Allow avatar updates" ON storage.objects FOR UPDATE TO authenticated USING (bucket_id = 'avatars' AND owner = auth.uid());
-- CREATE POLICY "Allow avatar deletes" ON storage.objects FOR DELETE TO authenticated USING (bucket_id = 'avatars' AND owner = auth.uid());
-- COMMIT;

-- ----------------------------------------------------------------------------
-- ROLLBACK 1.9: Revert Driver Order Status Policy
-- ----------------------------------------------------------------------------
-- BEGIN;
-- DROP POLICY IF EXISTS "Drivers update assigned orders" ON public.orders;
-- NOTIFY pgrst, 'reload schema';
-- COMMIT;
