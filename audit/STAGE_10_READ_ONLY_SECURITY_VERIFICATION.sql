-- ============================================================================
-- QUICKORA — STAGE 10 CONSOLIDATED PRODUCTION READ-ONLY SECURITY VERIFICATION
-- Corrected static-review draft. NOT EXECUTED.
-- Strictly SELECT-only; no DDL, DML, GRANT, or REVOKE statements.
-- This script invokes built-in PostgreSQL system catalog and privilege functions
-- (e.g., has_table_privilege, has_column_privilege, has_function_privilege,
-- pg_get_userbyid, pg_get_function_identity_arguments, pg_get_indexdef, pg_get_expr).
-- No application-defined functions are intentionally invoked.
--
-- IMPORTANT PRE-EXECUTION GATE:
-- 1. Confirm the live production schema contains every referenced table/column.
-- 2. Do not execute the entire script as a single batch.
-- 3. Run one check at a time in the intended Supabase project.
-- 4. Check 1D outputs raw policy expressions from pg_policies. Policy expressions
--    may contain literal string values or filters; review output before sharing.
-- ============================================================================

-- ============================================================================
-- CHECK 1A: TABLE-LEVEL PRIVILEGES
-- Dependency: information_schema.table_privileges; six named public tables.
-- This reports visible grants, not a complete runtime authorization verdict.
-- Note on DAC Semantics: Table-level UPDATE grants permit updates to ALL
-- columns of the table. A subsequent column-level REVOKE does NOT override an
-- existing table-level UPDATE grant in PostgreSQL.
-- ============================================================================

SELECT
  grantee,
  table_schema,
  table_name,
  privilege_type,
  is_grantable
FROM information_schema.table_privileges
WHERE table_schema = 'public'
  AND table_name IN ('users', 'orders', 'order_payments', 'driver_earnings', 'stores', 'promotions')
  AND grantee IN ('anon', 'authenticated', 'service_role', 'PUBLIC')
ORDER BY table_name, grantee, privilege_type;


-- ============================================================================
-- CHECK 1B: COLUMN-LEVEL PRIVILEGES
-- Dependency: information_schema.column_privileges; four named public tables.
-- An empty result means no explicit column-level grants are visible here.
-- Note on DAC Semantics: Column-level UPDATE grants are additive. In PostgreSQL,
-- if a role already holds table-level UPDATE (Check 1A), it holds UPDATE
-- rights on every column regardless of column_privileges rows. Column-level
-- restrictions only take effect if table-level UPDATE is completely revoked.
-- ============================================================================

SELECT
  grantee,
  table_schema,
  table_name,
  column_name,
  privilege_type,
  is_grantable
FROM information_schema.column_privileges
WHERE table_schema = 'public'
  AND table_name IN ('users', 'orders', 'order_payments', 'driver_earnings')
  AND grantee IN ('anon', 'authenticated', 'service_role', 'PUBLIC')
ORDER BY table_name, column_name, grantee, privilege_type;


-- ============================================================================
-- PRE-EXECUTION GATE FOR CHECK 1C:
-- Confirm every referenced relation and column below exists in the live schema:
--   - public.users: is_driver, is_vendor, owned_store_id
--   - public.orders: total, status, payment_status
--   - public.order_payments: amount, status, razorpay_payment_id
--   - public.driver_earnings: amount, order_id, driver_id
-- If ANY column is absent, this query will fail with SQLSTATE 42703.
-- SQLSTATE 42703 proves only that the column is absent from the live schema;
-- it does not prove migration history, which must be verified separately.
-- ============================================================================

-- ============================================================================
-- CHECK 1C: EFFECTIVE PRIVILEGES & RLS BASELINE DIAGNOSTICS
-- ============================================================================

SELECT
  r.role_name,
  t.target_table,
  has_table_privilege(r.role_name, 'public.' || t.target_table, 'UPDATE')
    AS has_table_update_privilege,
  CASE t.target_table
    WHEN 'users' THEN has_column_privilege(r.role_name, 'public.users', 'is_driver', 'UPDATE')
    WHEN 'orders' THEN has_column_privilege(r.role_name, 'public.orders', 'total', 'UPDATE')
    WHEN 'order_payments' THEN has_column_privilege(r.role_name, 'public.order_payments', 'amount', 'UPDATE')
    WHEN 'driver_earnings' THEN has_column_privilege(r.role_name, 'public.driver_earnings', 'amount', 'UPDATE')
  END AS col_probe_1_update,
  CASE t.target_table
    WHEN 'users' THEN has_column_privilege(r.role_name, 'public.users', 'is_vendor', 'UPDATE')
    WHEN 'orders' THEN has_column_privilege(r.role_name, 'public.orders', 'status', 'UPDATE')
    WHEN 'order_payments' THEN has_column_privilege(r.role_name, 'public.order_payments', 'status', 'UPDATE')
    WHEN 'driver_earnings' THEN has_column_privilege(r.role_name, 'public.driver_earnings', 'order_id', 'UPDATE')
  END AS col_probe_2_update,
  CASE t.target_table
    WHEN 'users' THEN has_column_privilege(r.role_name, 'public.users', 'owned_store_id', 'UPDATE')
    WHEN 'orders' THEN has_column_privilege(r.role_name, 'public.orders', 'payment_status', 'UPDATE')
    WHEN 'order_payments' THEN has_column_privilege(r.role_name, 'public.order_payments', 'razorpay_payment_id', 'UPDATE')
    WHEN 'driver_earnings' THEN has_column_privilege(r.role_name, 'public.driver_earnings', 'driver_id', 'UPDATE')
  END AS col_probe_3_update,
  c.relrowsecurity AS is_rls_enabled,
  c.relforcerowsecurity AS is_rls_forced_for_table_owner,
  pg_get_userbyid(c.relowner) AS table_owner,
  rol.rolbypassrls AS role_has_bypassrls_attribute,
  rol.rolsuper AS role_is_superuser
FROM (VALUES ('authenticated'), ('anon'), ('service_role')) AS r(role_name)
CROSS JOIN (VALUES ('users'), ('orders'), ('order_payments'), ('driver_earnings')) AS t(target_table)
JOIN pg_class c ON c.relname = t.target_table
JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
JOIN pg_roles rol ON rol.rolname = r.role_name
ORDER BY t.target_table, r.role_name;


-- ============================================================================
-- CHECK 1D: COMPLETE RLS POLICY INVENTORY
-- Policies are reported, not evaluated into a final access verdict.
-- PERMISSIVE policies combine with OR; RESTRICTIVE policies combine with AND.
-- Both policy classes and applicable role/command scope matter.
-- For UPDATE, omitted WITH CHECK reuses USING as the post-update check.
-- Thus USING(true) does not, by itself, describe the entire policy combination.
--
-- ADMINISTRATOR REVIEW WARNING:
-- qual (USING) and with_check expressions may contain literal values, filters,
-- or domain-specific parameters. Review the output before sharing.
-- ============================================================================

SELECT
  schemaname,
  tablename,
  policyname,
  permissive,
  roles,
  cmd,
  qual AS using_expression,
  with_check AS with_check_expression
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN ('users', 'orders', 'order_payments', 'driver_earnings', 'stores', 'promotions')
ORDER BY tablename, cmd, permissive DESC, policyname;


-- ============================================================================
-- CHECK 2: ADMINISTRATIVE RPC SECURITY & SIGNATURE AUDIT
-- Architecture, Search Path & API Boundary Notes:
--   - This query inspects routine metadata, privilege flags, security modes,
--     and search paths; it does NOT output function bodies (prosrc) or perform
--     a complete source audit. See STAGE_10_EXECUTION_GUIDE.md for the
--     separate administrator routine-body review procedure.
--   - Effective EXECUTE privilege is a database privilege result only. It does
--     NOT independently prove PostgREST HTTP exposure or endpoint reachability.
--   - PostgREST exposure requires that the routine is located in an exposed schema
--     (default: public), that its parameter types are supported by PostgREST,
--     and that API gateway routing/proxies do not filter or mask the routine.
--   - search_path = NO_EXPLICIT_SEARCH_PATH_SET is a review flag, not automatic
--     proof of exploitability. Schema-qualified relation references reduce
--     relation-resolution risk, but unqualified function calls, operators,
--     types, temporary-schema (pg_temp) resolution, and routine execution
--     context must also be reviewed before declaring a routine secure.
-- ============================================================================

SELECT
  p.oid AS function_oid,
  p.proname AS routine_name,
  pg_get_function_identity_arguments(p.oid) AS argument_signature,
  pg_get_userbyid(p.proowner) AS function_owner,
  CASE WHEN p.prosecdef THEN 'SECURITY DEFINER' ELSE 'SECURITY INVOKER' END AS security_mode,
  COALESCE(
    (SELECT string_agg(cfg, ', ')
     FROM unnest(p.proconfig) AS cfg
     WHERE cfg LIKE 'search_path=%'),
    'NO_EXPLICIT_SEARCH_PATH_SET'
  ) AS configured_search_path,
  CASE
    WHEN p.proacl IS NULL THEN 'No explicit ACL array; effective privileges must be checked separately.'
    ELSE (
      SELECT string_agg(
        CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END
        || '=' || a.privilege_type || '/' || pg_get_userbyid(a.grantor),
        ', '
      )
      FROM aclexplode(p.proacl) a
    )
  END AS explicit_acl_entries,
  has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_effective_execute,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_effective_execute,
  has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role_effective_execute
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND (
    p.proname LIKE 'admin_%'
    OR p.proname IN ('complete_food_delivery', 'complete_grocery_delivery', 'claim_food_order')
  )
ORDER BY p.proname, argument_signature;


-- ============================================================================
-- PRE-EXECUTION GATE FOR CHECK 3:
-- Confirm PostgreSQL version is 15 or newer before execution:
--   SELECT version();
-- If PostgreSQL version is 14 or older, ix.indnullsnotdistinct is absent and
-- running this statement will fail with error 42703.
-- ============================================================================

-- ============================================================================
-- CHECK 3: STRUCTURAL INDEX & CONSTRAINT VERIFICATION (STAGE 9.5 LOGIC)
-- Targets public.users.auth_id and public.driver_earnings.order_id.
-- PostgreSQL 15+ required for pg_index.indnullsnotdistinct.
--
-- This query detects direct indexed-column entries (attnum > 0). It excludes
-- expression attributes represented by attnum = 0. A NULL index_name therefore
-- means no direct-column covering entry was found by this query; it does NOT
-- prove that no expression index references the target column.
--
-- Uniqueness classification (standalone, composite, partial) is distinct from
-- operational index validity. An index marked as structurally unique that has
-- indisvalid = false is NOT an unquestionably usable unique index.
-- indisvalid, indisready, and indislive must be interpreted independently.
-- ============================================================================

WITH target_columns AS (
  SELECT 'users'::name AS target_table, 'auth_id'::name AS target_column
  UNION ALL
  SELECT 'driver_earnings'::name AS target_table, 'order_id'::name AS target_column
),
resolved_targets AS (
  SELECT
    tc.target_table,
    tc.target_column,
    c.oid AS table_oid,
    a.attnum AS column_attnum,
    (c.oid IS NOT NULL) AS table_exists,
    (a.attnum IS NOT NULL) AS column_exists
  FROM target_columns tc
  LEFT JOIN pg_namespace n ON n.nspname = 'public'
  LEFT JOIN pg_class c ON c.relnamespace = n.oid
                       AND c.relname = tc.target_table
                       AND c.relkind IN ('r', 'p')
  LEFT JOIN pg_attribute a ON a.attrelid = c.oid
                           AND a.attname = tc.target_column
                           AND a.attnum > 0
                           AND NOT a.attisdropped
),
covering_index_keys AS (
  SELECT
    ix.indrelid,
    ix.indexrelid,
    ix.indisunique,
    ix.indnullsnotdistinct,
    ix.indisvalid,
    ix.indisready,
    ix.indislive,
    ix.indnkeyatts,
    ix.indnatts,
    ix.indpred,
    k.attnum,
    k.ord
  FROM pg_index ix
  CROSS JOIN LATERAL unnest(ix.indkey::smallint[]) WITH ORDINALITY AS k(attnum, ord)
  WHERE ix.indrelid IN (SELECT table_oid FROM resolved_targets WHERE table_oid IS NOT NULL)
    AND k.attnum > 0
)
SELECT
  rt.target_table,
  rt.target_column,
  rt.table_exists,
  rt.column_exists,
  i.relname AS index_name,
  am.amname AS access_method,
  cik.indisvalid AS is_valid_for_queries,
  cik.indisready AS is_ready_for_inserts,
  cik.indislive AS is_live,
  cik.ord AS column_ordinal_position,
  (cik.ord <= cik.indnkeyatts) AS is_key_column,
  (cik.ord > cik.indnkeyatts) AS is_included_column,
  cik.indnkeyatts AS total_key_columns,
  cik.indnatts AS total_indexed_columns,
  (cik.indisunique AND cik.indnkeyatts = 1 AND cik.ord = 1 AND cik.indpred IS NULL)
    AS is_standalone_unconditional_unique,
  (cik.indisunique AND cik.indnkeyatts > 1 AND cik.ord <= cik.indnkeyatts AND cik.indpred IS NULL)
    AS is_composite_unconditional_unique,
  (cik.indisunique AND cik.indpred IS NOT NULL AND cik.ord <= cik.indnkeyatts)
    AS is_partial_unique_index,
  cik.indnullsnotdistinct AS nulls_not_distinct,
  pg_get_expr(cik.indpred, cik.indrelid) AS partial_index_predicate,
  pg_get_indexdef(cik.indexrelid) AS full_index_definition,
  CASE WHEN cik.ord <= cik.indnkeyatts THEN con.conname ELSE NULL END AS table_constraint_name,
  CASE
    WHEN cik.ord <= cik.indnkeyatts THEN
      CASE con.contype
        WHEN 'u' THEN 'UNIQUE'
        WHEN 'p' THEN 'PRIMARY KEY'
        ELSE NULL
      END
    ELSE NULL
  END AS constraint_type_label
FROM resolved_targets rt
LEFT JOIN covering_index_keys cik
       ON cik.indrelid = rt.table_oid AND cik.attnum = rt.column_attnum
LEFT JOIN pg_class i ON i.oid = cik.indexrelid
LEFT JOIN pg_am am ON am.oid = i.relam
LEFT JOIN pg_constraint con ON con.conindid = cik.indexrelid
                            AND con.contype IN ('u', 'p')
ORDER BY rt.target_table, rt.target_column, i.relname;


-- ============================================================================
-- CHECK 4: USER IDENTITY MAPPING AGGREGATE METRICS
-- Hardcoded dependencies: public.users(id, auth_id); auth.users(id).
-- Requires these relations/columns to exist and be readable by the execution role.
-- Scalar counts only; no identifiers or customer PII are selected.
-- ============================================================================

WITH auth_duplicate_groups AS (
  SELECT auth_id, COUNT(*) AS group_row_count
  FROM public.users
  WHERE auth_id IS NOT NULL
  GROUP BY auth_id
  HAVING COUNT(*) > 1
)
SELECT
  COUNT(*) AS total_user_rows,
  COUNT(*) FILTER (WHERE auth_id IS NULL) AS count_null_auth_id,
  COUNT(*) FILTER (WHERE auth_id IS NOT NULL AND id = auth_id) AS count_id_matches_auth_id,
  COUNT(*) FILTER (WHERE auth_id IS NOT NULL AND id <> auth_id) AS count_id_differs_auth_id,
  COALESCE((SELECT COUNT(*) FROM auth_duplicate_groups), 0) AS count_duplicate_auth_id_groups,
  COALESCE((SELECT SUM(group_row_count - 1) FROM auth_duplicate_groups), 0) AS count_excess_duplicate_rows,
  COUNT(*) FILTER (
    WHERE auth_id IS NOT NULL
      AND EXISTS (SELECT 1 FROM auth.users a WHERE a.id = u.auth_id)
  ) AS count_valid_auth_references,
  COUNT(*) FILTER (
    WHERE auth_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM auth.users a WHERE a.id = u.auth_id)
  ) AS count_orphaned_auth_references
FROM public.users u;


-- ============================================================================
-- CHECK 5: DRIVER EARNINGS AGGREGATE DUPLICATE METRICS
-- Hardcoded dependency: public.driver_earnings.order_id.
-- Duplicate non-NULL order_id values prevent creation of a full, single-column
-- UNIQUE index on order_id, but do not automatically establish the outcome
-- for composite or partial unique indexes.
-- Duplicate rows do not independently prove duplicate cash payouts.
-- Scalar counts only; no identifiers or customer PII are selected.
-- ============================================================================

WITH duplicate_order_groups AS (
  SELECT order_id, COUNT(*) AS payouts_per_order
  FROM public.driver_earnings
  WHERE order_id IS NOT NULL
  GROUP BY order_id
  HAVING COUNT(*) > 1
)
SELECT
  COUNT(*) AS total_earnings_records,
  COUNT(*) FILTER (WHERE order_id IS NULL) AS count_null_order_id_records,
  COUNT(DISTINCT order_id) AS count_distinct_orders_with_payouts,
  COALESCE((SELECT COUNT(*) FROM duplicate_order_groups), 0) AS count_duplicate_order_groups,
  COALESCE((SELECT SUM(payouts_per_order - 1) FROM duplicate_order_groups), 0) AS count_excess_payout_rows,
  COALESCE((SELECT MAX(payouts_per_order) FROM duplicate_order_groups), 1) AS max_payouts_for_single_order
FROM public.driver_earnings;


-- ============================================================================
-- PRE-EXECUTION GATE FOR CHECK 6:
-- Confirm every referenced relation and column below exists in the live schema:
--   - public.order_payments: order_id, amount, status, razorpay_payment_id
--   - public.orders: id, total, payment_status, razorpay_order_id, razorpay_payment_id
-- If ANY column is absent, this query will fail with SQLSTATE 42703.
-- In particular, orders.razorpay_order_id and orders.razorpay_payment_id
-- are explicit live-schema prerequisites.
-- ============================================================================

-- ============================================================================
-- CHECK 6: PROVISIONAL ORDER & PAYMENT LEDGER RECONCILIATION (STAGE 9.3 LOGIC)
--
-- Amount comparison is provisional only.
-- In the reviewed repository implementation, no dedicated refund transaction
-- ledger was identified. Live production refund tracking remains unverified.
-- Internal payment records alone do not establish gateway capture, refund
-- completion, or settlement.
-- Scalar counts only; no identifiers, payment IDs, or customer PII are selected.
-- ============================================================================

WITH completed_status_payments AS (
  SELECT
    order_id,
    COUNT(*) AS completed_payment_records,
    COUNT(amount) AS completed_records_with_amount,
    SUM(amount) AS total_completed_amount,
    COUNT(*) FILTER (WHERE amount IS NULL) AS null_amount_payment_rows,
    COUNT(DISTINCT razorpay_payment_id) AS distinct_gateway_payment_ids
  FROM public.order_payments
  WHERE status = 'completed'
  GROUP BY order_id
),
failed_status_payments AS (
  SELECT order_id, COUNT(*) AS failed_payment_attempts
  FROM public.order_payments
  WHERE status = 'failed'
  GROUP BY order_id
),
eligible_online_orders AS (
  SELECT
    o.id,
    o.total,
    o.payment_status,
    cp.completed_payment_records,
    cp.completed_records_with_amount,
    cp.total_completed_amount,
    cp.null_amount_payment_rows,
    cp.distinct_gateway_payment_ids,
    fp.failed_payment_attempts
  FROM public.orders o
  LEFT JOIN completed_status_payments cp ON o.id = cp.order_id
  LEFT JOIN failed_status_payments fp ON o.id = fp.order_id
  WHERE (o.razorpay_order_id IS NOT NULL OR o.razorpay_payment_id IS NOT NULL)
)
SELECT
  COUNT(*) AS total_eligible_online_orders,
  COUNT(*) FILTER (WHERE payment_status = 'paid') AS count_online_paid,
  COUNT(*) FILTER (WHERE payment_status = 'pending') AS count_online_pending,
  COUNT(*) FILTER (WHERE payment_status = 'cancelled') AS count_online_cancelled,
  COUNT(*) FILTER (WHERE payment_status = 'refunded') AS count_online_refunded,
  COUNT(*) FILTER (WHERE total IS NULL) AS count_online_orders_with_null_total,
  COUNT(*) FILTER (WHERE null_amount_payment_rows > 0) AS count_orders_with_null_payment_amount_rows,
  COUNT(*) FILTER (
    WHERE payment_status = 'paid' AND completed_payment_records > 0
  ) AS count_online_paid_with_completed_ledger,
  COUNT(*) FILTER (
    WHERE payment_status = 'paid'
      AND (completed_payment_records IS NULL OR completed_payment_records = 0)
  ) AS count_online_paid_without_completed_ledger,
  COUNT(*) FILTER (
    WHERE payment_status = 'paid'
      AND completed_payment_records > 0
      AND null_amount_payment_rows = 0
      AND total IS NOT NULL
      AND total_completed_amount IS NOT NULL
      AND total = total_completed_amount
  ) AS count_provisional_exact_amount_matches,
  COUNT(*) FILTER (
    WHERE payment_status = 'paid'
      AND completed_payment_records > 0
      AND null_amount_payment_rows = 0
      AND total IS NOT NULL
      AND total_completed_amount IS NOT NULL
      AND total <> total_completed_amount
  ) AS count_provisional_amount_discrepancies,
  COUNT(*) FILTER (WHERE completed_payment_records > 1) AS count_orders_with_multiple_completed_ledger_records,
  COUNT(*) FILTER (WHERE failed_payment_attempts > 0) AS count_orders_with_prior_failed_attempts
FROM eligible_online_orders;
