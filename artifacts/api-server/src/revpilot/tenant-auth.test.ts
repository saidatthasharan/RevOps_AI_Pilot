import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pool } from "@workspace/db";
import { mapClerkOrganizationRole, resolveTenantPrincipal } from "./tenant-auth";

test("organization admins map to approvers and all other organization roles stay least-privilege", () => {
  assert.equal(mapClerkOrganizationRole("org:admin"), "admin");
  assert.equal(mapClerkOrganizationRole("org:member"), "member");
  assert.equal(mapClerkOrganizationRole("org:custom:analyst"), "member");
});

test("missing or non-organization roles cannot receive a tenant role", () => {
  for (const role of [null, undefined, "", "admin", "member"]) {
    assert.throws(() => mapClerkOrganizationRole(role), /verified organization membership/i);
  }
});

test("verified organization claims synchronize least-privilege tenant memberships", async () => {
  const tenantId = `membership-test-${randomUUID()}`;
  const suspendedTenantId = `membership-test-${randomUUID()}`;
  const userId = `membership-user-${randomUUID()}`;
  try {
    const member = await resolveTenantPrincipal({ orgId: tenantId, userId, orgRole: "org:member" });
    assert.equal(member.tenantId, tenantId);
    assert.equal(member.userId, userId);
    assert.equal(member.role, "member");
    assert.equal(member.sourceRole, "org:member");

    const admin = await resolveTenantPrincipal({ orgId: tenantId, userId, orgRole: "org:admin" });
    assert.equal(admin.role, "admin");
    const stored = await pool.query(
      "SELECT role,source_role FROM tenant_memberships WHERE tenant_id=$1 AND user_id=$2",
      [tenantId, userId],
    );
    assert.deepEqual(stored.rows[0], { role: "admin", source_role: "org:admin" });

    await pool.query("INSERT INTO tenants (id,name,data) VALUES ($1,$2,$3)", [suspendedTenantId, "Suspended test", {}]);
    await pool.query(
      "INSERT INTO tenant_memberships (tenant_id,user_id,role,status,source_role) VALUES ($1,$2,'member','suspended','org:member')",
      [suspendedTenantId, userId],
    );
    await assert.rejects(
      resolveTenantPrincipal({ orgId: suspendedTenantId, userId, orgRole: "org:member" }),
      /membership is suspended/i,
    );
  } finally {
    await pool.query("DELETE FROM tenant_memberships WHERE tenant_id=ANY($1::text[])", [[tenantId, suspendedTenantId]]);
    await pool.query("DELETE FROM tenants WHERE id=ANY($1::text[])", [[tenantId, suspendedTenantId]]);
  }
});

test.after(async () => { await pool.end(); });
