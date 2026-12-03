import { pool } from "@workspace/db";
import { JiraConnectorError } from "./jira";

export type ClerkOrganizationAuth = {
  userId?: string | null;
  orgId?: string | null;
  orgRole?: string | null;
};

export type TenantPrincipal = {
  tenantId: string;
  userId: string;
  role: "member" | "admin";
  sourceRole: string;
};

export function mapClerkOrganizationRole(orgRole: string | null | undefined): TenantPrincipal["role"] {
  if (!orgRole || !orgRole.startsWith("org:")) {
    throw new JiraConnectorError(403, "organization_role_required", "A verified organization membership is required.");
  }
  return orgRole === "org:admin" ? "admin" : "member";
}

/**
 * Clerk's verified organization claims are the source of tenant and role context.
 * Synchronize that mapping before any customer data operation; request fields are
 * never accepted as tenant or role selectors.
 */
export async function resolveTenantPrincipal(auth: ClerkOrganizationAuth): Promise<TenantPrincipal> {
  if (!auth.userId || !auth.orgId) {
    throw new JiraConnectorError(401, "organization_sign_in_required", "Sign in through an organization before using customer data.");
  }
  const role = mapClerkOrganizationRole(auth.orgRole);
  const sourceRole = auth.orgRole!;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "SELECT set_config('app.tenant_id',$1,true), set_config('app.user_id',$2,true), set_config('app.role',$3,true)",
      [auth.orgId, auth.userId, role],
    );
    await client.query(
      "INSERT INTO tenants (id,name,data) VALUES ($1,$2,$3) ON CONFLICT (id) DO NOTHING",
      [auth.orgId, `Organization ${auth.orgId}`, {}],
    );
    const result = await client.query(
      `INSERT INTO tenant_memberships (tenant_id,user_id,role,status,source_role,updated_at)
       VALUES ($1,$2,$3,'active',$4,NOW())
       ON CONFLICT (tenant_id,user_id) DO UPDATE SET
         role=EXCLUDED.role, source_role=EXCLUDED.source_role, updated_at=NOW()
       WHERE tenant_memberships.status='active'
       RETURNING tenant_id,user_id,role`,
      [auth.orgId, auth.userId, role, sourceRole],
    );
    if (!result.rowCount) {
      throw new JiraConnectorError(403, "organization_membership_suspended", "This organization membership is suspended.");
    }
    await client.query("COMMIT");
    return { tenantId: auth.orgId, userId: auth.userId, role, sourceRole };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function assertActiveTenantAdmin(tenantId: string, userId: string) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "SELECT set_config('app.tenant_id',$1,true), set_config('app.user_id',$2,true)",
      [tenantId, userId],
    );
    const result = await client.query(
      "SELECT role FROM tenant_memberships WHERE tenant_id=$1 AND user_id=$2 AND status='active'",
      [tenantId, userId],
    );
    if (result.rows[0]?.role !== "admin") {
      throw new JiraConnectorError(403, "organization_admin_required", "An active organization admin membership is required.");
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
