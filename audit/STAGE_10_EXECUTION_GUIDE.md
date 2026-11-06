# QUICKORA — STAGE 10 ADMINISTRATOR EXECUTION GUIDE
## Production Read-Only Security Verification Package

> **OPERATING MODE**: STRICTLY READ-ONLY  
> **STATUS**: DRAFT — MANUAL ADMINISTRATOR EXECUTION REQUIRED  
> **EXECUTION TARGET**: Supabase Web Dashboard SQL Editor (Project: `zoatdppograoxpgifhbl`)

---

## 1. Safety Directives & Administrator Instructions

1. **Read-Only Scope**: The queries in `STAGE_10_READ_ONLY_SECURITY_VERIFICATION.sql` contain exclusively `SELECT` statements that read PostgreSQL system catalogs (`information_schema`, `pg_proc`, `pg_class`, `pg_index`, `pg_policies`, `pg_roles`) and calculate scalar aggregates on application tables.
2. **Catalog and Privilege Functions**: The script invokes built-in PostgreSQL system catalog and privilege inspection functions (`has_table_privilege`, `has_column_privilege`, `has_function_privilege`, `pg_get_userbyid`, `pg_get_function_identity_arguments`, `pg_get_indexdef`, `pg_get_expr`, `aclexplode`, `unnest`). **No application-defined functions are intentionally invoked.**
3. **Zero Mutation Guarantee**: No `INSERT`, `UPDATE`, `DELETE`, `CREATE`, `ALTER`, `DROP`, `TRUNCATE`, `GRANT`, or `REVOKE` statements exist.
4. **PII and Sensitive Output Directives**:
   - Checks 4, 5, and 6 output strictly scalar counts and aggregates; no customer names, phone numbers, delivery coordinates, emails, user IDs, or Razorpay payment identifiers are selected.
   - **Administrator Review Warning for Check 1D**: Check 1D queries `pg_policies` and outputs raw policy expressions (`qual` and `with_check`). Policy expressions may contain literal strings, filters, or domain parameters. Review the output before sharing.
5. **Execution Procedure**: **Do not run the entire script as a single batch.** Execute each check individually, inspect its output, and verify pre-execution gates before proceeding.
6. **Execution Role**: Run these queries as the database administrator / owner role (`postgres`) in the **Supabase Dashboard SQL Editor**.

---

## 2. Check-by-Check Prerequisites & Execution Gates

### Check 1A: Table-Level Privileges (`information_schema.table_privileges`)
* **Dependencies**: `information_schema.table_privileges`; tables `users`, `orders`, `order_payments`, `driver_earnings`, `stores`, `promotions`.
* **Expected Output**: Rows showing `grantee`, `table_name`, `privilege_type`, `is_grantable`.
* **Interpretation & DAC Semantics**:
  * Note whether `authenticated` or `anon` holds `UPDATE` on `users` or `orders`.
  * In PostgreSQL, table-level `UPDATE` grants permissions on **all** columns of that table.
  * **Critical DAC Rule**: A subsequent column-level `REVOKE` does **NOT** override an existing table-level `UPDATE` grant. Once table-level `UPDATE` is granted, all columns remain updateable at the privilege layer.

---

### Check 1B: Column-Level Privileges (`information_schema.column_privileges`)
* **Dependencies**: `information_schema.column_privileges`; tables `users`, `orders`, `order_payments`, `driver_earnings`.
* **Expected Output**: Specific column grants, if any exist.
* **Interpretation & DAC Semantics**:
  * If 0 rows return, it indicates no column-specific grants exist. If Check 1A confirmed table-level `UPDATE`, all columns inherit the table-level grant.
  * Column-level privileges in PostgreSQL are additive; column restrictions only become effective if table-level `UPDATE` is completely revoked first.

---

### PRE-EXECUTION GATE FOR CHECK 1C
> **STOP**: Confirm every referenced relation and column below exists in the live schema before executing Check 1C:
> - `public.users`: `is_driver`, `is_vendor`, `owned_store_id`
> - `public.orders`: `total`, `status`, `payment_status`
> - `public.order_payments`: `amount`, `status`, `razorpay_payment_id`
> - `public.driver_earnings`: `amount`, `order_id`, `driver_id`
>
> If any column is absent, PostgreSQL will raise error `42703 (undefined_column)`.
> **Diagnostic Note**: SQLSTATE 42703 proves only that the column is absent from the live schema; it does **not** prove migration history, which must be verified separately.

### Check 1C: Effective Privileges & RLS Baseline Diagnostics
* **Expected Output**: Columns `role_name`, `target_table`, `has_table_update_privilege`, probe columns, `is_rls_enabled`, `is_rls_forced_for_table_owner`, `table_owner`, `role_has_bypassrls_attribute`, `role_is_superuser`.
* **Interpretation**:
  * `has_table_update_privilege = FALSE` does not rule out updates if specific column privileges are `TRUE`.
  * `is_rls_enabled = TRUE` proves row policies are active.
  * `is_rls_forced_for_table_owner = TRUE` proves table owners are subject to RLS, but this does not override roles with `BYPASSRLS` (`service_role`).

---

### Check 1D: Complete RLS Policy Inventory (`pg_policies`)
* **Dependencies**: `pg_policies`; six named public tables.
* **Expected Output**: Full inventory of policies, `permissive` status, `roles`, `cmd`, `using_expression`, and `with_check_expression`.
* **Policy Combination Rules**:
  * **Permissive Policies Combine via Logical OR**: If multiple permissive `UPDATE` policies exist for `authenticated`, PostgreSQL evaluates them as `(Policy_1 OR Policy_2 OR ...)`. If any single permissive policy defines `USING (true)`, row filtering is bypassed for that role **within the permissive policy group**.
  * **Restrictive Policies Combine via Logical AND**: Restrictive policies enforce mandatory filters on top of permissive policies: `(Permissive_Result) AND (Restrictive_1 AND Restrictive_2 ...)`.
  * **Omitted WITH CHECK Behavior**: When `with_check` is empty/NULL on an `UPDATE` policy, PostgreSQL automatically reuses the `using_expression` for post-update validation. Its protective effect depends strictly on what the expression tests:
    * E.g., `auth.uid() = user_id` prevents transferring row ownership to another user, but imposes **zero restriction** on modifying other non-key columns (`total`, `status`).
* **Administrator Review Warning**: Check 1D outputs raw policy expressions (`using_expression` and `with_check_expression`). Review the output before sharing as expressions may contain literal filter values.

---

### Check 2: Administrative RPC Security & Signatures
* **Dependencies**: `pg_proc`, `pg_namespace`, routines matching `admin_%` plus named driver completion routines.
* **Expected Output**: Rows for each function overload, showing `function_oid`, `routine_name`, `argument_signature`, `function_owner`, `security_mode`, `configured_search_path`, `explicit_acl_entries`, and effective execute flags.
* **Interpretation & API Boundary**:
  * **Database Permission vs. PostgREST Exposure**: `has_function_privilege() = TRUE` proves only that the PostgreSQL database engine permits that role to execute the routine.
  * It does **NOT** independently prove that the routine is exposed or callable over HTTP via PostgREST.
  * **Separate PostgREST Requirements**: For a routine to be callable via PostgREST (`/rest/v1/rpc/...`), it must also reside in an exposed schema (default: `public`), its argument types must be supported by PostgREST serialization, and it must not be filtered by API gateway headers or Edge Function proxies.
  * **Search Path Risk Nuance**: `configured_search_path = 'NO_EXPLICIT_SEARCH_PATH_SET'` is a review flag, not automatic proof of exploitability. Schema-qualifying relation references (`public.table_name`) reduces relation-resolution risk, but does not completely eliminate search_path vulnerabilities if unqualified function calls, operators, data types, or temporary schemas (`pg_temp`) remain unresolved.
  * **Function-Body Audit Scope Boundary**: Check 2 queries system catalog metadata, execution privilege flags, and search_path configuration only. It does **not** output `prosrc` or the complete function body and therefore does **not** perform a complete routine-body security audit.
* **Separate Administrator Routine-Body Inspection Procedure (OID-Based)**:
  * Check 2 intentionally omits `prosrc` to prevent accidental disclosure of internal queries, business secrets, or literals during diagnostic export.
  * For flagged routines (particularly those with `security_mode = 'SECURITY DEFINER'` or `configured_search_path = 'NO_EXPLICIT_SEARCH_PATH_SET'`), administrators must independently inspect the complete routine definition using its unambiguous numeric catalog OID:
    ```sql
    -- Replace 12345 with the actual function_oid returned by Check 2.
    SELECT pg_get_functiondef(12345::oid);
    ```
  * **Step-by-Step Procedure**:
    1. **Run Stage 10 Check 2 first**: Execute Check 2 in the Supabase SQL Editor to retrieve routine catalog metadata.
    2. **Identify Target Function**: Locate the exact routine using its schema, `routine_name`, and `argument_signature`.
    3. **Copy Function OID**: Copy its actual numeric `function_oid` directly from the Check 2 result set.
    4. **Substitute OID**: Replace `12345` with that numeric OID in the query above.
    5. **Authorized Execution**: Execute this separate inspection query only when explicitly authorized.
    6. **Manual Security Review**: Review the returned function definition manually for `SECURITY DEFINER` semantics, explicit `search_path` configuration, authorization checks, and sensitive operations.
  * **Administrator Review Warning**: Function definitions may contain sensitive literals, role names, or implementation details. Always review and redact definitions within secure administrative channels before exporting or sharing. Do not declare a routine safe without reviewing its full body and execution context.

---

### PRE-EXECUTION GATE FOR CHECK 3
> **STOP**: Confirm PostgreSQL version is 15 or newer before executing Check 3:
> ```sql
> SELECT version();
> ```
> If PostgreSQL version is 14 or older, `pg_index.indnullsnotdistinct` is absent and Check 3 will fail with error `42703`. Do not execute Check 3 without confirming PostgreSQL 15+.

### Check 3: Structural Index & Constraint Verification
* **Dependencies**: PostgreSQL 15+; `public.users.auth_id`; `public.driver_earnings.order_id`.
* **Expected Output**: Diagnostic table for `users.auth_id` and `driver_earnings.order_id`.
* **Interpretation Boundary**:
  * **Direct Indexed Attributes Only**: The query inspects direct indexed-column entries (`k.attnum > 0`). It explicitly excludes functional or expression attributes represented in PostgreSQL catalogs by `attnum = 0`.
  * **Scope of `index_name IS NULL`**: `index_name IS NULL` structurally proves that **no direct column index** covers the target; it does **not** prove that no functional or expression index (e.g. `lower(auth_id::text)`) references the column.
  * **Uniqueness vs. Operational Validity**:
    * `is_standalone_unconditional_unique = TRUE`: Structural catalog classification indicating that the index is defined as a single-column, full-table unique index.
    * `is_composite_unconditional_unique = TRUE`: Indicates that the target column participates in a multi-column unique key. It does **not** mean the target column is independently unique.
    * `is_partial_unique_index = TRUE`: The index enforces uniqueness **only** on rows matching `partial_index_predicate`.
    * **Validity Separation**: An index marked as structurally unique that has `is_valid_for_queries = FALSE` (`indisvalid = false`) is **NOT an unquestionably usable unique index**. Operational lifecycle flags (`indisvalid`, `indisready`, `indislive`) must be interpreted independently. Do not claim operational uniqueness based only on structural classification.
  * `table_constraint_name`: Indicates a formal table constraint in `pg_constraint`. If the column is an `INCLUDE` attribute, this evaluates to `NULL`.
  * **Note**: Structural index existence alone does not prove business idempotency or identity-mapping completeness.

---

### Check 4: User Identity Mapping Aggregate Metrics
* **Dependencies**: `public.users(id, auth_id)` and `auth.users(id)`.
* **Expected Output**: Single row with scalar counts: `total_user_rows`, `count_null_auth_id`, `count_id_matches_auth_id`, `count_id_differs_auth_id`, `count_duplicate_auth_id_groups`, `count_excess_duplicate_rows`, `count_valid_auth_references`, `count_orphaned_auth_references`.
* **Interpretation**:
  * Output is aggregate-only; zero customer PII or identifiers are selected.
  * `count_duplicate_auth_id_groups > 0`: Multiple user records share the same `auth_id`. A unique index or constraint cannot be applied without prior deduplication.
  * `count_null_auth_id > 0`: Unlinked legacy rows exist. Applying a fallback predicate (`auth.uid() = id`) carries unverified account-linking risks.
  * `count_id_differs_auth_id > 0`: Identifies profiles where surrogate `id` differs from Supabase Auth UID. Client queries filtering `.eq('id', authId)` will fail to find these profiles.

---

### Check 5: Driver Earnings Aggregate Duplicate Metrics
* **Dependencies**: `public.driver_earnings.order_id`.
* **Expected Output**: Single row with scalar counts: `total_earnings_records`, `count_null_order_id_records`, `count_distinct_orders_with_payouts`, `count_duplicate_order_groups`, `count_excess_payout_rows`, `max_payouts_for_single_order`.
* **Interpretation**:
  * Output is aggregate-only; zero order UUIDs or financial figures are selected.
  * `count_duplicate_order_groups > 0`: Duplicate non-NULL `order_id` values prevent creation of a full, single-column `UNIQUE` index on `order_id`, but do not automatically establish the outcome for composite or partial unique indexes.
  * Duplicate rows do **not** definitively prove duplicate cash payouts without reviewing banking logs or verifying whether business logic allows multi-leg or bonus entries.

---

### PRE-EXECUTION GATE FOR CHECK 6
> **STOP**: Confirm every referenced relation and column below exists in the live schema before executing Check 6:
> - `public.order_payments`: `order_id`, `amount`, `status`, `razorpay_payment_id`
> - `public.orders`: `id`, `total`, `payment_status`, `razorpay_order_id`, `razorpay_payment_id`
>
> In particular, `orders.razorpay_order_id` and `orders.razorpay_payment_id` are explicit live-schema prerequisites. If absent, Check 6 will fail with error `42703`.

### Check 6: Isolated Online Order & Payment Reconciliation
* **Expected Output**: Single row with scalar counts for the online gateway population.
* **Interpretation & Reconciliation Limitations**:
  * Output is aggregate-only; zero payment IDs, order IDs, or customer PII are selected.
  * `count_provisional_amount_discrepancies`: Represents variance between `orders.total` and aggregated `order_payments.amount`. This does **not** prove customer fraud or tampering. COD orders, coupon adjustments, platform fees, and partial refunds explain legitimate variance.
  * **Refund Ledger Boundary**: In the reviewed repository implementation, no dedicated refund transaction ledger was identified. Live production refund tracking remains unverified. Internal payment records alone do not establish gateway capture, refund completion, or settlement. Definitive financial reconciliation requires auditing the Razorpay Settlement Dashboard.

---

## 3. Post-Execution Workflow

1. **Export Results**: Save the tabular output of each check separately with timestamp and execution role.
2. **Review Against Assumptions**: Compare the outputs against `STAGE_10_SCHEMA_ASSUMPTIONS.md`.
3. **Decide Remediation Order**: Use confirmed catalog findings to authorize and stage remediation migrations.

**Stage 10 does not declare Production Security PASS.** It produces evidence for administrator review only.
