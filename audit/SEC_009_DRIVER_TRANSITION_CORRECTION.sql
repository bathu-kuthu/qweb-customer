-- ============================================================================
-- QUICKORA — SEC-009 DRIVER STATUS TRANSITION INTEGRITY CORRECTION
-- File: D:\Quickora Delivery\quickora-web\audit\SEC_009_DRIVER_TRANSITION_CORRECTION.sql
-- Status: PENDING ADMINISTRATOR REVIEW ONLY — DO NOT EXECUTE AUTOMATICALLY
-- Generated: 2026-10-28
-- 
-- PURPOSE:
-- Enforce step-by-step driver status progression for food and grocery delivery:
-- 1. Step 1: Assigned driver may only transition from ('delivery_partner_assigned',
--    'ready_for_pickup', 'picked_up') to 'out_for_delivery'.
-- 2. Step 2: Assigned driver may only transition from 'out_for_delivery' to 'delivered'.
-- 3. Invalid jumps (e.g., preparing -> delivered or ready_for_pickup -> delivered) 
--    are strictly blocked at the RLS policy layer.
-- ============================================================================

BEGIN;

ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;

-- Drop single combined driver policy if previously defined
DROP POLICY IF EXISTS "Drivers update assigned orders" ON public.orders;
DROP POLICY IF EXISTS "Drivers mark order out for delivery" ON public.orders;
DROP POLICY IF EXISTS "Drivers mark order delivered" ON public.orders;

-- 1. Step 1: Driver pickup confirmation (transitions to out_for_delivery)
CREATE POLICY "Drivers mark order out for delivery"
  ON public.orders
  FOR UPDATE
  TO authenticated
  USING (
    driver_id IS NOT NULL 
    AND driver_id = auth.uid()
    AND (SELECT is_driver FROM public.users WHERE id = auth.uid()) = true
    AND status IN ('delivery_partner_assigned', 'ready_for_pickup', 'picked_up')
  )
  WITH CHECK (
    driver_id IS NOT NULL 
    AND driver_id = auth.uid()
    AND (SELECT is_driver FROM public.users WHERE id = auth.uid()) = true
    AND status = 'out_for_delivery'
  );

-- 2. Step 2: Driver customer handover (transitions to delivered)
CREATE POLICY "Drivers mark order delivered"
  ON public.orders
  FOR UPDATE
  TO authenticated
  USING (
    driver_id IS NOT NULL 
    AND driver_id = auth.uid()
    AND (SELECT is_driver FROM public.users WHERE id = auth.uid()) = true
    AND status = 'out_for_delivery'
  )
  WITH CHECK (
    driver_id IS NOT NULL 
    AND driver_id = auth.uid()
    AND (SELECT is_driver FROM public.users WHERE id = auth.uid()) = true
    AND status = 'delivered'
  );

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ----------------------------------------------------------------------------
-- ROLLBACK SPECIFICATION:
-- ----------------------------------------------------------------------------
-- BEGIN;
-- DROP POLICY IF EXISTS "Drivers mark order out for delivery" ON public.orders;
-- DROP POLICY IF EXISTS "Drivers mark order delivered" ON public.orders;
-- NOTIFY pgrst, 'reload schema';
-- COMMIT;
