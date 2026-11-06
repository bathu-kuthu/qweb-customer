# QUICKORA — TARGETED FINAL SECURITY REVIEW (SEC-005 & ROLE INVARIANTS)

> **FORENSIC AUDIT RECORD**: This document records the targeted security review of `MASTER_SQL_REMEDIATION_REVISED.sql`, focusing specifically on column immutability under `SEC-005`, role protection reliability under `SEC-003`, and the three previously identified unresolved architectural findings. Zero SQL has been executed. All proposed remediations remain **PENDING ADMINISTRATOR REVIEW**.

---

## 1. Vulnerability Verification: Customer Column Tampering Under SEC-005

### 1.1 The Vulnerability
In `MASTER_SQL_REMEDIATION_REVISED.sql`, the proposed `SEC-005` RLS policy is defined as:
```sql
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
```

### 1.2 Mathematical & Engine Proof of Non-Immutability
In PostgreSQL Row Level Security:
1. The `USING` clause evaluates against the row **before** update (`OLD`). For an existing order owned by the customer with status `'pending'`, `OLD.user_id = auth.uid()` and `OLD.status IN ('pending', 'confirmed')` evaluate to `TRUE`.
2. The `WITH CHECK` clause evaluates against the row **after** update (`NEW`). The clause only checks two conditions:
   - `NEW.user_id = auth.uid()`
   - `NEW.status = 'cancelled'`
3. **CRITICAL DEFECT**: `WITH CHECK` does **not** compare any other columns between `OLD` and `NEW`.
4. If an authenticated customer sends a single HTTP PATCH request via PostgREST:
   ```http
   PATCH /rest/v1/orders?id=eq.b8e4f5a1-1234-4567-89ab-cdef01234567
   Authorization: Bearer <Customer_Token>
   Content-Type: application/json

   {
     "status": "cancelled",
     "total": 999999.00,
     "subtotal": 999999.00,
     "delivery_fee": 0,
     "items": [],
     "payment_status": "refunded",
     "driver_id": "00000000-0000-0000-0000-000000000000"
   }
   ```
   PostgreSQL RLS tests the resulting `NEW` row:
   - Is `NEW.user_id = auth.uid()`? Yes (unchanged).
   - Is `NEW.status = 'cancelled'`? Yes.
   - **Result**: PostgreSQL accepts the update with `HTTP 200 / 204`! The order's `total` is now ₹999,999.00!

### 1.3 Downstream Financial Exploitation Vector
In `Quickora/supabase/functions/refund-order/index.ts` lines 61–115:
```typescript
const { data: order } = await supabaseService.from('orders').select('*').eq('id', orderId).single();
// ...
const refundAmountInPaise = Math.round(Number(order.total) * 100);
// ...
await fetch(`https://api.razorpay.com/v1/payments/${paymentId}/refund`, {
  method: 'POST',
  body: JSON.stringify({ amount: refundAmountInPaise, ... })
});
```
Because `refund-order` queries `order.total` directly from `public.orders`, an attacker who paid ₹50 for a food order could tamper with `total` during cancellation and trigger an automated ₹999,999.00 refund against the platform's Razorpay account.

**Conclusion**: An RLS `WITH CHECK (status = 'cancelled')` policy **does not make other columns immutable**. A separate enforcement mechanism is mandatory.

---

## 2. Comparison & Trade-Offs of Candidate Solutions

To prevent customer column tampering while preserving legitimate customer cancellation ([catalogService.ts:L920](file:///d:/Quickora%20Delivery/quickora-web/src/services/catalogService.ts#L920) updates `status: 'cancelled'`, `notes`, `updated_at`), three approaches were evaluated:

| Criterion | Option A: Column-Level UPDATE Grants | Option B: BEFORE UPDATE Trigger Guard (`trg_protect_order_customer_cancellation`) | Option C: Server-Side Cancellation RPC (`cancel_customer_order`) |
| :--- | :--- | :--- | :--- |
| **Mechanism** | `REVOKE UPDATE ON public.orders FROM authenticated; GRANT UPDATE (status, notes, updated_at) ON public.orders TO authenticated;` | `BEFORE UPDATE ON public.orders` trigger that checks `OLD.user_id = auth.uid()` and raises an exception if immutable fields differ. | Dedicated `SECURITY DEFINER` RPC; revokes client UPDATE on `public.orders` entirely from customers. |
| **Application Changes Required?** | **None** (if clients only send granted columns). | **Zero Changes**. Client code in Web and Android remains completely untouched. | **Breaking Change**. Requires rewriting `catalogService.ts` and `ActiveFoodOrderTracker.tsx` to invoke `supabase.rpc()`. |
| **Vendor Impact** | **HIGH RISK**. In Supabase, vendors connect as `authenticated`. Restricting column grants table-wide restricts vendors from updating vendor-specific fields. | **Zero Risk**. Trigger checks `OLD.user_id = auth.uid()`. Vendor updates (`store_id = owned_store_id`) are exempt. | **Zero Risk**. Vendors retain their RLS policy `"Vendors update orders"`. |
| **Service Role / DBA Impact** | None (`service_role` and `postgres` bypass grants). | None. Trigger checks `session_user` and `current_setting`. | None. |
| **Granularity & Error Messaging** | Emits generic Postgres `42501 permission denied`. | Emits precise, descriptive exception messages (`Order financial attributes cannot be modified`). | Emits structured JSON error responses (`{ success: false, error: '...' }`). |
| **Atomicity & Concurrency** | Standard RLS row locking. | Standard RLS row locking. | Explicit `SELECT ... FOR UPDATE` row locking. |
| **Recommendation** | **Rejected** due to vendor role collision. | **RECOMMENDED (Immediate Database-Only Fix)**. | **RECOMMENDED (Long-Term Architecture Goal)**. |

### Proposed Database-Only Fix (Option B)
The trigger in [`SEC_005_IMMUTABILITY_PROPOSAL.sql`](file:///d:/Quickora%20Delivery/quickora-web/audit/SEC_005_IMMUTABILITY_PROPOSAL.sql) enforces:
- If `OLD.user_id = auth.uid()` (customer update):
  - Financial fields (`total`, `subtotal`, `delivery_fee`) must NOT change.
  - Ownership & structural fields (`items`, `store_id`, `store_type`, `user_id`, `driver_id`) must NOT change.
  - Payment fields (`payment_method`, `payment_status`) must NOT change.
  - `status` may ONLY change to `'cancelled'`, and only from `'pending'` or `'confirmed'`.
  - Modification of `notes` (cancellation reason) and `updated_at` (timestamp) is explicitly permitted.

---

## 3. Recheck of SEC-003: Trigger Reliability & Session Role Assumptions

### 3.1 Context Analysis
PostgreSQL exposes several variables reflecting the execution session:
1. `session_user`: The user of the physical database connection.
   - For PostgREST connections: Always `'authenticator'`.
   - For Supabase Studio SQL Editor / direct psql: Always `'postgres'` or `'supabase_admin'`.
2. `current_user`: The active role after `SET ROLE`.
   - For PostgREST `authenticated` clients: `'authenticated'`.
   - For PostgREST `service_role` clients: `'service_role'`.
   - For direct DBA connections: `'postgres'` or `'supabase_admin'`.
3. `request.jwt.claim.role`: PostgREST configuration setting set exclusively from the cryptographically validated JWT signature.
   - For customers: `'authenticated'`.
   - For service-role: `'service_role'`.
   - For direct DBA / psql: `NULL`.

### 3.2 Evaluation of the Multi-Layer Security Guard
In `SEC_005_IMMUTABILITY_PROPOSAL.sql`, the condition is hardened to:
```sql
IF (session_user NOT IN ('postgres', 'supabase_admin')
    AND current_user NOT IN ('postgres', 'supabase_admin', 'service_role')
    AND COALESCE(current_setting('request.jwt.claim.role', true), '') != 'service_role') THEN
```

| Execution Persona | `session_user` | `current_user` | `request.jwt.claim.role` | Trigger Outcome |
| :--- | :--- | :--- | :--- | :--- |
| **Normal Customer (PostgREST)** | `'authenticator'` | `'authenticated'` | `'authenticated'` | **Protected**. Role flags reverted to `OLD.*`. Escalation blocked. |
| **Anonymous User (PostgREST)** | `'authenticator'` | `'anon'` | `'anon'` | **Protected**. Role flags reverted to `OLD.*`. Escalation blocked. |
| **Edge Function (`service_role`)** | `'authenticator'` | `'service_role'` | `'service_role'` | **Permitted**. Backend can provision roles, drivers, stores. |
| **DBA / SQL Editor Session** | `'postgres'` | `'postgres'` | `NULL` | **Permitted**. Direct administrative maintenance succeeds. |

This multi-layer evaluation eliminates unverified assumptions and ensures DBAs can manage users while customers cannot escalate privileges.

---

## 4. Review of the Three Unresolved Findings

### 4.1 QPartner Driver Direct Order-Status Updates
- **Finding**: In `QPartner/services/food-driver.service.ts` line 165, the driver app executes:
  ```typescript
  supabase.from('orders').update({ status: nextStatus, updated_at: ... }).eq('id', orderId).eq('driver_id', driverId)
  ```
- **Existing RLS Defect**: `strict_rls_setup.sql` defines only `"Users can update own orders"` (`user_id = auth.uid()`) and `"Vendors update orders"` (`store_id = owned_store_id`). There is **no driver update policy**.
- **Impact**: When a driver attempts to mark an order `'out_for_delivery'` or `'delivered'` via client PostgREST, PostgreSQL RLS silently updates 0 rows.
- **Why Tests Passed Previously**: Test suites used service-role tokens or simulated backend workers.
- **Resolution Classification**:
  - *Database-only Fix*: Add policy `"Drivers update assigned orders"` `ON public.orders FOR UPDATE TO authenticated USING (auth.uid() = driver_id) WITH CHECK (auth.uid() = driver_id AND status IN ('picked_up', 'out_for_delivery', 'delivered'))`.
  - *Architectural Fix*: Migrate driver transitions to an atomic RPC `update_food_delivery_status(p_order_id, p_status)`.

### 4.2 Client-Side Cart & Price Calculation
- **Finding**: [catalogService.ts:L712](file:///d:/Quickora%20Delivery/quickora-web/src/services/catalogService.ts#L712) constructs order rows directly from React cart state (`items`, `subtotal`, `delivery_fee`, `total`) and performs `supabase.from('orders').insert([orderData])`.
- **Existing Defect**: An adversary can intercept the `POST /rest/v1/orders` network request and alter item unit prices from ₹500 to ₹1. `razorpay-create-order` and `razorpay-verify` verify that the captured payment matches `orders.total`, but never re-derive item prices from `public.catalog_items`.
- **Resolution Classification**: **APPLICATION / BACKEND ARCHITECTURE CHANGE**. RLS cannot inspect arbitrary JSONB arrays to recompute mathematical sums against another table. Requires an authoritative checkout Edge Function or RPC `checkout_order()`.

### 4.3 Coupon / Offer Redemption Concurrency
- **Finding**: Live discounts use `public.promotions` and `public.offer_redemptions`. Limit checks (`redemption_count < max_redemptions`) are performed client-side prior to order insertion.
- **Existing Defect**: Concurrent checkout requests at the same millisecond read the same usage count, allowing redemption limits to be exceeded.
- **Resolution Classification**: **BACKEND RPC TRANSACTION CHANGE**. Requires `SELECT ... FOR UPDATE` locking inside an atomic redemption function.

---

## 5. Separation of Database-Only Fixes vs Application/RPC Changes

```
┌────────────────────────────────────────────────────────────────────────────┐
│                          DATABASE-ONLY REMEDIATIONS                        │
│             (Safe to Apply Upon Review — Zero App Code Changes)            │
├────────────────────────────────────────────────────────────────────────────┤
│ • SEC-001: public.users self-update RLS (UUID match)                       │
│ • SEC-002: public.promotions vendor RLS + purge legacy test policies       │
│ • SEC-003: Multi-layer user role escalation trigger                        │
│ • SEC-004: public.reviews ride participation check                         │
│ • SEC-005.1: Customer cancellation BEFORE UPDATE trigger (Option B)       │
│ • SEC-006: Revoke execution on admin_toggle_surge & admin_update_fee_config│
│ • SEC-007: public.notifications personal scope RLS                         │
│ • SEC-008: storage.objects avatars flat-name prefix check                  │
└────────────────────────────────────────────────────────────────────────────┘
                                     │
                                     ▼
┌────────────────────────────────────────────────────────────────────────────┐
│                    SEPARATE APPLICATION & RPC PROPOSALS                    │
│            (Requires Coordinated App & Edge Function Deployments)          │
├────────────────────────────────────────────────────────────────────────────┤
│ • SEC-005.2: cancel_customer_order RPC (Option C)                          │
│ • Driver Lifecycle: update_food_delivery_status RPC                        │
│ • Authoritative Checkout: checkout_order Edge Function (server pricing)    │
│ • Concurrency: redeem_promotion_atomic RPC (FOR UPDATE row locking)        │
└────────────────────────────────────────────────────────────────────────────┘
```

---

## 6. Minimal Reproducible Verification Plans

### Test 1: SEC-005 Column Tampering & Legitimate Cancellation
```bash
# 1. Attempt unauthorized column tampering during cancellation
curl -X PATCH "https://<supabase-url>/rest/v1/orders?id=eq.<order-id>" \
  -H "Authorization: Bearer <Customer_JWT>" \
  -H "apikey: <anon-key>" \
  -H "Content-Type: application/json" \
  -d '{"status":"cancelled","total":999999.00,"notes":"tamper"}'
# EXPECTED OUTCOME: HTTP 400 Bad Request / 500 Exception
# "Security Violation: Order financial attributes (total, subtotal, delivery_fee) cannot be modified by customer"

# 2. Legitimate cancellation (status, notes, updated_at)
curl -X PATCH "https://<supabase-url>/rest/v1/orders?id=eq.<order-id>" \
  -H "Authorization: Bearer <Customer_JWT>" \
  -H "apikey: <anon-key>" \
  -H "Content-Type: application/json" \
  -d '{"status":"cancelled","notes":"Cancel Reason: Customer request","updated_at":"2026-10-28T20:30:00Z"}'
# EXPECTED OUTCOME: HTTP 200 OK / 204 No Content (1 row modified)
```

### Test 2: SEC-003 Customer Role Escalation vs DBA Update
```bash
# 1. Customer attempts self-escalation via PostgREST
curl -X PATCH "https://<supabase-url>/rest/v1/users?id=eq.<customer-id>" \
  -H "Authorization: Bearer <Customer_JWT>" \
  -H "apikey: <anon-key>" \
  -H "Content-Type: application/json" \
  -d '{"is_driver":true,"is_vendor":true,"owned_store_id":"<target-store-id>"}'
# EXPECTED OUTCOME: HTTP 200 OK, but returned record retains is_driver=false, is_vendor=false, owned_store_id=null.

# 2. DBA updates user in SQL Editor (session_user = 'postgres')
# SQL: UPDATE public.users SET is_vendor = true WHERE id = '<customer-id>';
# EXPECTED OUTCOME: 1 row modified; is_vendor is updated to true.
```

### Test 3: SEC-008 Avatar Flat-Filename Update
```bash
# 1. Customer overwrites own avatar matching prefix "${user.id}-"
curl -X PUT "https://<supabase-url>/storage/v1/object/avatars/<user-id>-1793175000000.jpg" \
  -H "Authorization: Bearer <Customer_JWT>" \
  -H "apikey: <anon-key>" \
  -H "Content-Type: image/jpeg" \
  --data-binary "@test.jpg"
# EXPECTED OUTCOME: HTTP 200 OK

# 2. Customer attempts to overwrite another user's avatar
curl -X PUT "https://<supabase-url>/storage/v1/object/avatars/<victim-id>-1793175000000.jpg" \
  -H "Authorization: Bearer <Customer_JWT>" \
  -H "apikey: <anon-key>" \
  -H "Content-Type: image/jpeg" \
  --data-binary "@test.jpg"
# EXPECTED OUTCOME: HTTP 403 Forbidden / 404 Not Found (RLS violation)
```

---

## 7. Final Verdict & Production Readiness Assessment

### **VERDICT: READY FOR HUMAN ADMINISTRATOR REVIEW**

### Production Deployment Risk Evaluation
1. **Can the revised database remediations be applied?**
   **YES**. The database-only bundle (`SEC-001` through `SEC-008`, augmented with `SEC-005.1` and `SEC-003.1` in [`SEC_005_IMMUTABILITY_PROPOSAL.sql`](file:///d:/Quickora%20Delivery/quickora-web/audit/SEC_005_IMMUTABILITY_PROPOSAL.sql)) is non-breaking, eliminates critical privilege escalation and column tampering vectors, preserves normal customer profile updates, preserves cancellation flows in `catalogService.ts`, and retains safe rollbacks.
2. **Do any unresolved items block production deployment?**
   - **Production Blocker (Low Risk if Food Module Incomplete)**: In QPartner, driver direct status updates (`food-driver.service.ts:L165`) will fail unless the missing driver policy is added before QPartner drivers accept live deliveries.
   - **Pre-Scale Architectural Vulnerability**: Client-side cart item price calculation and coupon concurrency do not cause server crashes, but represent financial manipulation risks under adversarial conditions. They should be scheduled for the immediate next sprint (Phase 12: Authoritative Server Checkout).
3. **Execution Safety**:
   Zero SQL has been executed. No schema has been altered. All scripts await human administrator execution.
