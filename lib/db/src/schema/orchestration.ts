import { pgTable, primaryKey, jsonb, text, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { tenantsTable } from "./revpilot";

const documentColumns = () => ({
  tenantId: text("tenant_id").notNull().references(() => tenantsTable.id),
  id: text("id").notNull(),
  data: jsonb("data").$type<Record<string, unknown>>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const agentConfigurationsTable = pgTable("agent_configurations", documentColumns(), table => [
  primaryKey({ columns: [table.tenantId, table.id] }),
]);

export const workflowDefinitionsTable = pgTable("workflow_definitions", documentColumns(), table => [
  primaryKey({ columns: [table.tenantId, table.id] }),
]);

export const workflowRunsTable = pgTable("workflow_runs", documentColumns(), table => [
  primaryKey({ columns: [table.tenantId, table.id] }),
]);

export const workflowStepsTable = pgTable("workflow_steps", documentColumns(), table => [
  primaryKey({ columns: [table.tenantId, table.id] }),
]);

export const insertAgentConfigurationSchema = createInsertSchema(agentConfigurationsTable).omit({ createdAt: true });
export const insertWorkflowDefinitionSchema = createInsertSchema(workflowDefinitionsTable).omit({ createdAt: true });
export const insertWorkflowRunSchema = createInsertSchema(workflowRunsTable).omit({ createdAt: true });
export const insertWorkflowStepSchema = createInsertSchema(workflowStepsTable).omit({ createdAt: true });

export type InsertAgentConfiguration = z.infer<typeof insertAgentConfigurationSchema>;
export type InsertWorkflowDefinition = z.infer<typeof insertWorkflowDefinitionSchema>;
export type InsertWorkflowRun = z.infer<typeof insertWorkflowRunSchema>;
export type InsertWorkflowStep = z.infer<typeof insertWorkflowStepSchema>;
