-- REFERENCE ONLY. Not applied to any Supabase project.
-- Customer-isolated PostgreSQL/Supabase schema and RLS policy reference.
-- Run only after reviewing the target project, its backups and its non-owner
-- runtime credentials. The API must set app.tenant_id, app.user_id and
-- app.role from verified Clerk claims inside every transaction.
-- Provision the non-login role revpilot_customer and grant it database CONNECT
-- before running the grants below. Assign customer runtime credentials to this
-- role; never make it an owner, superuser or BYPASSRLS role.
CREATE TABLE IF NOT EXISTS tenants (
  id text PRIMARY KEY,
  name text NOT NULL,
  data jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS tenant_memberships (
  tenant_id text NOT NULL REFERENCES tenants(id),
  user_id text NOT NULL,
  role text NOT NULL CHECK (role IN ('member','admin')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  source_role text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,user_id)
);
CREATE TABLE IF NOT EXISTS profiles (
  tenant_id text NOT NULL REFERENCES tenants(id),
  id text NOT NULL,
  data jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id)
);
CREATE TABLE IF NOT EXISTS accounts (LIKE profiles INCLUDING ALL);
CREATE TABLE IF NOT EXISTS leads (LIKE profiles INCLUDING ALL);
CREATE TABLE IF NOT EXISTS opportunities (LIKE profiles INCLUDING ALL);
CREATE TABLE IF NOT EXISTS activities (LIKE profiles INCLUDING ALL);
ALTER TABLE activities ADD COLUMN IF NOT EXISTS idempotency_key text;
CREATE UNIQUE INDEX IF NOT EXISTS activities_tenant_idempotency ON activities(tenant_id,idempotency_key);
CREATE TABLE IF NOT EXISTS agent_runs (LIKE profiles INCLUDING ALL);
CREATE TABLE IF NOT EXISTS agent_recommendations (LIKE profiles INCLUDING ALL);
CREATE TABLE IF NOT EXISTS approval_requests (LIKE profiles INCLUDING ALL);
CREATE TABLE IF NOT EXISTS tool_executions (LIKE profiles INCLUDING ALL);
CREATE TABLE IF NOT EXISTS audit_logs (LIKE profiles INCLUDING ALL);
CREATE TABLE IF NOT EXISTS evaluation_cases (LIKE profiles INCLUDING ALL);
CREATE TABLE IF NOT EXISTS integration_connections (LIKE profiles INCLUDING ALL);
ALTER TABLE integration_connections ADD COLUMN IF NOT EXISTS connector_id text;
CREATE UNIQUE INDEX IF NOT EXISTS integration_connections_tenant_connector ON integration_connections(tenant_id,connector_id);
CREATE TABLE IF NOT EXISTS integration_events (LIKE profiles INCLUDING ALL);
CREATE TABLE IF NOT EXISTS integration_action_requests (LIKE profiles INCLUDING ALL);
ALTER TABLE integration_action_requests ADD COLUMN IF NOT EXISTS idempotency_key text;
CREATE UNIQUE INDEX IF NOT EXISTS integration_actions_tenant_idempotency ON integration_action_requests(tenant_id,idempotency_key);
CREATE TABLE IF NOT EXISTS mock_connector_records (LIKE profiles INCLUDING ALL);
ALTER TABLE mock_connector_records ADD COLUMN IF NOT EXISTS idempotency_key text;
CREATE UNIQUE INDEX IF NOT EXISTS mock_connector_records_tenant_idempotency ON mock_connector_records(tenant_id,idempotency_key);
CREATE TABLE IF NOT EXISTS jira_oauth_connections (
  tenant_id text NOT NULL REFERENCES tenants(id),
  connector_id text NOT NULL DEFAULT 'jira',
  access_token_ciphertext text,
  refresh_token_ciphertext text,
  token_expires_at timestamptz,
  scopes jsonb NOT NULL,
  cloud_id text NOT NULL,
  site_url text NOT NULL,
  site_name text NOT NULL,
  connected_by text NOT NULL,
  revoked_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,connector_id)
);
ALTER TABLE jira_oauth_connections ADD COLUMN IF NOT EXISTS webhook_secret_ciphertext text;
ALTER TABLE jira_oauth_connections ADD COLUMN IF NOT EXISTS health_status text NOT NULL DEFAULT 'unknown';
ALTER TABLE jira_oauth_connections ADD COLUMN IF NOT EXISTS health_updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE jira_oauth_connections ADD COLUMN IF NOT EXISTS last_successful_at timestamptz;
ALTER TABLE jira_oauth_connections ADD COLUMN IF NOT EXISTS last_error text;
CREATE TABLE IF NOT EXISTS jira_action_requests (
  tenant_id text NOT NULL REFERENCES tenants(id),
  id text NOT NULL,
  data jsonb NOT NULL,
  requested_by text NOT NULL,
  payload_hash text NOT NULL,
  status text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  idempotency_key text NOT NULL,
  correlation_id text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  retry_after_at timestamptz,
  approved_by text,
  result jsonb,
  error_code text,
  PRIMARY KEY (tenant_id,id)
);
ALTER TABLE jira_action_requests ADD COLUMN IF NOT EXISTS correlation_id text;
ALTER TABLE jira_action_requests ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0;
ALTER TABLE jira_action_requests ADD COLUMN IF NOT EXISTS last_error text;
ALTER TABLE jira_action_requests ADD COLUMN IF NOT EXISTS retry_after_at timestamptz;
UPDATE jira_action_requests SET correlation_id='legacy-' || id WHERE correlation_id IS NULL;
ALTER TABLE jira_action_requests ALTER COLUMN correlation_id SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS jira_action_requests_tenant_idempotency
  ON jira_action_requests(tenant_id,idempotency_key);
CREATE TABLE IF NOT EXISTS jira_action_attempts (
  tenant_id text NOT NULL REFERENCES tenants(id),
  id text NOT NULL,
  action_id text NOT NULL,
  attempt_number integer NOT NULL,
  correlation_id text NOT NULL,
  status text NOT NULL,
  http_status integer,
  retry_after_ms integer,
  error_code text,
  started_at timestamptz NOT NULL,
  finished_at timestamptz NOT NULL,
  data jsonb NOT NULL,
  PRIMARY KEY (tenant_id,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS jira_action_attempts_action_number
  ON jira_action_attempts(tenant_id,action_id,attempt_number);
CREATE TABLE IF NOT EXISTS jira_webhook_deliveries (
  tenant_id text NOT NULL REFERENCES tenants(id),
  event_id text NOT NULL,
  body_hash text NOT NULL,
  correlation_id text NOT NULL,
  event_type text NOT NULL,
  status text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  data jsonb NOT NULL,
  PRIMARY KEY (tenant_id,event_id)
);
-- LIKE copies columns/indexes but not foreign keys. Add missing tenant references
-- without duplicating constraints when the matching schema already exists.
DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'profiles','accounts','leads','opportunities','activities','agent_runs',
    'agent_recommendations','approval_requests','tool_executions','audit_logs',
    'evaluation_cases','integration_connections','integration_events',
    'integration_action_requests','mock_connector_records','jira_oauth_connections',
    'jira_action_requests','jira_action_attempts','jira_webhook_deliveries'
  ] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conrelid=to_regclass(table_name)
        AND confrelid=to_regclass('tenants')
        AND contype='f'
    ) THEN
      EXECUTE format(
        'ALTER TABLE %I ADD FOREIGN KEY (tenant_id) REFERENCES tenants(id)',
        table_name
      );
    END IF;
  END LOOP;
END
$$;

-- The security-definer helper can inspect the membership row while membership RLS
-- remains enabled. Keep its owner non-login and prevent clients from calling it.
CREATE OR REPLACE FUNCTION revpilot_member_role(target_tenant text)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT role
  FROM tenant_memberships
  WHERE tenant_id = target_tenant
    AND user_id = current_setting('app.user_id', true)
    AND status = 'active'
$$;
REVOKE ALL ON FUNCTION revpilot_member_role(text) FROM PUBLIC;

ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_scope ON tenants;
DROP POLICY IF EXISTS tenant_member_read ON tenants;
DROP POLICY IF EXISTS tenant_bootstrap_insert ON tenants;
DROP POLICY IF EXISTS tenant_admin_update ON tenants;
CREATE POLICY tenant_member_read ON tenants FOR SELECT
  USING (id=current_setting('app.tenant_id',true) AND revpilot_member_role(id) IN ('member','admin'));
CREATE POLICY tenant_bootstrap_insert ON tenants FOR INSERT
  WITH CHECK (id=current_setting('app.tenant_id',true) AND nullif(current_setting('app.user_id',true),'') IS NOT NULL);
CREATE POLICY tenant_admin_update ON tenants FOR UPDATE
  USING (id=current_setting('app.tenant_id',true) AND revpilot_member_role(id)='admin')
  WITH CHECK (id=current_setting('app.tenant_id',true) AND revpilot_member_role(id)='admin');
ALTER TABLE tenant_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_memberships FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_membership_self ON tenant_memberships;
CREATE POLICY tenant_membership_self ON tenant_memberships
  USING (tenant_id=current_setting('app.tenant_id',true)
    AND user_id=current_setting('app.user_id',true))
  WITH CHECK (tenant_id=current_setting('app.tenant_id',true)
    AND user_id=current_setting('app.user_id',true)
    AND role=current_setting('app.role',true));

-- Ordinary tenant-owned records: an active membership is required for both reads
-- and writes. Every key and policy includes tenant_id.
ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE profiles FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_scope ON profiles;
CREATE POLICY tenant_scope ON profiles USING (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id) IN ('member','admin')) WITH CHECK (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id) IN ('member','admin'));
ALTER TABLE accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE accounts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_scope ON accounts;
CREATE POLICY tenant_scope ON accounts USING (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id) IN ('member','admin')) WITH CHECK (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id) IN ('member','admin'));
ALTER TABLE leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE leads FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_scope ON leads;
CREATE POLICY tenant_scope ON leads USING (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id) IN ('member','admin')) WITH CHECK (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id) IN ('member','admin'));
ALTER TABLE opportunities ENABLE ROW LEVEL SECURITY;
ALTER TABLE opportunities FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_scope ON opportunities;
CREATE POLICY tenant_scope ON opportunities USING (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id) IN ('member','admin')) WITH CHECK (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id) IN ('member','admin'));
ALTER TABLE activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE activities FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_scope ON activities;
CREATE POLICY tenant_scope ON activities USING (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id) IN ('member','admin')) WITH CHECK (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id) IN ('member','admin'));
ALTER TABLE agent_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_runs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_scope ON agent_runs;
CREATE POLICY tenant_scope ON agent_runs USING (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id) IN ('member','admin')) WITH CHECK (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id) IN ('member','admin'));
ALTER TABLE agent_recommendations ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_recommendations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_scope ON agent_recommendations;
CREATE POLICY tenant_scope ON agent_recommendations USING (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id) IN ('member','admin')) WITH CHECK (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id) IN ('member','admin'));
ALTER TABLE approval_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE approval_requests FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_scope ON approval_requests;
CREATE POLICY tenant_scope ON approval_requests USING (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id) IN ('member','admin')) WITH CHECK (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id) IN ('member','admin'));
ALTER TABLE tool_executions ENABLE ROW LEVEL SECURITY;
ALTER TABLE tool_executions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_scope ON tool_executions;
CREATE POLICY tenant_scope ON tool_executions USING (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id) IN ('member','admin')) WITH CHECK (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id) IN ('member','admin'));
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_scope ON audit_logs;
DROP POLICY IF EXISTS audit_member_read ON audit_logs;
DROP POLICY IF EXISTS audit_member_insert ON audit_logs;
CREATE POLICY audit_member_read ON audit_logs FOR SELECT
  USING (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id) IN ('member','admin'));
CREATE POLICY audit_member_insert ON audit_logs FOR INSERT
  WITH CHECK (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id) IN ('member','admin'));
ALTER TABLE evaluation_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE evaluation_cases FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_scope ON evaluation_cases;
CREATE POLICY tenant_scope ON evaluation_cases USING (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id) IN ('member','admin')) WITH CHECK (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id) IN ('member','admin'));
ALTER TABLE integration_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE integration_connections FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_scope ON integration_connections;
DROP POLICY IF EXISTS integration_connections_admin_write ON integration_connections;
CREATE POLICY tenant_scope ON integration_connections FOR SELECT USING (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id) IN ('member','admin'));
CREATE POLICY integration_connections_admin_write ON integration_connections FOR ALL
  USING (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id)='admin')
  WITH CHECK (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id)='admin');
ALTER TABLE integration_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE integration_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_scope ON integration_events;
DROP POLICY IF EXISTS integration_events_member_read ON integration_events;
DROP POLICY IF EXISTS integration_events_member_insert ON integration_events;
CREATE POLICY integration_events_member_read ON integration_events FOR SELECT
  USING (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id) IN ('member','admin'));
CREATE POLICY integration_events_member_insert ON integration_events FOR INSERT
  WITH CHECK (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id) IN ('member','admin'));
ALTER TABLE integration_action_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE integration_action_requests FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_scope ON integration_action_requests;
DROP POLICY IF EXISTS integration_action_member_read ON integration_action_requests;
DROP POLICY IF EXISTS integration_action_member_insert ON integration_action_requests;
DROP POLICY IF EXISTS integration_action_admin_update ON integration_action_requests;
CREATE POLICY integration_action_member_read ON integration_action_requests FOR SELECT
  USING (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id) IN ('member','admin'));
CREATE POLICY integration_action_member_insert ON integration_action_requests FOR INSERT
  WITH CHECK (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id) IN ('member','admin'));
CREATE POLICY integration_action_admin_update ON integration_action_requests FOR UPDATE
  USING (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id)='admin')
  WITH CHECK (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id)='admin');
ALTER TABLE mock_connector_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE mock_connector_records FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_scope ON mock_connector_records;
DROP POLICY IF EXISTS mock_records_member_read ON mock_connector_records;
DROP POLICY IF EXISTS mock_records_member_insert ON mock_connector_records;
DROP POLICY IF EXISTS mock_records_admin_update ON mock_connector_records;
CREATE POLICY mock_records_member_read ON mock_connector_records FOR SELECT
  USING (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id) IN ('member','admin'));
CREATE POLICY mock_records_member_insert ON mock_connector_records FOR INSERT
  WITH CHECK (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id) IN ('member','admin'));
CREATE POLICY mock_records_admin_update ON mock_connector_records FOR UPDATE
  USING (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id)='admin')
  WITH CHECK (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id)='admin');
ALTER TABLE jira_oauth_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE jira_oauth_connections FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS jira_connection_member_read ON jira_oauth_connections;
DROP POLICY IF EXISTS jira_connection_admin_write ON jira_oauth_connections;
CREATE POLICY jira_connection_member_read ON jira_oauth_connections FOR SELECT
  USING (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id) IN ('member','admin'));
CREATE POLICY jira_connection_admin_write ON jira_oauth_connections FOR ALL
  USING (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id)='admin')
  WITH CHECK (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id)='admin');
DROP POLICY IF EXISTS jira_connection_webhook_route_lookup ON jira_oauth_connections;
CREATE POLICY jira_connection_webhook_route_lookup ON jira_oauth_connections FOR SELECT
  USING (
    current_setting('app.webhook_route_lookup',true)='true'
    AND (
      cloud_id=NULLIF(current_setting('app.webhook_cloud_id',true),'')
      OR site_url=NULLIF(current_setting('app.webhook_site_origin',true),'')
    )
  );
DROP POLICY IF EXISTS jira_connection_webhook_health_update ON jira_oauth_connections;
DROP POLICY IF EXISTS jira_connection_webhook_health_select ON jira_oauth_connections;
CREATE POLICY jira_connection_webhook_health_select ON jira_oauth_connections FOR SELECT
  USING (tenant_id=current_setting('app.tenant_id',true) AND current_setting('app.webhook_verified',true)='true');
CREATE POLICY jira_connection_webhook_health_update ON jira_oauth_connections FOR UPDATE
  USING (tenant_id=current_setting('app.tenant_id',true) AND current_setting('app.webhook_verified',true)='true')
  WITH CHECK (tenant_id=current_setting('app.tenant_id',true) AND current_setting('app.webhook_verified',true)='true');
ALTER TABLE jira_action_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE jira_action_requests FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS jira_action_member_read ON jira_action_requests;
DROP POLICY IF EXISTS jira_action_member_insert ON jira_action_requests;
DROP POLICY IF EXISTS jira_action_admin_update ON jira_action_requests;
CREATE POLICY jira_action_member_read ON jira_action_requests FOR SELECT
  USING (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id) IN ('member','admin'));
CREATE POLICY jira_action_member_insert ON jira_action_requests FOR INSERT
  WITH CHECK (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id) IN ('member','admin'));
CREATE POLICY jira_action_admin_update ON jira_action_requests FOR UPDATE
  USING (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id)='admin')
  WITH CHECK (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id)='admin');
ALTER TABLE jira_action_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE jira_action_attempts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS jira_action_attempt_member_read ON jira_action_attempts;
DROP POLICY IF EXISTS jira_action_attempt_admin_insert ON jira_action_attempts;
CREATE POLICY jira_action_attempt_member_read ON jira_action_attempts FOR SELECT
  USING (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id) IN ('member','admin'));
CREATE POLICY jira_action_attempt_admin_insert ON jira_action_attempts FOR INSERT
  WITH CHECK (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id)='admin');
ALTER TABLE jira_webhook_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE jira_webhook_deliveries FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS jira_webhook_delivery_member_read ON jira_webhook_deliveries;
DROP POLICY IF EXISTS jira_webhook_delivery_verified_select ON jira_webhook_deliveries;
DROP POLICY IF EXISTS jira_webhook_delivery_verified_insert ON jira_webhook_deliveries;
CREATE POLICY jira_webhook_delivery_member_read ON jira_webhook_deliveries FOR SELECT
  USING (tenant_id=current_setting('app.tenant_id',true) AND revpilot_member_role(tenant_id) IN ('member','admin'));
CREATE POLICY jira_webhook_delivery_verified_select ON jira_webhook_deliveries FOR SELECT
  USING (tenant_id=current_setting('app.tenant_id',true) AND current_setting('app.webhook_verified',true)='true');
CREATE POLICY jira_webhook_delivery_verified_insert ON jira_webhook_deliveries FOR INSERT
  WITH CHECK (tenant_id=current_setting('app.tenant_id',true) AND current_setting('app.webhook_verified',true)='true');

-- Grant these privileges only to a server-side, non-owner customer runtime role;
-- never to browser roles or a provider-wide service credential.
GRANT SELECT, INSERT, UPDATE, DELETE ON
  tenants, tenant_memberships, profiles, accounts, leads, opportunities, activities,
  agent_runs, agent_recommendations, approval_requests, tool_executions, audit_logs,
  evaluation_cases, integration_connections, integration_events, integration_action_requests,
  mock_connector_records, jira_oauth_connections, jira_action_requests,
  jira_action_attempts, jira_webhook_deliveries
TO revpilot_customer;
GRANT USAGE ON SCHEMA public TO revpilot_customer;
GRANT EXECUTE ON FUNCTION revpilot_member_role(text) TO revpilot_customer;

-- Smoke-test outline for a separate transaction using the customer runtime role:
-- 1) SET LOCAL app.tenant_id/user_id/role to an active fixture membership.
-- 2) Confirm SELECT sees that tenant's row and not a second tenant's row.
-- 3) Confirm INSERT with another tenant_id is rejected.
-- 4) As role=member, confirm Jira connection writes and Jira action updates fail.
-- 5) As role=admin, confirm the same organization-scoped approval/update succeeds.
-- Roll back all fixture data after the test. Do not run as a table owner or
-- service role; those credentials bypass the policy boundary.
