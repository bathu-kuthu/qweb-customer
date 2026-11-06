# QUICKORA — MASTER SQL CHANGE REGISTER & AUDIT CHANGELOG

> **Audit Register Notice**: This document tracks every database RLS, security, and integrity change proposed during the Quickora audit. All proposed changes remain **PENDING REVIEW** until the full audit completes and the administrator explicitly executes them. Zero SQL has been executed automatically.

---

## Change Inventory Summary

| Change ID | Target Object | Classification | Severity | Impacted User Flows | Status |
| :--- | :--- | :--- | :---: | :--- | :---: |
| **`SEC-001-USERS-RLS`** | `public.users` | RLS Policy Hardening | **CRITICAL** | Profile edits, language switch, Google sign-in | **PENDING REVIEW** |
| **`SEC-002-PROMOTIONS-RLS`** | `public.promotions` | RLS Policy Hardening | **HIGH** | Home banners, store promotions | **PENDING REVIEW** |
| **`SEC-003-USER-ROLES-GUARD`** | `public.users` | Security Trigger Guard | **CRITICAL** | Driver/vendor onboarding, store ownership | **PENDING REVIEW** |
| **`SEC-004-REVIEWS-RLS`** | `public.reviews` | RLS Policy Hardening | **MEDIUM** | Post-ride driver ratings | **PENDING REVIEW** |
| **`SEC-005-ORDERS-RLS`** | `public.orders` | RLS Policy Hardening | **CRITICAL** | Order placement, cancellations, payment totals | **PENDING REVIEW** |
| **`SEC-006-ADMIN-RPCS-GUARD`** | `admin_update_fee_config`, `admin_toggle_surge` | RPC Execution Privilege Revocation | **CRITICAL** | Platform pricing, surge pricing, admin control | **PENDING REVIEW** |
| **`SEC-007-NOTIFICATIONS-RLS`** | `public.notifications` | RLS Policy Hardening | **HIGH** | Push notifications, broadcast messaging | **PENDING REVIEW** |
| **`SEC-008-STORAGE-AVATARS-RLS`** | `storage.objects` (`avatars`) | Storage RLS Hardening | **HIGH** | Avatar upload, avatar modification & deletion | **PENDING REVIEW** |

---

## Detailed Change Specifications

### 1. `SEC-001-USERS-RLS`: Restrict `public.users` Profile Updates to Authenticated Owner

- **Target Table**: `public.users`
- **Operation**: Drop permissive UPDATE policies; create strict self-update policy.
- **Concrete Evidence**:
  - Live pre-deployment test executed `PATCH /rest/v1/users?id=eq.{userB.id}` with User A's token. The request succeeded with HTTP `200 OK` and changed User B's `name` to `'Hacked by User A'`.
  - Migration file `D:\Quickora Delivery\Quickora\migrations\006_google_auth.sql` line 28 established `CREATE POLICY "Allow update own profile" ON public.users FOR UPDATE USING (true);`.
- **Proposed SQL**:
  ```sql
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
  ```
- **Current Status**: **PENDING REVIEW**

---

### 2. `SEC-002-PROMOTIONS-RLS`: Restrict Promotions Modification to Store Owners / Vendors

- **Target Table**: `public.promotions`
- **Operation**: Drop unauthenticated/open consumer modification policies; restrict mutations to vendors.
- **Concrete Evidence**:
  - Live table permissions audit confirmed an ordinary consumer account can send `PATCH /rest/v1/promotions?id=eq.{promoId}` and mutate promotion records (`updateAllowed: true`, HTTP `200`).
  - `D:\Quickora Delivery\Quickora\rls_fixes.sql` lines 44–47 established `USING (true)` policies for INSERT, UPDATE, and DELETE.
- **Proposed SQL**:
  ```sql
  ALTER TABLE public.promotions ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS "Users can insert own promotions" ON public.promotions;
  DROP POLICY IF EXISTS "Users can update own promotions" ON public.promotions;
  DROP POLICY IF EXISTS "Users can delete own promotions" ON public.promotions;
  DROP POLICY IF EXISTS "Allow public insert for testing promotions" ON public.promotions;

  DROP POLICY IF EXISTS "Public read promotions" ON public.promotions;
  CREATE POLICY "Public read promotions"
    ON public.promotions
    FOR SELECT
    USING (true);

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
  ```
- **Current Status**: **PENDING REVIEW**

---

### 3. `SEC-003-USER-ROLES-GUARD`: Block Self-Privilege Escalation on User Administrative Attributes

- **Target Table**: `public.users` (Trigger `trg_protect_user_roles`)
- **Operation**: Establish a `BEFORE UPDATE` trigger that preserves `is_driver`, `is_vendor`, `owned_store_id`, `rating`, and `rider_status` when updated by non-service_role clients.
- **Concrete Evidence**:
  - Live probe confirmed a standard consumer account successfully sent `PATCH /rest/v1/users?id=eq.{user.id}` setting `is_driver: true`, `is_vendor: true`, and assigning an arbitrary `owned_store_id`.
  - Because `stores` and `catalog_items` grant management rights to `owned_store_id = auth.uid()`, this allowed the user to commandeer arbitrary store catalogs.
- **Proposed SQL**:
  ```sql
  CREATE OR REPLACE FUNCTION public.protect_user_roles_and_privileges()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public
  AS $$
  BEGIN
    IF (COALESCE(current_setting('request.jwt.claim.role', true), '') != 'service_role') THEN
      IF (NEW.is_driver IS DISTINCT FROM OLD.is_driver) THEN NEW.is_driver := OLD.is_driver; END IF;
      IF (NEW.is_vendor IS DISTINCT FROM OLD.is_vendor) THEN NEW.is_vendor := OLD.is_vendor; END IF;
      IF (NEW.owned_store_id IS DISTINCT FROM OLD.owned_store_id) THEN NEW.owned_store_id := OLD.owned_store_id; END IF;
      IF (NEW.rating IS DISTINCT FROM OLD.rating) THEN NEW.rating := OLD.rating; END IF;
      IF (NEW.rider_status IS DISTINCT FROM OLD.rider_status) THEN NEW.rider_status := OLD.rider_status; END IF;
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
  ```
- **Current Status**: **PENDING REVIEW**

---

### 4. `SEC-004-REVIEWS-RLS`: Restrict Review Insertion to Authenticated Author & Require Completed Ride

- **Target Table**: `public.reviews`
- **Operation**: Replace open `WITH CHECK (true)` policy with a check verifying that `user_id = auth.uid()` and the target ride was completed by the caller.
- **Concrete Evidence**:
  - `D:\Quickora Delivery\Quickora\migrations\003_stats_reviews_notifications.sql` lines 39–40 created `CREATE POLICY "Reviews: user insert" ON public.reviews FOR INSERT WITH CHECK (true);`.
  - An unauthorized client can insert ride reviews impersonating any `user_id` or rate rides they never took.
- **Proposed SQL**:
  ```sql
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
          AND r.user_id = auth.uid()
          AND r.status = 'completed'
      )
    );
  NOTIFY pgrst, 'reload schema';
  ```
- **Current Status**: **PENDING REVIEW**

---

### 5. `SEC-005-ORDERS-RLS`: Restrict Consumer Order Updates to Pending Cancellations Only

- **Target Table**: `public.orders`
- **Operation**: Restrict consumer UPDATE to `status = 'cancelled'`, preventing tampering with `total` or setting `status = 'delivered'`.
- **Concrete Evidence**:
  - Live probe confirmed User B could PATCH their own order, altering `total` from `82.5` to `1.0` and altering `status` from `pending` directly to `delivered` (HTTP `200`).
  - `strict_rls_setup.sql` line 71 defined `CREATE POLICY "Users can update own orders" ON public.orders FOR UPDATE USING (auth.uid() = user_id);` without a `WITH CHECK` clause restricting updates to cancellation.
- **Proposed SQL**:
  ```sql
  ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS "Users can update own orders" ON public.orders;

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
  ```
- **Current Status**: **PENDING REVIEW**

---

### 6. `SEC-006-ADMIN-RPCS-GUARD`: Revoke Public Execution on Admin Fee & Surge RPCs

- **Target Functions**: `public.admin_update_fee_config(text, numeric)`, `public.admin_toggle_surge(text, boolean, numeric)`
- **Operation**: Revoke `EXECUTE` privilege from `PUBLIC`, `anon`, and `authenticated`. Grant only to `service_role`.
- **Concrete Evidence**:
  - Live probe confirmed an unauthenticated anonymous caller successfully executed both `admin_toggle_surge` and `admin_update_fee_config` via REST RPC (`HTTP 200 OK`).
  - Functions are marked `SECURITY DEFINER` and granted to `anon, authenticated, service_role` in `20260917000003_ensure_taxi_bike_in_fee_config.sql:176` and `20260917000001_grant_admin_toggle_surge.sql:4`.
- **Proposed SQL**:
  ```sql
  REVOKE EXECUTE ON FUNCTION public.admin_update_fee_config(text, numeric) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.admin_update_fee_config(text, numeric) TO service_role;

  REVOKE EXECUTE ON FUNCTION public.admin_toggle_surge(text, boolean, numeric) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.admin_toggle_surge(text, boolean, numeric) TO service_role;
  NOTIFY pgrst, 'reload schema';
  ```
- **Current Status**: **PENDING REVIEW**

---

### 7. `SEC-007-NOTIFICATIONS-RLS`: Prevent Unauthorized Global Broadcast Notifications

- **Target Table**: `public.notifications`
- **Operation**: Remove `OR scope = 'global'` from client insert policy, reserving global broadcasts strictly to `service_role`.
- **Concrete Evidence**:
  - Live probe confirmed an authenticated customer user successfully inserted a global broadcast notification (`HTTP 201 Created`).
  - In `notifications_setup.sql:29`, the policy allowed: `WITH CHECK (auth.uid() = user_id OR scope = 'global')`.
- **Proposed SQL**:
  ```sql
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
  ```
- **Current Status**: **PENDING REVIEW**

---

### 8. `SEC-008-STORAGE-AVATARS-RLS`: Prevent Unauthorized Modification & Deletion of Other Users' Avatars

- **Target Bucket**: `storage.objects` (bucket_id = `'avatars'`)
- **Operation**: Replace open `USING (bucket_id = 'avatars')` policies with user ownership checks (`(storage.foldername(name))[1] = auth.uid()::text OR owner = auth.uid()`).
- **Concrete Evidence**:
  - Live storage probe confirmed User B successfully overwrote (HTTP `200`) and deleted (HTTP `200`) a file uploaded by User A in the `avatars` bucket.
  - In `supabase_setup.sql` lines 61–70, policies `"Allow avatar updates"` and `"Allow avatar deletes"` specified `USING (bucket_id = 'avatars')` without checking file ownership.
- **Proposed SQL**:
  ```sql
  DROP POLICY IF EXISTS "Allow avatar updates" ON storage.objects;
  DROP POLICY IF EXISTS "Allow avatar deletes" ON storage.objects;

  CREATE POLICY "Users: update own avatar" ON storage.objects
    FOR UPDATE
    TO authenticated
    USING (
      bucket_id = 'avatars' 
      AND (
        (storage.foldername(name))[1] = auth.uid()::text 
        OR owner = auth.uid()
      )
    );

  CREATE POLICY "Users: delete own avatar" ON storage.objects
    FOR DELETE
    TO authenticated
    USING (
      bucket_id = 'avatars' 
      AND (
        (storage.foldername(name))[1] = auth.uid()::text 
        OR owner = auth.uid()
      )
    );
  ```
- **Current Status**: **PENDING REVIEW**

---

## Non-SQL Verified Audit Areas

| Audit Area | Tested Mechanism | Empirical Evidence | Verdict | SQL Required? |
| :--- | :--- | :--- | :---: | :---: |
| **Transport Fares & Surge** | `transport_fee_config`, `delivery_fee_config`, `global_surge_config` | Customer PATCH on fee config returns 0 rows modified. Customer INSERT on global surge rejected (`HTTP 403 Forbidden`). Ride fare settlement enforced by trigger `trg_enforce_ride_security_invariants`. | **PASS** | **NO** |
| **Store & Catalog Security** | `public.stores`, `public.catalog_items` | Customer cannot directly alter store metadata or catalog item prices (0 rows modified). | **PASS** | **NO** |
| **Duplicate Review Guard** | `public.reviews` | Enforced at DB level via `CONSTRAINT reviews_ride_unique UNIQUE (ride_id, user_id)`. | **PASS** | **NO** |
| **Driver Claim Invariants** | `public.rides` | Trigger `trg_enforce_ride_security_invariants` verifies caller is online driver (`u.is_driver=true AND u.is_online=true`), locks driver reassignment, and validates unidirectional state progression. | **PASS** | **NO** |
| **Order Refunds** | `supabase/functions/refund-order` | Server Deno function verifies client JWT ownership, idempotency against `refunded`, and invokes Razorpay API directly. | **PASS** | **NO** |
| **Frontend Role Trust** | `quickora-web` UI authorization | Frontend contains no vendor/admin dashboards; all sensitive mutations defer to Supabase RLS. | **PASS** | **NO** |
| **Authoritative Cart Totals** | Client service pricing calculation | Subtotals, item unit prices, and coupon deductions are computed client-side prior to order creation; `razorpay-verify` confirms captured payment matches `orders.total`, but raw cart lines are not re-derived from DB before order insert. | **NOT VERIFIED** | **NO (Architectural)** |
| **Coupon Concurrency** | Cart order placement & redemption | In live database, `public.promotions` handles discounts. Concurrency race conditions on usage limits remain unmitigated until atomic transaction RPC is implemented. | **NOT VERIFIED** | **NO (Architectural)** |
