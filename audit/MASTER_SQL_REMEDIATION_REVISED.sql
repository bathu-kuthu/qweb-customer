-- ============================================================================
-- QUICKORA — MASTER SQL REMEDIATION REGISTER (REVISED PROPOSAL)
-- File: D:\Quickora Delivery\quickora-web\audit\MASTER_SQL_REMEDIATION_REVISED.sql
-- Status: PENDING ADMINISTRATOR REVIEW ONLY — DO NOT EXECUTE AUTOMATICALLY
-- Generated: 2026-10-28 (Post-Forensic Code Review Revision)
-- 
-- RULES:
-- 1. All proposed SQL changes must be collected here for review and execution 
--    only after the complete audit is finished.
-- 2. Do NOT execute against Supabase without explicit approval.
-- 3. No destructive schema drops or unversioned table migrations.
-- 4. Rollbacks MUST preserve user-level isolation (NEVER restore USING (true)).
-- ============================================================================

-- ============================================================================
-- BUNDLE 1: CRITICAL RLS & FUNCTION HARDENING (REVISED SPECIFICATION)
-- ============================================================================

-- ----------------------------------------------------------------------------
-- ITEM 1.1: Fix public.users Cross-User Profile UPDATE Vulnerability
-- Change ID: SEC-001-USERS-RLS
-- Target: public.users
-- Evidence: User A successfully changed User B's name via PostgREST (HTTP 200).
-- Cause: migrations/006_google_auth.sql defined "Allow update own profile" USING (true).
-- Forensic Review Note: Enforces strict UUID equality between row id and auth.uid().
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
-- ITEM 1.2: Restrict public.promotions Manipulation to Vendors / Admins
-- Change ID: SEC-002-PROMOTIONS-RLS
-- Target: public.promotions
-- Evidence: Live audit confirmed authenticated non-vendor users can update promotions (HTTP 200).
-- Cause: rls_fixes.sql defined "Users can update own promotions" FOR UPDATE USING (true).
-- Forensic Review Note: Expanded DROP list to ensure legacy test policies from 
--                       promotions_schema_update.sql and duplicate SELECT policies 
--                       from 017_promotions_and_categories.sql are fully purged.
-- ----------------------------------------------------------------------------
BEGIN;

ALTER TABLE public.promotions ENABLE ROW LEVEL SECURITY;

-- Purge legacy and permissive test policies
DROP POLICY IF EXISTS "Users can insert own promotions" ON public.promotions;
DROP POLICY IF EXISTS "Users can update own promotions" ON public.promotions;
DROP POLICY IF EXISTS "Users can delete own promotions" ON public.promotions;
DROP POLICY IF EXISTS "Allow public insert for testing promotions" ON public.promotions;
DROP POLICY IF EXISTS "Allow all insert for testing promotions" ON public.promotions;
DROP POLICY IF EXISTS "Allow all update for testing promotions" ON public.promotions;
DROP POLICY IF EXISTS "Allow all delete for testing promotions" ON public.promotions;
DROP POLICY IF EXISTS "promotions_select_all" ON public.promotions;
DROP POLICY IF EXISTS "Public read promotions" ON public.promotions;

-- Unrestricted read for consumer catalog / banner feeds
CREATE POLICY "Public read promotions"
  ON public.promotions
  FOR SELECT
  USING (true);

-- Store-scoped promotion management restricted to store owners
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
-- Evidence: Live probe confirmed a customer can PATCH their own profile to set
--           is_driver=true, is_vendor=true, and assign arbitrary owned_store_id.
-- Cause: No column-level guard prevents customers from modifying administrative fields.
-- Forensic Review Note: Revised trigger condition to check session_user so direct
--                       DBA / migration executions (postgres, supabase_admin) are 
--                       not erroneously blocked, while PostgREST client requests 
--                       remain strictly guarded.
-- ----------------------------------------------------------------------------
BEGIN;

CREATE OR REPLACE FUNCTION public.protect_user_roles_and_privileges()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  -- Restrict client operations (PostgREST authenticated/anon callers).
  -- Direct database administrative sessions (postgres, supabase_admin) and 
  -- service_role callers are permitted to update administrative attributes.
  IF (session_user NOT IN ('postgres', 'supabase_admin') 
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
-- ITEM 1.4: Restrict Review Submission Ownership & Require Completed Ride
-- Change ID: SEC-004-REVIEWS-RLS
-- Target: public.reviews
-- Evidence: 003_stats_reviews_notifications.sql established "Reviews: user insert"
--           WITH CHECK (true), allowing user_id spoofing and uncompleted ride reviews.
-- Forensic Review Note: Revised ride verification to auth.uid() IN (r.user_id, r.driver_id)
--                       to support both passenger reviews of drivers and future driver
--                       reciprocal ratings of passengers on completed trips.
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
-- ITEM 1.5: Restrict Customer Order Mutation to Cancellation Only
-- Change ID: SEC-005-ORDERS-RLS
-- Target: public.orders
-- Evidence: Live probe confirmed User B could PATCH their own order total from
--           82.5 to 1.0 and change status from 'pending' directly to 'delivered'.
-- Cause: strict_rls_setup.sql established "Users can update own orders" with
--        FOR UPDATE USING (auth.uid() = user_id) without restricting columns or status.
-- Forensic Review Note: Only drops "Users can update own orders". Leaves vendor policy
--                       "Vendors update orders" untouched. Edge functions (razorpay-webhook,
--                       refund-order) use service_role which bypasses RLS. Driver claims
--                       use SECURITY DEFINER RPC claim_food_order().
-- ----------------------------------------------------------------------------
BEGIN;

ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can update own orders" ON public.orders;

-- Customers can only cancel their own pending/confirmed orders; cannot alter totals or mark delivered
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

NOTIFY pgrst, 'reload schema';

COMMIT;


-- ----------------------------------------------------------------------------
-- ITEM 1.6: Revoke Public Execution on Admin Fee & Surge RPCs
-- Change ID: SEC-006-ADMIN-RPCS-GUARD
-- Target: public.admin_update_fee_config, public.admin_toggle_surge
-- Evidence: Live probe confirmed anonymous caller successfully executed both
--           admin_update_fee_config and admin_toggle_surge (HTTP 200).
-- Cause: Migrations granted execute to anon/authenticated on SECURITY DEFINER functions
--        without internal administrator authentication checks.
-- Forensic Review Note: Revokes execution on both the active 3-arg overload and legacy
--                       4-arg overload of admin_toggle_surge to prevent bypass.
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
-- Evidence: Live probe confirmed an authenticated user successfully inserted
--           a broadcast notification with scope='global' (HTTP 201).
-- Cause: notifications_setup.sql line 29 included "OR scope = 'global'" in INSERT check.
-- Forensic Review Note: Customer inserts are strictly bounded to personal scope for caller.
-- ----------------------------------------------------------------------------
BEGIN;

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Enable insert for authenticated users" ON public.notifications;

-- Customers may only insert personal notifications targeted to themselves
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
-- ITEM 1.8: Prevent Unauthorized Overwrite & Deletion in Avatars Storage Bucket
-- Change ID: SEC-008-STORAGE-AVATARS-RLS
-- Target: storage.objects (bucket_id = 'avatars')
-- Evidence: Live storage probe confirmed User B successfully overwrote (HTTP 200)
--           and deleted (HTTP 200) User A's uploaded file in the avatars bucket.
-- Cause: supabase_setup.sql lines 61-70 created update and delete policies on
--        storage.objects with USING (bucket_id = 'avatars') without user ownership checks.
-- Forensic Review Note: Both Android (profile.tsx) and Web (ProfileModal.tsx) store avatar
--                       files with a flat convention: `${user.id}-${Date.now()}.${ext}`.
--                       Storage foldername() returns NULL for flat files. The policy MUST
--                       match the name prefix `auth.uid() || '-%'` in addition to folder
--                       slashes and owner ID to avoid blocking legitimate user updates.
-- ----------------------------------------------------------------------------
BEGIN;

DROP POLICY IF EXISTS "Allow avatar updates" ON storage.objects;
DROP POLICY IF EXISTS "Allow avatar deletes" ON storage.objects;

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


-- ============================================================================
-- BUNDLE 2: SAFE ROLLBACK PROCEDURES (PURGED OF INSECURE POLICIES)
-- ============================================================================
-- NOTE: None of these rollbacks restore USING (true), WITH CHECK (true), or
--       spoofed client headers. User-level isolation is strictly preserved.

-- ----------------------------------------------------------------------------
-- ROLLBACK 1.1: Revert public.users Self-Update Policy
-- ----------------------------------------------------------------------------
-- BEGIN;
-- DROP POLICY IF EXISTS "Users: self update" ON public.users;
-- CREATE POLICY "Users: self update"
--   ON public.users
--   FOR UPDATE
--   TO authenticated
--   USING (id = auth.uid())
--   WITH CHECK (id = auth.uid());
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
-- CREATE POLICY "Reviews: user insert" 
--   ON public.reviews 
--   FOR INSERT 
--   TO authenticated 
--   WITH CHECK (user_id = auth.uid());
-- NOTIFY pgrst, 'reload schema';
-- COMMIT;

-- ----------------------------------------------------------------------------
-- ROLLBACK 1.5: Revert Orders Update Policy
-- ----------------------------------------------------------------------------
-- BEGIN;
-- DROP POLICY IF EXISTS "Users can cancel own pending orders" ON public.orders;
-- CREATE POLICY "Users can update own orders" 
--   ON public.orders 
--   FOR UPDATE 
--   TO authenticated 
--   USING (auth.uid() = user_id);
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
-- CREATE POLICY "Enable insert for authenticated users" 
--   ON public.notifications
--   FOR INSERT 
--   TO authenticated 
--   WITH CHECK (auth.uid() = user_id);
-- NOTIFY pgrst, 'reload schema';
-- COMMIT;

-- ----------------------------------------------------------------------------
-- ROLLBACK 1.8: Revert Avatars Storage Update/Delete Policies to Owner Check
-- ----------------------------------------------------------------------------
-- BEGIN;
-- DROP POLICY IF EXISTS "Users: update own avatar" ON storage.objects;
-- DROP POLICY IF EXISTS "Users: delete own avatar" ON storage.objects;
-- CREATE POLICY "Allow avatar updates" 
--   ON storage.objects 
--   FOR UPDATE 
--   TO authenticated 
--   USING (bucket_id = 'avatars' AND owner = auth.uid());
-- CREATE POLICY "Allow avatar deletes" 
--   ON storage.objects 
--   FOR DELETE 
--   TO authenticated 
--   USING (bucket_id = 'avatars' AND owner = auth.uid());
-- COMMIT;
