-- Run with psql against a reviewed test project after applying
-- supabase-rls-ready.sql and connecting as the non-owner revpilot_customer role.
-- Supply fixture IDs using -v tenant_id=... -v other_tenant_id=...
-- -v bootstrap_tenant_id=... -v member_user_id=... -v admin_user_id=...
-- -v jira_action_id=...
-- Both memberships and the Jira action must already exist; all mutations roll back.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL ROLE revpilot_customer;
SELECT set_config('app.tenant_id', :'tenant_id', true);
SELECT set_config('app.user_id', :'member_user_id', true);
SELECT set_config('app.role', 'member', true);
SELECT set_config('app.other_tenant_id', :'other_tenant_id', true);
SELECT set_config('app.test_action_id', :'jira_action_id', true);
SELECT set_config('app.original_tenant_id', :'tenant_id', true);
SELECT set_config('app.bootstrap_tenant_id', :'bootstrap_tenant_id', true);

DO $$
DECLARE cross_tenant_visible integer;
DECLARE denied boolean := false;
DECLARE changed integer;
DECLARE bypasses_policies boolean;
DECLARE owns_policy_tables boolean;
BEGIN
  SELECT rolsuper OR rolbypassrls INTO bypasses_policies
  FROM pg_roles WHERE rolname=current_user;
  IF bypasses_policies THEN
    RAISE EXCEPTION 'Smoke test role bypasses row-level security';
  END IF;
  SELECT EXISTS (
    SELECT 1 FROM pg_class
    WHERE relnamespace='public'::regnamespace
      AND relkind='r'
      AND relname IN ('tenants','tenant_memberships','integration_connections','integration_events','integration_action_requests','jira_oauth_connections','jira_action_requests','jira_action_attempts','jira_webhook_deliveries')
      AND relowner=(SELECT oid FROM pg_roles WHERE rolname=current_user)
  ) INTO owns_policy_tables;
  IF owns_policy_tables THEN RAISE EXCEPTION 'Smoke test role owns an RLS table'; END IF;

  PERFORM set_config('app.tenant_id', current_setting('app.bootstrap_tenant_id'), true);
  INSERT INTO tenants (id,name,data)
  VALUES (current_setting('app.bootstrap_tenant_id'),'RLS bootstrap tenant','{}'::jsonb);
  INSERT INTO tenant_memberships (tenant_id,user_id,role,status,source_role)
  VALUES (current_setting('app.bootstrap_tenant_id'),current_setting('app.user_id'),'member','active','org:member');
  PERFORM set_config('app.tenant_id', current_setting('app.original_tenant_id'), true);

  SELECT count(*) INTO cross_tenant_visible
  FROM tenants WHERE id=current_setting('app.other_tenant_id');
  IF cross_tenant_visible <> 0 THEN
    RAISE EXCEPTION 'Cross-tenant row was visible';
  END IF;

  UPDATE tenants SET name='Member update probe'
  WHERE id=current_setting('app.tenant_id');
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 0 THEN RAISE EXCEPTION 'Member unexpectedly changed tenant metadata'; END IF;

  BEGIN
    INSERT INTO integration_events (tenant_id,id,data)
    VALUES (current_setting('app.other_tenant_id'), 'rls-cross-tenant-probe', '{}'::jsonb);
  EXCEPTION WHEN insufficient_privilege THEN
    denied := true;
  END;
  IF NOT denied THEN RAISE EXCEPTION 'Cross-tenant insert unexpectedly succeeded'; END IF;

  UPDATE jira_action_requests
  SET status='Member approval probe'
  WHERE tenant_id=current_setting('app.tenant_id')
    AND id=current_setting('app.test_action_id');
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 0 THEN RAISE EXCEPTION 'Member unexpectedly updated an approval'; END IF;
  RAISE NOTICE 'PASS: membership bootstrap, tenant read isolation, cross-tenant write denial, and member restrictions';
END
$$;

SELECT set_config('app.user_id', :'admin_user_id', true);
SELECT set_config('app.role', 'admin', true);
DO $$
DECLARE changed integer;
BEGIN
  UPDATE tenants SET name='Admin metadata probe'
  WHERE id=current_setting('app.tenant_id');
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 1 THEN RAISE EXCEPTION 'Organization admin could not update its tenant'; END IF;

  UPDATE jira_action_requests
  SET status='Admin approval probe', approved_by=current_setting('app.user_id')
  WHERE tenant_id=current_setting('app.tenant_id')
    AND id=current_setting('app.test_action_id');
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 1 THEN RAISE EXCEPTION 'Organization admin could not update its action'; END IF;
  RAISE NOTICE 'PASS: active organization admin can update its tenant and action';
END
$$;

ROLLBACK;
