-- ============================================================================
-- QUICKORA — SEC-005 ORDER CANCELLATION IMMUTABILITY & ROLE RECHECK PROPOSAL
-- File: D:\Quickora Delivery\quickora-web\audit\SEC_005_IMMUTABILITY_PROPOSAL.sql
-- Status: PENDING ADMINISTRATOR REVIEW ONLY — DO NOT EXECUTE AUTOMATICALLY
-- Generated: 2026-10-28
-- 
-- PURPOSE:
-- 1. Prevent customers from tampering with financial, payment, ownership, items,
--    or driver assignment fields during legitimate order cancellation.
-- 2. Preserve zero-breakage compatibility with web catalogService.ts and Android 
--    ActiveFoodOrderTracker.tsx (which update status='cancelled', notes, updated_at).
-- 3. Provide an authoritative server-side cancellation RPC (Option C) for 
--    future architectural migration.
-- 4. Hardened defense-in-depth trigger for public.users role-protection (SEC-003).
-- ============================================================================

-- ============================================================================
-- PROPOSAL 1 (DATABASE-ONLY, ZERO APP CODE CHANGE):
-- SEC-005.1: BEFORE UPDATE TRIGGER ON public.orders
-- ============================================================================
-- Rationale:
-- PostgreSQL RLS `WITH CHECK (auth.uid() = user_id AND status = 'cancelled')` 
-- verifies only that the updated row is owned by the user and has status='cancelled'.
-- It does NOT prevent an attacker from modifying `total`, `items`, or `payment_status`
-- in the same PATCH request. This trigger enforces column-level immutability for 
-- customer cancellations without breaking existing application code.
-- ----------------------------------------------------------------------------
BEGIN;

CREATE OR REPLACE FUNCTION public.protect_order_customer_cancellation_invariants()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  -- Execute restrictions ONLY for PostgREST client updates by authenticated/anon callers.
  -- Service role (Edge Functions: refund-order, razorpay-webhook) and direct DBA sessions 
  -- (postgres, supabase_admin) are exempt.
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

      -- Legitimate cancellation fields permitted:
      -- - NEW.status = 'cancelled'
      -- - NEW.notes (cancellation reason appended by catalogService)
      -- - NEW.updated_at (timestamp)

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


-- ============================================================================
-- PROPOSAL 2 (DATABASE-ONLY, DEFENSE-IN-DEPTH ENHANCEMENT):
-- SEC-003.1: HARDENED USER ROLE PROTECTION TRIGGER
-- ============================================================================
-- Rationale:
-- Evaluates session_user, current_user, and request.jwt.claim.role to guarantee:
-- 1. Direct DBA/migration sessions (postgres, supabase_admin) CAN modify roles.
-- 2. Edge Functions using service_role CAN modify roles.
-- 3. Ordinary authenticated customers connecting through PostgREST CANNOT escalate.
-- ----------------------------------------------------------------------------
BEGIN;

CREATE OR REPLACE FUNCTION public.protect_user_roles_and_privileges()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  -- Strict multi-layer context evaluation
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


-- ============================================================================
-- PROPOSAL 3 (SEPARATE ARCHITECTURAL PROPOSAL — REQUIRES APPLICATION CODE):
-- SEC-005.2: ATOMIC SERVER-SIDE CANCELLATION RPC (OPTION C)
-- ============================================================================
-- Rationale:
-- If the platform decides in a future sprint to revoke direct client UPDATE on 
-- public.orders completely, this atomic SECURITY DEFINER RPC will handle customer 
-- cancellation cleanly.
-- NOTE: Adopting this requires updating catalogService.ts and ActiveFoodOrderTracker.tsx
-- to call supabase.rpc('cancel_customer_order', { p_order_id, p_reason }).
-- ----------------------------------------------------------------------------
-- CREATE OR REPLACE FUNCTION public.cancel_customer_order(
--   p_order_id UUID,
--   p_reason TEXT DEFAULT 'Cancelled by customer'
-- )
-- RETURNS JSONB
-- LANGUAGE plpgsql
-- SECURITY DEFINER
-- SET search_path = public
-- AS $$
-- DECLARE
--   v_order RECORD;
--   v_updated_notes TEXT;
-- BEGIN
--   -- 1. Row-level lock to prevent concurrent state transitions
--   SELECT * INTO v_order
--   FROM public.orders
--   WHERE id = p_order_id
--   FOR UPDATE;
-- 
--   IF NOT FOUND THEN
--     RETURN jsonb_build_object('success', false, 'error', 'Order not found');
--   END IF;
-- 
--   -- 2. Authorization verification
--   IF (v_order.user_id != auth.uid()) THEN
--     RETURN jsonb_build_object('success', false, 'error', 'Unauthorized: You do not own this order');
--   END IF;
-- 
--   -- 3. Status invariant verification
--   IF (v_order.status NOT IN ('pending', 'confirmed')) THEN
--     RETURN jsonb_build_object('success', false, 'error', 'Cannot cancel order that is already ' || v_order.status);
--   END IF;
-- 
--   -- 4. Append cancellation note while preserving existing notes
--   v_updated_notes := CASE 
--     WHEN v_order.notes IS NOT NULL AND v_order.notes != '' 
--       THEN v_order.notes || ' | Cancel Reason: ' || COALESCE(p_reason, 'Cancelled by customer')
--     ELSE 'Cancel Reason: ' || COALESCE(p_reason, 'Cancelled by customer')
--   END;
-- 
--   -- 5. Atomic update strictly modifying status, notes, updated_at
--   UPDATE public.orders
--   SET status = 'cancelled',
--       notes = v_updated_notes,
--       updated_at = now()
--   WHERE id = p_order_id;
-- 
--   RETURN jsonb_build_object(
--     'success', true,
--     'order_id', p_order_id,
--     'status', 'cancelled'
--   );
-- END;
-- $$;
-- 
-- REVOKE EXECUTE ON FUNCTION public.cancel_customer_order(UUID, TEXT) FROM PUBLIC, anon;
-- GRANT EXECUTE ON FUNCTION public.cancel_customer_order(UUID, TEXT) TO authenticated, service_role;


-- ============================================================================
-- PROPOSAL 4 (SAFE ROLLBACK PROCEDURES — PURGED OF INSECURE POLICIES)
-- ============================================================================
-- ----------------------------------------------------------------------------
-- ROLLBACK 5.1: Remove Order Customer Cancellation Trigger
-- ----------------------------------------------------------------------------
-- BEGIN;
-- DROP TRIGGER IF EXISTS trg_protect_order_customer_cancellation ON public.orders;
-- DROP FUNCTION IF EXISTS public.protect_order_customer_cancellation_invariants();
-- NOTIFY pgrst, 'reload schema';
-- COMMIT;

-- ----------------------------------------------------------------------------
-- ROLLBACK 3.1: Revert User Role Protection Trigger to Baseline
-- ----------------------------------------------------------------------------
-- BEGIN;
-- DROP TRIGGER IF EXISTS trg_protect_user_roles ON public.users;
-- DROP FUNCTION IF EXISTS public.protect_user_roles_and_privileges();
-- NOTIFY pgrst, 'reload schema';
-- COMMIT;
