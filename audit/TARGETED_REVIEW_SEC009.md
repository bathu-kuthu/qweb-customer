# QUICKORA — TARGETED FORENSIC REVIEW: SEC-009 DRIVER STATUS INVARIANTS

> **AUDIT RECORD**: This document records the targeted code review of `SEC-009` (driver order status progression) in `FINAL_CONSOLIDATED_REMEDIATION.sql`. Zero SQL has been executed. No application source code was modified. The proposal in [`SEC_009_DRIVER_TRANSITION_CORRECTION.sql`](file:///d:/Quickora%20Delivery/quickora-web/audit/SEC_009_DRIVER_TRANSITION_CORRECTION.sql) is held **PENDING ADMINISTRATOR REVIEW**.

---

## 1. Actual Food & Grocery Driver Status Transition Matrix

A forensic audit of `QPartner` source code ([`food-driver.service.ts`](file:///D:/Quickora%20Delivery/QPartner/services/food-driver.service.ts), [`grocery-driver.service.ts`](file:///D:/Quickora%20Delivery/QPartner/services/grocery-driver.service.ts), [`active-food/[id].tsx`](file:///D:/Quickora%20Delivery/QPartner/app/active-food/%5Bid%5D.tsx), and [`active-grocery/[id].tsx`](file:///D:/Quickora%20Delivery/QPartner/app/active-grocery/%5Bid%5D.tsx)) establishes the following exact transition matrix:

| Current Status (`OLD`) | Triggering Actor / Client Method | Requested Next Status (`NEW`) | Expected Result | Business Flow Purpose |
| :--- | :--- | :--- | :---: | :--- |
| `pending` | Driver App | `out_for_delivery` or `delivered` | **REJECTED (DENIED)** | Order not yet accepted or assigned to driver. |
| `confirmed` | Driver App | `out_for_delivery` or `delivered` | **REJECTED (DENIED)** | Order not yet in kitchen preparation. |
| `preparing` | Driver App (`claim_food_order` RPC fallback) | `out_for_delivery` | **PERMITTED** | Direct assignment fallback if RPC not deployed. |
| `delivery_partner_assigned` | Driver App (`handlePickupFood`) | `out_for_delivery` | **PERMITTED** | Driver picks up package from merchant. |
| `ready_for_pickup` | Driver App (`handlePickupFood`) | `out_for_delivery` | **PERMITTED** | Driver confirms package handover from store. |
| `picked_up` | Driver App (`handlePickupFood`) | `out_for_delivery` | **PERMITTED** | Transition from pickup confirmation to active transit. |
| `preparing` | Rogue Driver | `delivered` | **ILLEGAL JUMP (MUST BE BLOCKED)** | Driver cannot deliver food before leaving restaurant. |
| `ready_for_pickup` | Rogue Driver | `delivered` | **ILLEGAL JUMP (MUST BE BLOCKED)** | Driver cannot deliver without setting `out_for_delivery`. |
| `out_for_delivery` | Driver App (`completeDelivery`) | `delivered` | **PERMITTED** | Customer handover complete. Triggers driver earnings. |
| `delivered` | Driver App | Any status | **REJECTED (TERMINAL)** | Terminal status; no backward or duplicate transitions. |

---

## 2. Vulnerability Analysis: The Forward Jump Defect

### 2.1 The Single Combined Driver Policy Defect
In `FINAL_CONSOLIDATED_REMEDIATION.sql` lines 426–441, the proposed policy was:
```sql
CREATE POLICY "Drivers update assigned orders"
  ON public.orders FOR UPDATE TO authenticated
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
```
- When an order is currently `'ready_for_pickup'` (or `'preparing'`), `USING` evaluates to `TRUE`.
- If a rogue driver submits `{ "status": "delivered" }`, `WITH CHECK` evaluates to `TRUE` (because `'delivered'` is in the list).
- **Result**: The RLS policy alone **permits invalid jumps directly to `delivered`** without ever entering `'out_for_delivery'`.

---

## 3. Trigger Verification: `trg_validate_order_status_transition`

In [`021_food_production_hardening.sql:L103-161`](file:///D:/Quickora%20Delivery/Quickora/migrations/021_food_production_hardening.sql#L103), the trigger function `validate_order_status_transition()` is defined as:
```sql
CREATE OR REPLACE FUNCTION validate_order_status_transition()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_old_rank INTEGER;
  v_new_rank INTEGER;
BEGIN
  -- pending(1) -> confirmed(2) -> preparing(3) -> delivery_partner_assigned(4) 
  -- -> ready_for_pickup(5) -> picked_up(6) -> out_for_delivery(7) -> delivered(8)
  IF NEW.status = OLD.status THEN
    RETURN NEW;
  END IF;

  -- ... (cancellation check omitted) ...

  v_old_rank := CASE OLD.status ... END;
  v_new_rank := CASE NEW.status ... END;

  IF v_old_rank > 0 AND v_new_rank > 0 AND v_new_rank < v_old_rank THEN
    RAISE EXCEPTION 'Illegal backward order status transition from % to %', OLD.status, NEW.status;
  END IF;

  RETURN NEW;
END;
$$;
```

### The Inspection Finding
- The trigger only tests: `IF v_new_rank < v_old_rank THEN RAISE EXCEPTION 'Illegal backward...'`.
- For `preparing` (rank 3) $\rightarrow$ `delivered` (rank 8): `8 < 3` is **FALSE**.
- For `ready_for_pickup` (rank 5) $\rightarrow$ `delivered` (rank 8): `8 < 5` is **FALSE**.
- **Conclusion**: The existing trigger **does NOT block forward status jumps**. It only prevents backward transitions. Relying on this trigger to prevent skipping required steps is invalid.

---

## 4. The Corrective Proposal: Granular Step-by-Step RLS Policies

To enforce transition integrity at the database layer without requiring client application code changes, we split the driver permissions into two distinct policies in [`SEC_009_DRIVER_TRANSITION_CORRECTION.sql`](file:///d:/Quickora%20Delivery/quickora-web/audit/SEC_009_DRIVER_TRANSITION_CORRECTION.sql):

```sql
-- 1. Step 1: Driver pickup confirmation (transitions to out_for_delivery)
CREATE POLICY "Drivers mark order out for delivery"
  ON public.orders FOR UPDATE TO authenticated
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
  ON public.orders FOR UPDATE TO authenticated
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
```

### Mathematical Proof of Enforcement
1. **Scenario: Order is `ready_for_pickup`, Driver sends `{ status: 'out_for_delivery' }`**:
   - Policy 1 `USING`: Matches `ready_for_pickup`. Policy 1 `WITH CHECK`: Matches `out_for_delivery`.
   - **ALLOWED**.
2. **Scenario: Order is `ready_for_pickup`, Driver sends `{ status: 'delivered' }` (Illegal Jump)**:
   - Policy 1 `WITH CHECK`: Fails (expects `out_for_delivery`).
   - Policy 2 `USING`: Fails (expects `OLD.status = 'out_for_delivery'`, but order is `ready_for_pickup`).
   - **BLOCKED** (0 rows modified / RLS violation).
3. **Scenario: Order is `out_for_delivery`, Driver sends `{ status: 'delivered' }`**:
   - Policy 2 `USING`: Matches `out_for_delivery`. Policy 2 `WITH CHECK`: Matches `delivered`.
   - **ALLOWED**.

---

## 5. Staging Test Plan Review & Corrections

The staging test suite from `FINAL_CONSOLIDATED_CHANGELOG.md` Section 4.2 has been expanded and clarified:

| Test Case | Initial Status | Actor Token | Request Payload | Expected Result | Supported By |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **T12: Pickup Confirmation** | `ready_for_pickup` | `test_driver` | `PATCH {"status":"out_for_delivery"}` | **1 row modified** (`200 OK`). Status becomes `out_for_delivery`. | Policy `"Drivers mark order out for delivery"` |
| **T13: Invalid Jump Attempt** | `ready_for_pickup` | `test_driver` | `PATCH {"status":"delivered"}` | **0 rows modified** (`200 OK` / `204`). Jump blocked. | Policy 1 fails `WITH CHECK`; Policy 2 fails `USING`. |
| **T14: Delivery Handover** | `out_for_delivery` | `test_driver` | `PATCH {"status":"delivered"}` | **1 row modified** (`200 OK`). Status becomes `delivered`. | Policy `"Drivers mark order delivered"` |
| **T15: Unassigned Driver Tamper** | `out_for_delivery` | `other_driver` | `PATCH {"status":"delivered"}` | **0 rows modified**. Non-assigned driver blocked. | `driver_id = auth.uid()` evaluates to `false`. |

---

## 6. Staging Environment & Execution Status

### 6.1 Staging Project Availability
A forensic review of the repository environment configurations ([`quickora-web/.env`](file:///d:/Quickora%20Delivery/quickora-web/.env), [`Quickora/.env`](file:///D:/Quickora%20Delivery/Quickora/.env), and [`QPartner/services/supabase.ts`](file:///D:/Quickora%20Delivery/QPartner/services/supabase.ts)) confirms:
- **No separate, non-production Supabase staging project exists in this workspace**.
- All projects currently point directly to the primary live instance (`https://zoatdppograoxpgifhbl.supabase.co`).

### 6.2 Strict Safety Directives
1. **DO NOT EXECUTE SQL ON THE PRIMARY DATABASE**:
   Because no isolated staging project is currently provisioned, executing these migration bundles would directly impact the live environment.
2. **Prerequisite for Controlled Testing**:
   An administrator must provision a genuinely separate Supabase staging project (or a local Supabase CLI instance via `supabase start`) before applying and validating these scripts.
3. **Status**:
   All audit files and proposal bundles ([`FINAL_CONSOLIDATED_REMEDIATION.sql`](file:///d:/Quickora%20Delivery/quickora-web/audit/FINAL_CONSOLIDATED_REMEDIATION.sql) and [`SEC_009_DRIVER_TRANSITION_CORRECTION.sql`](file:///d:/Quickora%20Delivery/quickora-web/audit/SEC_009_DRIVER_TRANSITION_CORRECTION.sql)) remain strictly **PENDING ADMINISTRATOR REVIEW**. Zero live writes or SQL executions have occurred.
