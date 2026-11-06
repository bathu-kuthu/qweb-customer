# QUICKORA — STAGE 10 SCHEMA ASSUMPTIONS & CATALOG PREREQUISITES
## Evidential Boundary, Version Dependencies & Administrator Review Register

> **DOCUMENT STATUS**: STAGE 10 EVIDENCE REGISTER (CORRECTED)  
> **PURPOSE**: Explicitly document verified repository facts versus unverified production assumptions, catalog probe dependencies, and PostgreSQL version requirements.

---

## 1. Verified Repository Evidence vs. Unverified Production Assumptions

| Component | Verified Repository Evidence | Unverified Production Assumption | Verification Query |
| :--- | :--- | :--- | :---: |
| **`public.users` Schema** | DDL defines `id UUID PRIMARY KEY`, `auth_id UUID REFERENCES auth.users(id)`, `is_driver`, `is_vendor`, `rider_status`, `owned_store_id`. | It is assumed that live production has the exact same columns and that `auth_id` has no unique constraint. | **Check 1A, 1C, 3** |
| **`public.users` RLS** | Dashboard screenshot proved `"users_update"` with `USING (true)`. Migrations show historical permissive policies. | It is assumed that table-level `UPDATE` is granted to `authenticated` and no column-level `REVOKE` is active. | **Check 1A, 1B, 1D** |
| **Identity Mapping** | Client source ([`AuthContext.tsx`](file:///d:/Quickora%20Delivery/quickora-web/src/context/AuthContext.tsx)) queries `.eq('id', authId)`. | The exact count of `auth_id IS NULL`, decoupled IDs (`id != auth_id`), and duplicate `auth_id` groups on production is unknown. | **Check 4** |
| **Administrative RPCs** | Migration files define `admin_set_app_update_control`, `admin_toggle_surge` (overloads), and `admin_update_fee_config` with public grants. | It is assumed that migration history reflects live `proacl` and that routines remain callable via PostgREST. | **Check 2** |
| **`public.driver_earnings`** | CLI `table-stats` confirmed table exists (31 write tuples). CLI `index-stats` reported scans only on `driver_earnings_pkey`. | Index usage statistics do not constitute a complete index catalog inventory. The absence of other indexes on `driver_earnings` remains unverified until Check 3 inspects `pg_index`. | **Check 3, 5** |
| **`public.orders` Razorpay Tracking Columns** | [`razorpay_migration.sql:18-21`](file:///d:/Quickora%20Delivery/Quickora/razorpay_migration.sql#L18) defines `razorpay_order_id TEXT UNIQUE`, `razorpay_payment_id TEXT UNIQUE`, `razorpay_signature TEXT`. | **UNVERIFIED PRODUCTION DEPENDENCY**: Check 6 directly filters on `orders.razorpay_order_id` and `orders.razorpay_payment_id`. If absent from the live schema, Check 6 will fail with error `42703 (undefined_column)`. | **Check 1A, 6** |
| **`public.order_payments` Schema** | [`unified_schema_migration.sql:113-122`](file:///d:/Quickora%20Delivery/Quickora/unified_schema_migration.sql#L113) defines `order_id UUID NOT NULL REFERENCES public.orders(id)` (line 115), `amount NUMERIC NOT NULL` (line 117), `status TEXT NOT NULL DEFAULT 'completed'` (line 120). [`razorpay_migration.sql:24-25`](file:///d:/Quickora%20Delivery/Quickora/razorpay_migration.sql#L24) adds `razorpay_payment_id TEXT UNIQUE`. | **UNVERIFIED PRODUCTION DEPENDENCY**: Check 1C and Check 6 depend on `order_payments.order_id`, `amount`, `status`, and `razorpay_payment_id`. Production presence remains unverified until live schema inspection. | **Check 1A, 1C, 6** |
| **Refunds & Settlements** | Reviewed repository implementation ([`refund-order/index.ts`](file:///D:/Quickora%20Delivery/Quickora/supabase/functions/refund-order/index.ts)) updates `orders.payment_status = 'refunded'` and writes to `orders.notes`. | In the reviewed repository implementation, no dedicated refund transaction ledger was identified. Live production refund tracking remains unverified. Internal payment records alone do not establish gateway capture, refund completion, or settlement. | **Check 6** |
| **`wallet_balance` Column** | Completely absent from all schema migrations and source code. | **CONFIRMED FALSE POSITIVE**. Must not be referenced or assumed. | N/A |

---

## 2. Detailed Column Dependency Maps (Check 1C & Check 6)

### A. Check 1C Probed Column Privileges (`has_column_privilege`)

Check 1C evaluates specific column privileges via `has_column_privilege()`. The following table maps each probed column against its verified repository migration source and documents the associated production assumption:

| Relation | Column Probed in Check 1C | Migration Source of Truth | Verification Status / Production Risk |
| :--- | :--- | :--- | :--- |
| `public.users` | `is_driver` | `migrations/001_initial_schema.sql` | Verified in repo. Assumed present on production. |
| `public.users` | `is_vendor` | `migrations/001_initial_schema.sql` | Verified in repo. Assumed present on production. |
| `public.users` | `owned_store_id` | `migrations/003_vendor_schema.sql` | Verified in repo. Assumed present on production. |
| `public.orders` | `total` | `unified_schema_migration.sql` | Verified in repo. Assumed present on production. |
| `public.orders` | `status` | `unified_schema_migration.sql` | Verified in repo. Assumed present on production. |
| `public.orders` | `payment_status` | `unified_schema_migration.sql` | Verified in repo. Assumed present on production. |
| `public.order_payments` | `amount` | `unified_schema_migration.sql:117` | Verified in repo. Assumed present on production. |
| `public.order_payments` | `status` | `unified_schema_migration.sql:120` | Verified in repo. Assumed present on production. |
| `public.order_payments` | `razorpay_payment_id` | `razorpay_migration.sql:24` | **UNVERIFIED PRODUCTION ASSUMPTION**. Must be confirmed in live schema. |
| `public.driver_earnings` | `amount` | `QPartner/schema_updates.sql:18` | Verified in QPartner schema. Live CLI confirmed table exists. |
| `public.driver_earnings` | `order_id` | `QPartner/schema_updates.sql:19` | Verified in QPartner schema. Assumed present on production. |
| `public.driver_earnings` | `driver_id` | `QPartner/schema_updates.sql:20` | Verified in QPartner schema. Assumed present on production. |

> **Diagnostic Interpretation of SQLSTATE 42703**: If Check 1C fails with error `42703 (undefined_column)` on `order_payments.razorpay_payment_id` (or any other column), this proves only that the column is absent from the live schema at execution time. It does **not** conclusively prove that a migration was never run; migration history must be verified separately via `supabase_migrations.schema_migrations`.

### B. Check 6 Explicit Column Dependencies (Payment Reconciliation)

Check 6 filters, groups, and joins the following explicit columns. If any column is absent from the live schema, Check 6 will fail with error `42703 (undefined_column)`:

| Relation | Column Required in Check 6 | Migration Source of Truth | Verification Status / Production Risk |
| :--- | :--- | :--- | :--- |
| `public.order_payments` | `order_id` | `unified_schema_migration.sql:115` (within lines 113–122) | Verified in repo DDL (`order_id UUID NOT NULL REFERENCES public.orders(id)`). **UNVERIFIED PRODUCTION DEPENDENCY**: Must be confirmed in live schema. |
| `public.order_payments` | `amount` | `unified_schema_migration.sql:117` | Verified in repo DDL. Unverified on production until live schema inspection. |
| `public.order_payments` | `status` | `unified_schema_migration.sql:120` | Verified in repo DDL. Unverified on production until live schema inspection. |
| `public.order_payments` | `razorpay_payment_id` | `razorpay_migration.sql:24-25` | Verified in repo migration. **UNVERIFIED PRODUCTION DEPENDENCY**: Must be confirmed in live schema. |
| `public.orders` | `id` | `unified_schema_migration.sql:40` | Verified in repo DDL. Assumed present on production. |
| `public.orders` | `total` | `unified_schema_migration.sql:45` | Verified in repo DDL. Assumed present on production. |
| `public.orders` | `payment_status` | `unified_schema_migration.sql:53` | Verified in repo DDL. Assumed present on production. |
| `public.orders` | `razorpay_order_id` | `razorpay_migration.sql:19` | Verified in repo migration. **UNVERIFIED PRODUCTION DEPENDENCY**: Must be confirmed in live schema. |
| `public.orders` | `razorpay_payment_id` | `razorpay_migration.sql:20` | Verified in repo migration. **UNVERIFIED PRODUCTION DEPENDENCY**: Must be confirmed in live schema. |

---

## 3. PostgreSQL Version Dependencies

### PostgreSQL 15+ Prerequisite in Check 3
* **Catalog Column**: `ix.indnullsnotdistinct` in `pg_index`.
* **Behavior in PostgreSQL 15+**: Supports the SQL:2023 standard `UNIQUE NULLS [NOT] DISTINCT` clause. If `TRUE`, multiple `NULL` values are treated as matching and rejected. If `FALSE`, standard SQL unique behavior allows multiple `NULL` values.
* **Compatibility Constraint**: If the target Supabase production database runs PostgreSQL 14 or older, executing Check 3 will fail with:
  ```
  ERROR: column ix.indnullsnotdistinct does not exist (SQLSTATE 42703)
  ```
* **Administrator Pre-Execution Gate for Check 3**: Before executing Check 3, run:
  ```sql
  SELECT version();
  ```
  If PostgreSQL version is < 15, do not run Check 3 unchanged.

---

## 4. Critical Checks Requiring Administrator Attention

The following findings require human review of business invariants before taking remediation actions:

### A. Driver Payout Multi-Leg Logic (Check 5)
* If Check 5 reveals `count_duplicate_order_groups > 0`:
  * Duplicate non-NULL `order_id` values prevent creation of a full, single-column `UNIQUE` index on `order_id`, but do not automatically establish the outcome for composite or partial unique indexes.
  * Do **not** immediately drop duplicate rows or assume fraudulent activity.
  * Consult mobile engineering to confirm whether batched deliveries, multi-driver assignments, or driver compensation bonuses legitimately create multiple earnings entries referencing the same `order_id`.

### B. Legacy Unlinked Profiles (`auth_id IS NULL`) (Check 4)
* If Check 4 reveals `count_null_auth_id > 0`:
  * Do **not** deploy a fallback self-update policy (`auth.uid() = id`).
  * Verify whether unlinked rows represent guest checkout records, internal service accounts, or dormant legacy users.
  * Plan an explicit administrator account-linking procedure to assign valid Auth UIDs before tightening RLS.

### C. Financial Reconciliation Variance (Check 6)
* If Check 6 reveals `count_provisional_amount_discrepancies > 0`:
  * Do **not** report this as customer price tampering or financial theft.
  * Variance frequently occurs from legitimate coupon discounts, dynamic surge fee recalculations, platform service fees, or partial cash payments.
  * **Refund Ledger Boundary**: In the reviewed repository implementation, no dedicated refund transaction ledger was identified. Live production refund tracking remains unverified. Internal payment records alone do not establish gateway capture, refund completion, or settlement.
  * Reconcile discrepancies against the **Razorpay Settlement Dashboard (bank UTR transfers)**.
