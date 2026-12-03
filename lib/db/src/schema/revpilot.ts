import { pgTable, text, jsonb, timestamp, primaryKey, uniqueIndex, check } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { sql } from "drizzle-orm";

export const tenantsTable = pgTable("tenants", {
  id: text("id").primaryKey(), name: text("name").notNull(),
  data: jsonb("data").$type<Record<string, unknown>>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});
export const tenantMembershipsTable = pgTable("tenant_memberships", {
  tenantId: text("tenant_id").notNull().references(() => tenantsTable.id),
  userId: text("user_id").notNull(),
  role: text("role").notNull(),
  status: text("status").notNull().default("active"),
  sourceRole: text("source_role").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, t => [
  primaryKey({ columns: [t.tenantId, t.userId] }),
  check("tenant_memberships_role_check", sql`${t.role} IN ('member', 'admin')`),
  check("tenant_memberships_status_check", sql`${t.status} IN ('active', 'suspended')`),
]);
// JSONB documents preserve typed API domain records; tenant/id and operational keys
// are relational/indexed. A normalised Supabase migration is documented separately.
const columns = () => ({
  tenantId: text("tenant_id").notNull().references(() => tenantsTable.id),
  id: text("id").notNull(),
  data: jsonb("data").$type<Record<string, unknown>>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});
export const profilesTable = pgTable("profiles", columns(), t => [primaryKey({ columns: [t.tenantId, t.id] })]);
export const accountsTable = pgTable("accounts", columns(), t => [primaryKey({ columns: [t.tenantId, t.id] })]);
export const leadsTable = pgTable("leads", columns(), t => [primaryKey({ columns: [t.tenantId, t.id] })]);
export const opportunitiesTable = pgTable("opportunities", columns(), t => [primaryKey({ columns: [t.tenantId, t.id] })]);
export const activitiesTable = pgTable("activities", { ...columns(), idempotencyKey: text("idempotency_key") }, t => [
  primaryKey({ columns: [t.tenantId, t.id] }),
  uniqueIndex("activities_tenant_idempotency").on(t.tenantId, t.idempotencyKey),
]);
export const agentRunsTable = pgTable("agent_runs", columns(), t => [primaryKey({ columns: [t.tenantId, t.id] })]);
export const recommendationsTable = pgTable("agent_recommendations", columns(), t => [primaryKey({ columns: [t.tenantId, t.id] })]);
export const approvalsTable = pgTable("approval_requests", columns(), t => [primaryKey({ columns: [t.tenantId, t.id] })]);
export const toolsTable = pgTable("tool_executions", columns(), t => [primaryKey({ columns: [t.tenantId, t.id] })]);
export const auditTable = pgTable("audit_logs", columns(), t => [primaryKey({ columns: [t.tenantId, t.id] })]);
export const evaluationsTable = pgTable("evaluation_cases", columns(), t => [primaryKey({ columns: [t.tenantId, t.id] })]);
export const insertTenantSchema = createInsertSchema(tenantsTable);
export const insertOpportunitySchema = createInsertSchema(opportunitiesTable);
export const insertApprovalSchema = createInsertSchema(approvalsTable);
export type Tenant = typeof tenantsTable.$inferSelect;
