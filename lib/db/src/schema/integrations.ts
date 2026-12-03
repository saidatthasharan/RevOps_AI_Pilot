import { pgTable, text, jsonb, timestamp, primaryKey, uniqueIndex, integer } from "drizzle-orm/pg-core";
import { tenantsTable } from "./revpilot";

const documentColumns = () => ({
  tenantId: text("tenant_id").notNull().references(() => tenantsTable.id),
  id: text("id").notNull(),
  data: jsonb("data").$type<Record<string, unknown>>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const integrationConnectionsTable = pgTable("integration_connections", {
  ...documentColumns(),
  connectorId: text("connector_id").notNull(),
}, table => [
  primaryKey({ columns: [table.tenantId, table.id] }),
  uniqueIndex("integration_connections_tenant_connector").on(table.tenantId, table.connectorId),
]);

// Non-secret connector setup metadata only. Provider tokens are deliberately
// excluded until a managed encrypted credential vault is implemented.
export const integrationProviderSetupsTable = pgTable("integration_provider_setups", {
  tenantId: text("tenant_id").notNull().references(() => tenantsTable.id),
  connectorId: text("connector_id").notNull(),
  data: jsonb("data").$type<Record<string, unknown>>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, table => [
  primaryKey({ columns: [table.tenantId, table.connectorId] }),
]);

export const integrationEventsTable = pgTable("integration_events", documentColumns(), table => [
  primaryKey({ columns: [table.tenantId, table.id] }),
]);

export const jiraWebhookDeliveriesTable = pgTable("jira_webhook_deliveries", {
  tenantId: text("tenant_id").notNull().references(() => tenantsTable.id),
  eventId: text("event_id").notNull(),
  bodyHash: text("body_hash").notNull(),
  correlationId: text("correlation_id").notNull(),
  eventType: text("event_type").notNull(),
  status: text("status").notNull(),
  receivedAt: timestamp("received_at", { withTimezone: true }).defaultNow().notNull(),
  data: jsonb("data").$type<Record<string, unknown>>().notNull(),
}, table => [
  primaryKey({ columns: [table.tenantId, table.eventId] }),
]);

export const integrationActionRequestsTable = pgTable("integration_action_requests", {
  ...documentColumns(),
  idempotencyKey: text("idempotency_key").notNull(),
}, table => [
  primaryKey({ columns: [table.tenantId, table.id] }),
  uniqueIndex("integration_actions_tenant_idempotency").on(table.tenantId, table.idempotencyKey),
]);

export const mockConnectorRecordsTable = pgTable("mock_connector_records", {
  ...documentColumns(),
  idempotencyKey: text("idempotency_key").notNull(),
}, table => [
  primaryKey({ columns: [table.tenantId, table.id] }),
  uniqueIndex("mock_connector_records_tenant_idempotency").on(table.tenantId, table.idempotencyKey),
]);

// Live provider tokens are stored separately from the demo preference documents.
// Only ciphertext is persisted; these columns are never included in API responses.
export const jiraOAuthConnectionsTable = pgTable("jira_oauth_connections", {
  tenantId: text("tenant_id").notNull().references(() => tenantsTable.id),
  connectorId: text("connector_id").notNull().default("jira"),
  accessTokenCiphertext: text("access_token_ciphertext"),
  refreshTokenCiphertext: text("refresh_token_ciphertext"),
  tokenExpiresAt: timestamp("token_expires_at", { withTimezone: true }),
  scopes: jsonb("scopes").$type<string[]>().notNull(),
  cloudId: text("cloud_id").notNull(),
  siteUrl: text("site_url").notNull(),
  siteName: text("site_name").notNull(),
  connectedBy: text("connected_by").notNull(),
  webhookSecretCiphertext: text("webhook_secret_ciphertext"),
  healthStatus: text("health_status").notNull().default("unknown"),
  healthUpdatedAt: timestamp("health_updated_at", { withTimezone: true }).defaultNow().notNull(),
  lastSuccessfulAt: timestamp("last_successful_at", { withTimezone: true }),
  lastError: text("last_error"),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, table => [
  primaryKey({ columns: [table.tenantId, table.connectorId] }),
]);

export const jiraActionRequestsTable = pgTable("jira_action_requests", {
  ...documentColumns(),
  requestedBy: text("requested_by").notNull(),
  payloadHash: text("payload_hash").notNull(),
  status: text("status").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  idempotencyKey: text("idempotency_key").notNull(),
  correlationId: text("correlation_id").notNull(),
  attempts: integer("attempts").notNull().default(0),
  lastError: text("last_error"),
  retryAfterAt: timestamp("retry_after_at", { withTimezone: true }),
  approvedBy: text("approved_by"),
  result: jsonb("result").$type<Record<string, unknown> | null>(),
  errorCode: text("error_code"),
}, table => [
  primaryKey({ columns: [table.tenantId, table.id] }),
  uniqueIndex("jira_action_requests_tenant_idempotency").on(table.tenantId, table.idempotencyKey),
]);

export const jiraActionAttemptsTable = pgTable("jira_action_attempts", {
  tenantId: text("tenant_id").notNull().references(() => tenantsTable.id),
  id: text("id").notNull(),
  actionId: text("action_id").notNull(),
  attemptNumber: integer("attempt_number").notNull(),
  correlationId: text("correlation_id").notNull(),
  status: text("status").notNull(),
  httpStatus: integer("http_status"),
  retryAfterMs: integer("retry_after_ms"),
  errorCode: text("error_code"),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
  finishedAt: timestamp("finished_at", { withTimezone: true }).notNull(),
  data: jsonb("data").$type<Record<string, unknown>>().notNull(),
}, table => [
  primaryKey({ columns: [table.tenantId, table.id] }),
  uniqueIndex("jira_action_attempts_action_number").on(table.tenantId, table.actionId, table.attemptNumber),
]);
