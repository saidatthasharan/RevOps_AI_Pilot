import { createHmac, timingSafeEqual } from "node:crypto";
import { CreateIntegrationActionBody, GetIntegrationsResponse, SaveMyMarkSetupBody } from "@workspace/api-zod";
import { z } from "zod";
import { audit, findScoped, hashAction, id, requireApprover, requireSalesPersona } from "./controller";
import { DAY, DomainError, type Context, type IntegrationAction, type IntegrationProviderSetup, type State } from "./types";

type ConnectorCategory = "work_management" | "crm" | "erp" | "productivity";
type ConnectionStatus = "demo_mock" | "scaffolded" | "credentials_required" | "connected" | "live_verified" | "error" | "disconnected";
type ConnectorOperation = {
  id: string;
  label: string;
  access: "read" | "write" | "webhook";
  availability: ConnectionStatus;
  requiresApproval: boolean;
  demoAvailable: boolean;
  disabledInDemo: boolean;
};
type ConnectorDefinition = {
  id: string;
  name: string;
  category: ConnectorCategory;
  readiness: "demo_mock" | "architecture_ready" | "connect_required";
  connectionStatus: ConnectionStatus;
  description: string;
  capabilities: string[];
  operations: ConnectorOperation[];
  setupRequirements: string[];
  requiredScopes: string[];
  mockAvailable: boolean;
  mockWriteAllowed: boolean;
};
type CreateActionInput = z.infer<typeof CreateIntegrationActionBody>;
type MyMarkSetupInput = z.infer<typeof SaveMyMarkSetupBody>;

const taskOperations = (availability: ConnectionStatus, demoAvailable: boolean, itemLabel: string): ConnectorOperation[] => [
  { id: "records.read", label: "Read tasks and issues", access: "read", availability, requiresApproval: false, demoAvailable, disabledInDemo: false },
  { id: "records.create", label: `Create ${itemLabel}`, access: "write", availability, requiresApproval: true, demoAvailable, disabledInDemo: !demoAvailable },
  { id: "records.update", label: "Update owner, priority, due date or status", access: "write", availability, requiresApproval: true, demoAvailable, disabledInDemo: !demoAvailable },
  { id: "events.receive", label: "Receive status events", access: "webhook", availability, requiresApproval: false, demoAvailable: false, disabledInDemo: true },
];
const crmOperations = (availability: ConnectionStatus, demoAvailable: boolean): ConnectorOperation[] => [
  { id: "records.read", label: "Read accounts, contacts and opportunities", access: "read", availability, requiresApproval: false, demoAvailable, disabledInDemo: false },
  { id: "activity.create", label: "Create a CRM activity", access: "write", availability, requiresApproval: true, demoAvailable, disabledInDemo: !demoAvailable },
  { id: "events.receive", label: "Receive CRM change events", access: "webhook", availability, requiresApproval: false, demoAvailable: false, disabledInDemo: true },
];
const erpOperations = (availability: ConnectionStatus, label: string): ConnectorOperation[] => [
  { id: "records.read", label: `Read approved ${label} records`, access: "read", availability, requiresApproval: false, demoAvailable: false, disabledInDemo: false },
  { id: "records.write", label: "Write business or financial records", access: "write", availability, requiresApproval: true, demoAvailable: false, disabledInDemo: true },
  { id: "events.receive", label: "Receive signed business events", access: "webhook", availability, requiresApproval: false, demoAvailable: false, disabledInDemo: true },
];

export const CONNECTOR_REGISTRY: readonly ConnectorDefinition[] = [
  { id: "clickup", name: "ClickUp", category: "work_management", readiness: "demo_mock", connectionStatus: "demo_mock", description: "Create and track synthetic tasks linked to CRM deals.", capabilities: ["Create and update tasks", "Link an account or opportunity", "Assign an owner", "Set priority and due date", "Track task status"], operations: taskOperations("demo_mock", true, "tasks"), setupRequirements: ["Live use requires workspace authorization, OAuth app setup and customer-approved scopes."], requiredScopes: ["Read tasks and spaces", "Create and update tasks"], mockAvailable: true, mockWriteAllowed: true },
  { id: "jira", name: "Jira Cloud", category: "work_management", readiness: "connect_required", connectionStatus: "credentials_required", description: "Read Jira Cloud issues and request issue changes after organization authorization and human approval.", capabilities: ["Read Jira issues", "Create or update approved issues", "Verify saved issue content"], operations: taskOperations("credentials_required", true, "issues or epics"), setupRequirements: ["The separate live Jira connection uses the organization's Atlassian OAuth grant. Configure its OAuth app and server secrets; shared demo settings do not connect it."], requiredScopes: ["Read issues (read:jira-work; separate grant)", "Create and update issues (write:jira-work; optional grant)"], mockAvailable: true, mockWriteAllowed: true },
  { id: "salesforce", name: "Salesforce", category: "crm", readiness: "demo_mock", connectionStatus: "demo_mock", description: "Synthetic-only CRM account, opportunity and activity workflows.", capabilities: ["Read synthetic accounts and opportunities", "Create an approved synthetic activity", "Track simulated CRM changes"], operations: crmOperations("demo_mock", true), setupRequirements: ["Live use is not implemented; customer Salesforce org, OAuth app approval and field-level permissions are future requirements."], requiredScopes: ["Future: read selected account and opportunity fields", "Future: create activities only when approved"], mockAvailable: true, mockWriteAllowed: true },
  { id: "hubspot", name: "HubSpot", category: "crm", readiness: "demo_mock", connectionStatus: "demo_mock", description: "Synthetic-only contacts, companies, deals and activity workflows.", capabilities: ["Read synthetic companies and deals", "Create an approved synthetic activity", "Track simulated CRM changes"], operations: crmOperations("demo_mock", true), setupRequirements: ["Live use is not implemented; customer HubSpot app approval and least-privilege scopes are future requirements."], requiredScopes: ["Future: read selected companies and deals", "Future: create activities only when approved"], mockAvailable: true, mockWriteAllowed: true },
  { id: "dynamics-crm", name: "Microsoft Dynamics 365 Sales", category: "crm", readiness: "demo_mock", connectionStatus: "demo_mock", description: "Synthetic-only Microsoft CRM account, opportunity and activity workflows.", capabilities: ["Read synthetic accounts and opportunities", "Create an approved synthetic activity", "Track simulated CRM changes"], operations: crmOperations("demo_mock", true), setupRequirements: ["Live use is not implemented; customer Entra app registration and Dataverse roles are future requirements."], requiredScopes: ["Future: read selected accounts and opportunities", "Future: create activities only when approved"], mockAvailable: true, mockWriteAllowed: true },
  { id: "zoho-crm", name: "Zoho CRM", category: "crm", readiness: "architecture_ready", connectionStatus: "scaffolded", description: "Extensible CRM connector slot for a common industry system.", capabilities: ["Read CRM records after implementation", "Approved activity writes after implementation"], operations: crmOperations("scaffolded", false), setupRequirements: ["OAuth app setup, customer scopes and a tested provider adapter are not yet implemented."], requiredScopes: ["Read CRM records", "Write activities only when approved"], mockAvailable: false, mockWriteAllowed: false },
  { id: "sap-s4", name: "SAP S/4HANA", category: "erp", readiness: "architecture_ready", connectionStatus: "scaffolded", description: "Read-only ERP order, finance, inventory and fulfilment context after future implementation.", capabilities: ["Read selected business records after implementation", "Future controlled workflows"], operations: erpOperations("scaffolded", "SAP"), setupRequirements: ["Customer SAP landscape, integration platform, service identity and security review required; no adapter is implemented."], requiredScopes: ["Read-only, customer-selected business objects"], mockAvailable: false, mockWriteAllowed: false },
  { id: "oracle-erp", name: "Oracle Fusion Cloud ERP", category: "erp", readiness: "architecture_ready", connectionStatus: "scaffolded", description: "Read-only ERP finance, procurement, order and fulfilment context after future implementation.", capabilities: ["Read selected business records after implementation", "Future controlled workflows"], operations: erpOperations("scaffolded", "Oracle"), setupRequirements: ["Customer Oracle tenant, OAuth client, role mapping and security review required; no adapter is implemented."], requiredScopes: ["Read-only, customer-selected business objects"], mockAvailable: false, mockWriteAllowed: false },
  { id: "netsuite", name: "NetSuite", category: "erp", readiness: "architecture_ready", connectionStatus: "scaffolded", description: "Read-only ERP order, finance, inventory and fulfilment context after future implementation.", capabilities: ["Read selected business records after implementation", "Future controlled workflows"], operations: erpOperations("scaffolded", "NetSuite"), setupRequirements: ["Customer account, integration record, token permissions and least-privilege review required; no adapter is implemented."], requiredScopes: ["Read-only, customer-selected business objects"], mockAvailable: false, mockWriteAllowed: false },
  { id: "dynamics-business-central", name: "Dynamics 365 Business Central", category: "erp", readiness: "architecture_ready", connectionStatus: "scaffolded", description: "Read-only Business Central order, inventory and finance context after future implementation.", capabilities: ["Read selected business records after implementation", "Future controlled workflows"], operations: erpOperations("scaffolded", "Business Central"), setupRequirements: ["Customer Entra app registration, environment and delegated permissions required; no adapter is implemented."], requiredScopes: ["Read-only, customer-selected business objects"], mockAvailable: false, mockWriteAllowed: false },
  { id: "dynamics-finance-operations", name: "Dynamics 365 Finance & Operations", category: "erp", readiness: "architecture_ready", connectionStatus: "scaffolded", description: "Read-only finance, procurement, inventory and fulfilment context after future implementation.", capabilities: ["Read selected business records after implementation", "Future controlled workflows"], operations: erpOperations("scaffolded", "Finance & Operations"), setupRequirements: ["Customer tenant, Entra app, data entities and security-role review required; no adapter is implemented."], requiredScopes: ["Read-only, customer-selected business objects"], mockAvailable: false, mockWriteAllowed: false },
  { id: "microsoft-365", name: "Microsoft 365 (Graph)", category: "productivity", readiness: "architecture_ready", connectionStatus: "scaffolded", description: "Future approved workflows across Outlook, Teams and SharePoint/OneDrive.", capabilities: ["Read selected productivity context after implementation", "Send approved notifications after implementation", "Future document-source integration"], operations: [
    { id: "outlook.read", label: "Read selected Outlook context", access: "read", availability: "scaffolded", requiresApproval: false, demoAvailable: false, disabledInDemo: false },
    { id: "teams.notify", label: "Send a Teams notification", access: "write", availability: "scaffolded", requiresApproval: true, demoAvailable: false, disabledInDemo: true },
    { id: "sharepoint.read", label: "Read approved SharePoint/OneDrive sources", access: "read", availability: "scaffolded", requiresApproval: false, demoAvailable: false, disabledInDemo: false },
  ], setupRequirements: ["Entra app registration, customer admin consent and least-privilege Graph permissions are required; no Microsoft 365 adapter is implemented."], requiredScopes: ["Future: selected Outlook/Teams/SharePoint Graph permissions"], mockAvailable: false, mockWriteAllowed: false },
  { id: "mymark-erp-ops", name: "MyMark ERP Ops", category: "erp", readiness: "architecture_ready", connectionStatus: "scaffolded", description: "First-party machine-to-machine ERP context and approval-bound work-item commands.", capabilities: ["Read projects, tasks, commitments, customers and order status after upstream support", "Submit approved work-item commands after upstream support", "Receive signed organization-scoped events"], operations: [
    ...erpOperations("scaffolded", "MyMark"),
    { id: "work_items.create", label: "Create a work item after approval", access: "write", availability: "scaffolded", requiresApproval: true, demoAvailable: false, disabledInDemo: true },
  ], setupRequirements: ["MyMark must add organization-scoped service principals, revocable scoped tokens, signed webhooks and idempotent commands. See the M2M contract. No handshake has been attempted."], requiredScopes: ["projects:read", "tasks:read", "commitments:read", "customers:read", "orders:read", "work_items:create"], mockAvailable: false, mockWriteAllowed: false },
] as const;

const workflowDefinitions = [
  { id: "stalled-opportunity-to-work-item", name: "Stalled deal → project task", description: "After review, create a Jira issue or ClickUp task linked to the synthetic account and opportunity.", categories: ["work_management"], status: "Synthetic approval flow for both; live Jira Cloud writes use organization approval." },
  { id: "approved-sales-followup-to-crm", name: "Approved follow-up → CRM activity", description: "Record the approved sales follow-up as a simulated CRM activity; never sends an email.", categories: ["crm"], status: "Current recovery workflow is simulated; live CRM writes are not connected." },
  { id: "customer-commitment-to-work", name: "Customer commitment → delivery work", description: "A future workflow could track a confirmed customer commitment in project management.", categories: ["crm", "work_management"], status: "Configuration required; no live sync." },
  { id: "erp-exception-to-task", name: "ERP delivery exception → work item", description: "A future workflow could turn an ERP delivery exception into a linked Jira issue or ClickUp task.", categories: ["erp", "work_management"], status: "Configurable concept; ERP reads and target-system connections are not available." },
  { id: "approved-commitment-to-mymark", name: "Approved commitment → MyMark work item", description: "A future approved command could create a MyMark project work item linked to the source customer commitment.", categories: ["crm", "erp"], status: "M2M contract only; MyMark service-principal and command support are not available." },
  { id: "approved-update-to-teams", name: "Approved update → Teams notification", description: "A future approved workflow could notify an operations channel about a verified business change.", categories: ["productivity"], status: "Microsoft Graph adapter and app registration are not available; no message is sent." },
  { id: "order-fulfilment-visibility", name: "Order fulfilment visibility", description: "A future workflow could read order and fulfilment status from an ERP.", categories: ["erp", "work_management"], status: "Read-only design concept; no ERP connection." },
  { id: "inventory-risk-monitor", name: "Inventory risk monitor", description: "A future workflow could surface low inventory to sales and delivery teams.", categories: ["erp"], status: "Read-only design concept; no ERP connection." },
  { id: "pricing-review", name: "Pricing review request", description: "A future workflow could route a pricing exception for human review.", categories: ["erp", "crm"], status: "Financial and pricing writes are disabled in demo mode." },
] as const;

const defaultBusinessConfig = {
  industry: "Technology",
  modules: ["Sales recovery", "Lead intelligence", "Project delivery"],
  planEntitlements: ["Sales recovery", "Lead intelligence"],
  workflows: ["stalled-opportunity-to-work-item"],
  userRoles: ["Sales Rep", "Sales Manager / Approver"],
  usageLimits: { activeUsers: 10, activeWorkflows: 1, monthlyRuns: 500 },
  planName: "Illustrative starter",
  packagingDimensions: ["Modules", "Connected systems", "Active workflows", "Users", "Monthly runs"],
  pricingNote: "Illustrative configuration only. No prices, billing or validated packaging are configured.",
};

const supportedActionKinds: Record<string, readonly string[]> = {
  clickup: ["create_task", "update_task"],
  jira: ["create_issue", "create_epic", "update_issue", "update_epic"],
  salesforce: ["update_crm_note"],
  hubspot: ["update_crm_note"],
  "dynamics-crm": ["update_crm_note"],
};

export const initialBusinessConfig = () => structuredClone(defaultBusinessConfig);
export const integrationWorkflows = workflowDefinitions;
const definition = (connectorId: string) => CONNECTOR_REGISTRY.find(connector => connector.id === connectorId);
const preferencesFor = (state: State, connectorId: string) => state.integrationPreferences.find(p => p.tenantId === state.tenantId && p.connectorId === connectorId);
const providerSetupFor = (state: State, connectorId: string) => state.providerSetups.find(p => p.tenantId === state.tenantId && p.connectorId === connectorId);
const defaultMyMarkSetup = (tenantId: string): IntegrationProviderSetup & { id: string; tenantId: string } => ({
  id: "mymark-erp-ops",
  tenantId,
  connectorId: "mymark-erp-ops",
  apiBaseUrl: null,
  servicePrincipalId: null,
  scopes: ["projects:read", "tasks:read", "commitments:read"],
  eventSubscriptions: ["project.updated", "task.updated", "commitment.updated"],
  fieldMappings: [],
  enabled: false,
  connectionStatus: "scaffolded",
  credentialStatus: "not_provisioned",
  lastHandshakeAt: null,
  lastSuccessfulSync: null,
  health: "Not configured",
  lastError: null,
  updatedAt: null,
  notice: "Setup metadata only. No service token is accepted or stored, no network request is made, and no authenticated connection exists.",
});
const myMarkSetupFor = (state: State) => providerSetupFor(state, "mymark-erp-ops") ?? defaultMyMarkSetup(state.tenantId);
const publicMyMarkSetup = (setup: IntegrationProviderSetup) => ({
  connectorId: setup.connectorId,
  apiBaseUrl: setup.apiBaseUrl,
  servicePrincipalId: setup.servicePrincipalId,
  scopes: setup.scopes,
  eventSubscriptions: setup.eventSubscriptions,
  fieldMappings: setup.fieldMappings,
  enabled: setup.enabled,
  connectionStatus: setup.connectionStatus,
  credentialStatus: setup.credentialStatus,
  lastHandshakeAt: setup.lastHandshakeAt,
  lastSuccessfulSync: setup.lastSuccessfulSync,
  health: setup.health,
  lastError: setup.lastError,
  updatedAt: setup.updatedAt,
  notice: setup.notice,
});
const validateFieldMappings = (mappings: MyMarkSetupInput["fieldMappings"]) => {
  if (mappings.length > 40) throw new DomainError(400, "A connector can have at most 40 field mappings");
  const sources = new Set<string>();
  return mappings.map(({ sourceField, targetField }) => {
    const source = sourceField.trim();
    const target = targetField.trim();
    if (!source || !target || source.length > 120 || target.length > 120) {
      throw new DomainError(400, "Field mapping names must be between 1 and 120 characters");
    }
    if (sources.has(source)) throw new DomainError(400, `Field ${source} is mapped more than once`);
    sources.add(source);
    return { sourceField: source, targetField: target };
  });
};
const event = (state: State, connectorId: string, kind: string, status: string, detail: string, correlationId: string) => {
  state.integrationEvents.push({ id: id("int-event"), tenantId: state.tenantId, connectorId, kind, status, timestamp: new Date().toISOString(), detail, correlationId });
};

export function getIntegrations(state: State, context: Context) {
  // Fill additive fields for documents persisted by earlier demo builds.
  for (const action of state.integrationActions) {
    action.payload.workItemId ??= null;
    action.payload.status ??= "Open";
  }
  for (const item of state.mockWorkItems) {
    item.payload.workItemId ??= null;
    item.status ??= (item.payload.status ?? "Open") as State["mockWorkItems"][number]["status"];
    item.updatedAt ??= item.timestamp;
    item.payload.status ??= item.status;
  }
  const myMarkSetup = myMarkSetupFor(state);
  const endpointConfigured = Boolean(myMarkSetup.apiBaseUrl && myMarkSetup.servicePrincipalId);
  const myMarkConnectionStatus = endpointConfigured ? "credentials_required" : "scaffolded";
  const connectors = CONNECTOR_REGISTRY.map(entry => {
    const pref = preferencesFor(state, entry.id);
    const tests = state.integrationEvents.filter(e => e.tenantId === context.tenantId && e.connectorId === entry.id && e.kind === "mock_test").sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    const latestTest = tests[0];
    return {
      ...entry,
      connectionStatus: entry.id === "mymark-erp-ops" ? myMarkConnectionStatus : entry.connectionStatus,
      fieldMappings: pref?.fieldMappings ?? [],
      liveVerified: false,
      enabled: pref?.enabled ?? false,
      readEnabled: pref?.readEnabled ?? false,
      writeEnabled: Boolean(pref?.writeEnabled && entry.mockWriteAllowed && entry.category !== "erp"),
      workflows: pref?.workflows ?? [],
      lastTestAt: latestTest?.timestamp ?? null,
      lastTestStatus: latestTest?.status === "Succeeded" ? "Mock test passed (synthetic)" : latestTest?.status === "Failed" ? "Mock test failed" : "Not tested",
      lastSuccessfulSync: null,
      syncDirection: pref?.enabled ? pref.readEnabled && pref.writeEnabled ? "Mock read/write enabled" : pref.readEnabled ? "Mock read only" : pref.writeEnabled ? "Mock writes (approval required)" : "No permissions enabled" : "Not configured",
      dataFreshness: "No live sync; synthetic examples only",
      health: latestTest?.status === "Succeeded" ? "Mock healthy (synthetic test)" : latestTest?.status === "Failed" ? "Mock test failed" : pref?.enabled ? "Mock not tested" : "Not configured",
      lastError: latestTest?.status === "Failed" ? latestTest.detail : null,
      retryCount: state.integrationEvents.filter(e => e.tenantId === context.tenantId && e.connectorId === entry.id && e.kind === "mock_action_retry").length,
    };
  });
  return GetIntegrationsResponse.parse({
    connectors,
    events: state.integrationEvents.filter(e => e.tenantId === context.tenantId).slice(-40).reverse(),
    actions: state.integrationActions.filter(a => a.tenantId === context.tenantId).slice(-40).reverse(),
    workItems: state.mockWorkItems.filter(w => w.tenantId === context.tenantId).slice(-40).reverse(),
    workflows: workflowDefinitions,
    providerSetups: [publicMyMarkSetup({ ...myMarkSetup, connectionStatus: myMarkConnectionStatus })],
    businessConfig: state.businessConfig ?? initialBusinessConfig(),
    notice: "This is one shared synthetic demo workspace, not customer tenant isolation. Mock tests never contact vendors. Live Jira is separate; no other provider is connected. MyMark setup stores metadata only and accepts no token.",
  });
}

export function saveIntegrationPreference(state: State, context: Context, connectorId: string, input: {
  enabled: boolean; mode: "mock"; readEnabled: boolean; writeEnabled: boolean; workflows: string[]; simulateFailure: boolean;
  fieldMappings?: MyMarkSetupInput["fieldMappings"];
}) {
  requireApprover(state, context);
  const connector = definition(connectorId);
  if (!connector) throw new DomainError(404, "Unknown connector");
  if (input.writeEnabled && (!connector.mockWriteAllowed || connector.category === "erp")) {
    throw new DomainError(403, "Write access is disabled for this connector in demo mode");
  }
  if (input.workflows.some(id => !workflowDefinitions.some(w => w.id === id))) throw new DomainError(400, "Unknown workflow");
  const current = preferencesFor(state, connectorId);
  const fieldMappings = validateFieldMappings(input.fieldMappings ?? current?.fieldMappings ?? []);
  const preference = {
    id: connectorId,
    tenantId: context.tenantId, connectorId, enabled: input.enabled, mode: "mock" as const,
    readEnabled: input.readEnabled, writeEnabled: input.writeEnabled,
    workflows: [...new Set(input.workflows)], simulateFailure: input.simulateFailure,
    fieldMappings,
  };
  if (current) Object.assign(current, preference);
  else state.integrationPreferences.push(preference);
  const correlationId = id("corr");
  event(state, connectorId, "configuration_changed", "Succeeded", `Demo preferences saved. No vendor credentials or network connection were added.`, correlationId);
  audit(state, context, "integration.configuration_changed", connectorId, correlationId, "Succeeded", `Enabled ${input.enabled}; read ${input.readEnabled}; mock write ${input.writeEnabled}.`);
  return {
    connectorId, enabled: preference.enabled, mode: preference.mode, readEnabled: preference.readEnabled,
    writeEnabled: preference.writeEnabled, workflows: preference.workflows, simulateFailure: preference.simulateFailure,
    fieldMappings: preference.fieldMappings,
  };
}

export function saveMyMarkSetup(state: State, context: Context, input: MyMarkSetupInput) {
  requireApprover(state, context);
  const apiBaseUrl = input.apiBaseUrl?.trim().replace(/\/+$/, "") || null;
  const servicePrincipalId = input.servicePrincipalId?.trim() || null;
  if (apiBaseUrl) {
    let parsed: URL;
    try { parsed = new URL(apiBaseUrl); } catch { throw new DomainError(400, "Enter a valid MyMark API base URL"); }
    if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.search || parsed.hash || !parsed.pathname.replace(/\/+$/, "").endsWith("/api/v1")) {
      throw new DomainError(400, "Use an HTTPS MyMark API base URL ending in /api/v1, without credentials, query parameters or fragments");
    }
  }
  if (servicePrincipalId && (servicePrincipalId.length > 200 || /[\u0000-\u001f]/.test(servicePrincipalId))) {
    throw new DomainError(400, "The service principal identifier is invalid");
  }
  const fieldMappings = validateFieldMappings(input.fieldMappings);
  const now = new Date().toISOString();
  const configured = Boolean(apiBaseUrl && servicePrincipalId);
  const setup: IntegrationProviderSetup & { id: string; tenantId: string } = {
    id: "mymark-erp-ops",
    tenantId: context.tenantId,
    connectorId: "mymark-erp-ops",
    apiBaseUrl,
    servicePrincipalId,
    scopes: [...new Set(input.scopes)],
    eventSubscriptions: [...new Set(input.eventSubscriptions)],
    fieldMappings,
    enabled: false,
    connectionStatus: configured ? "credentials_required" : "scaffolded",
    credentialStatus: configured ? "credentials_required" : "not_provisioned",
    lastHandshakeAt: null,
    lastSuccessfulSync: null,
    health: configured ? "Credentials required" : "Not configured",
    lastError: null,
    updatedAt: now,
    notice: "Setup metadata only. No service token is accepted or stored, no network request is made, and no authenticated connection exists.",
  };
  const current = providerSetupFor(state, setup.connectorId);
  if (current) Object.assign(current, setup);
  else state.providerSetups.push(setup);
  const correlationId = id("corr");
  const message = "Saved MyMark M2M setup metadata. No credential was accepted and no handshake or external request was made.";
  event(state, setup.connectorId, "provider_setup_saved", "Succeeded", message, correlationId);
  audit(state, context, "integration.provider_setup_saved", setup.connectorId, correlationId, "Succeeded", message);
  return publicMyMarkSetup(setup);
}

export function testMockConnector(state: State, context: Context, connectorId: string, now = Date.now()) {
  requireSalesPersona(state, context);
  const connector = definition(connectorId);
  if (!connector) throw new DomainError(404, "Unknown connector");
  const testedAt = new Date(now).toISOString();
  const correlationId = id("corr");
  const result = {
    connectorId,
    status: connector.mockAvailable ? "passed" as const : "failed" as const,
    testedAt,
    synthetic: true,
    message: connector.mockAvailable
      ? `Synthetic adapter check passed for ${connector.name}. No credentials, vendor APIs, sync or live connection were used.`
      : "No local mock adapter is available.",
  };
  event(state, connectorId, "mock_test", connector.mockAvailable ? "Succeeded" : "Failed", result.message, correlationId);
  audit(state, context, "integration.mock_test", connectorId, correlationId, result.status === "passed" ? "Succeeded" : "Failed", result.message);
  return result;
}

export function updateBusinessConfig(state: State, context: Context, input: Omit<State["businessConfig"], "pricingNote">) {
  requireApprover(state, context);
  const allowedModules = ["Sales recovery", "Lead intelligence", "Project delivery", "Customer success", "Order visibility", "Inventory visibility", "Finance review"];
  const allowedWorkflows: string[] = workflowDefinitions.map(w => w.id);
  const allowedDimensions = ["Modules", "Connected systems", "Active workflows", "Users", "Monthly runs"];
  if (input.modules.some(item => !allowedModules.includes(item)) || input.planEntitlements.some(item => !allowedModules.includes(item)) || input.workflows.some(item => !allowedWorkflows.includes(item)) || input.packagingDimensions.some(item => !allowedDimensions.includes(item)) || input.userRoles.some(item => !item.trim() || item.length > 80)) {
    throw new DomainError(400, "Configuration contains an unsupported module, workflow or packaging dimension");
  }
  state.businessConfig = { ...input, pricingNote: defaultBusinessConfig.pricingNote };
  const correlationId = id("corr");
  audit(state, context, "business.configuration_changed", "demo-configuration", correlationId, "Succeeded", "Illustrative industry, module, workflow and usage settings updated; no price or billing configured.");
  return state.businessConfig;
}

export function createIntegrationAction(state: State, context: Context, input: CreateActionInput, now = Date.now()): IntegrationAction {
  requireSalesPersona(state, context);
  const { connectorId, opportunityId, kind } = input;
  const connector = definition(connectorId);
  if (!connector || !supportedActionKinds[connectorId]?.includes(kind)) throw new DomainError(403, "This connector does not support that mock action");
  if (connector.category === "erp") throw new DomainError(403, "ERP writes are disabled in demo mode; use read-only examples only");
  const pref = preferencesFor(state, connectorId);
  if (!pref?.enabled || pref.mode !== "mock" || !pref.writeEnabled) throw new DomainError(409, "Enable the synthetic mock connector and its write permission first");
  const workflowId = connector.category === "work_management" ? "stalled-opportunity-to-work-item" : "approved-sales-followup-to-crm";
  if (!pref.workflows.includes(workflowId)) throw new DomainError(409, "Enable the matching workflow first");
  const isUpdate = ["update_task", "update_issue", "update_epic"].includes(kind);
  if (isUpdate && !input.workItemId) throw new DomainError(400, "Select an existing synthetic work item to update");
  if (!isUpdate && input.workItemId) throw new DomainError(400, "Work item updates must target a separate approval request");
  const targetItem = isUpdate ? findScoped(state.mockWorkItems, input.workItemId!, context) : undefined;
  if (targetItem && targetItem.connectorId !== connectorId) throw new DomainError(403, "Work item belongs to a different connector");
  if (targetItem && targetItem.payload.opportunityId !== opportunityId) throw new DomainError(409, "Work item does not belong to the selected opportunity");
  const opportunity = findScoped(state.opportunities, opportunityId, context);
  const targetSystem = connector.name;
  const targetRecord = targetItem ? `work-item:${targetItem.id}` : `opportunity:${opportunity.id}`;
  const basePayload = targetItem?.payload;
  const payload = {
    kind: kind as IntegrationAction["payload"]["kind"],
    opportunityId: opportunity.id,
    account: opportunity.account,
    opportunityName: opportunity.name,
    title: basePayload?.title ?? (kind === "update_crm_note" ? `Approved follow-up · ${opportunity.account}` : `Follow up on ${opportunity.name}`),
    description: basePayload?.description ?? `Synthetic CRM evidence: ${opportunity.inactivityDays} full days since last recorded customer contact. Review ${opportunity.requirement.toLowerCase()} with ${opportunity.contact}; no reason for the delay is assumed.`,
    assignee: input.assignee ?? basePayload?.assignee ?? opportunity.owner,
    priority: input.priority ?? basePayload?.priority ?? (opportunity.inactivityDays >= 7 ? "High" : "Normal"),
    dueDate: input.dueDate ? input.dueDate.toISOString().slice(0, 10) : basePayload?.dueDate ?? new Date(now + 2 * DAY).toISOString().slice(0, 10),
    workItemId: targetItem?.id ?? null,
    status: input.status ?? targetItem?.status ?? "Open",
  };
  const bound = { connectorId, targetSystem, targetRecord, payload };
  const nowIso = new Date(now).toISOString();
  const action: IntegrationAction & { tenantId: string } = {
    id: id("integration-action"),
    tenantId: context.tenantId,
    connectorId,
    targetSystem,
    targetRecord,
    payload,
    payloadHash: hashAction(bound),
    status: "Pending approval",
    createdAt: nowIso,
    expiresAt: new Date(now + 24 * 60 * 60 * 1000).toISOString(),
    idempotencyKey: `integration:${id("idem")}`,
    outcome: "Waiting for the Sales Manager / Approver demo persona. No vendor API was called.",
    attempts: 0,
    approvedBy: null,
    workItemId: null,
    nextRetryAt: null,
  };
  state.integrationActions.push(action);
  const correlationId = id("corr");
  event(state, connectorId, "action_submitted", "Pending approval", "Exact synthetic target and payload are bound to approval.", correlationId);
  audit(state, context, "integration.action_submitted", action.id, correlationId, "Pending", `${connectorId}; ${kind}; ${action.payloadHash}`);
  return action;
}

function requireActionConnection(state: State, context: Context, action: IntegrationAction) {
  const connector = definition(action.connectorId);
  const pref = preferencesFor(state, action.connectorId);
  if (!connector || !pref?.enabled || pref.mode !== "mock" || !pref.writeEnabled || !connector.mockWriteAllowed || connector.category === "erp") {
    throw new DomainError(409, "Mock connector or write policy is no longer enabled");
  }
  const requiredWorkflow = connector.category === "work_management" ? "stalled-opportunity-to-work-item" : "approved-sales-followup-to-crm";
  if (!pref.workflows.includes(requiredWorkflow)) throw new DomainError(409, "The connected workflow has been disabled");
  const opportunity = findScoped(state.opportunities, action.payload.opportunityId, context);
  if (action.payload.workItemId) {
    const item = findScoped(state.mockWorkItems, action.payload.workItemId, context);
    if (item.connectorId !== action.connectorId || item.payload.opportunityId !== opportunity.id || item.payload.account !== opportunity.account || item.payload.opportunityName !== opportunity.name || action.payload.account !== opportunity.account || action.payload.opportunityName !== opportunity.name || action.targetRecord !== `work-item:${item.id}`) {
      throw new DomainError(409, "Approved work-item target no longer matches the source record");
    }
  } else if (action.targetRecord !== `opportunity:${opportunity.id}` || action.payload.account !== opportunity.account || action.payload.opportunityName !== opportunity.name) {
    throw new DomainError(409, "Approved opportunity target no longer matches the source record");
  }
  if (hashAction({ connectorId: action.connectorId, targetSystem: action.targetSystem, targetRecord: action.targetRecord, payload: action.payload }) !== action.payloadHash) {
    throw new DomainError(409, "Target or payload changed after approval");
  }
}

export function decideIntegrationAction(state: State, context: Context, actionId: string, decision: "approve" | "reject", payloadHash: string, reason = "", now = Date.now()) {
  requireApprover(state, context);
  const action = findScoped(state.integrationActions, actionId, context);
  if (payloadHash !== action.payloadHash) throw new DomainError(409, "Approved action does not match this target and payload");
  const exactAction = { connectorId: action.connectorId, targetSystem: action.targetSystem, targetRecord: action.targetRecord, payload: action.payload };
  if (hashAction(exactAction) !== action.payloadHash) throw new DomainError(409, "Action target or payload changed after submission");
  if (action.status === "Executed" && decision === "approve") {
    audit(state, context, "integration.duplicate_prevented", action.id, id("corr"), "Succeeded", "Duplicate approval was safely ignored; the existing mock work item remains unchanged.");
    return action;
  }
  if (action.status !== "Pending approval") throw new DomainError(409, `Action is ${action.status}; no execution permitted`);
  if (Date.parse(action.expiresAt) <= now) {
    action.status = "Expired";
    action.outcome = "Approval expired. No mock write was executed.";
    audit(state, context, "integration.action_expired", action.id, id("corr"), "Blocked", action.outcome);
    throw new DomainError(409, "Approval has expired");
  }
  action.approvedBy = context.userId;
  if (decision === "reject") {
    action.status = "Rejected";
    action.outcome = `Rejected by the designated demo approver. Nothing was written. ${reason || ""}`.trim();
    audit(state, context, "integration.action_rejected", action.id, id("corr"), "Rejected", action.outcome);
    event(state, action.connectorId, "action_rejected", "Rejected", action.outcome, id("corr"));
    return action;
  }
  requireActionConnection(state, context, action);
  action.status = "Approved";
  audit(state, context, "integration.action_approved", action.id, id("corr"), "Approved", `Payload hash ${action.payloadHash}; idempotency key ${action.idempotencyKey}.`);
  return executeMockIntegrationAction(state, context, action.id, now);
}

export function executeMockIntegrationAction(state: State, context: Context, actionId: string, now = Date.now()) {
  requireApprover(state, context);
  const action = findScoped(state.integrationActions, actionId, context);
  if (action.status === "Executed") {
    audit(state, context, "integration.duplicate_prevented", action.id, id("corr"), "Succeeded", "Duplicate retry was ignored; the existing verified mock work item remains unchanged.");
    return action;
  }
  if (!["Approved", "Execution failed"].includes(action.status) || !action.approvedBy) throw new DomainError(409, "A valid human approval is required");
  if (action.approvedBy !== context.userId || action.approvedBy !== "demo-persona:sales-manager") throw new DomainError(403, "Only the original designated demo approver can retry");
  if (Date.parse(action.expiresAt) <= now) throw new DomainError(409, "Approval has expired");
  requireActionConnection(state, context, action);
  if (action.nextRetryAt && Date.parse(action.nextRetryAt) > now) throw new DomainError(429, "Mock retry is backing off. Wait briefly before retrying.");
  const updatedItem = action.payload.workItemId
    ? findScoped(state.mockWorkItems, action.payload.workItemId, context)
    : undefined;
  const existing = state.mockWorkItems.find(item => item.tenantId === context.tenantId && item.idempotencyKey === action.idempotencyKey)
    ?? (updatedItem?.idempotencyKey === action.idempotencyKey ? updatedItem : undefined);
  const pref = preferencesFor(state, action.connectorId)!;
  if (action.attempts > 0) {
    event(state, action.connectorId, "mock_action_retry", "Started", "Retrying the same approved action and idempotency key.", id("corr"));
  }
  if (!existing && pref.simulateFailure && action.attempts === 0) {
    action.attempts++;
    action.status = "Execution failed";
    action.nextRetryAt = new Date(now + integrationRetryDelayMs(action.attempts)).toISOString();
    action.outcome = "Synthetic adapter failure before write. No record was created; retry is safe after the short backoff.";
    event(state, action.connectorId, "mock_action_failed", "Failed", action.outcome, id("corr"));
    audit(state, context, "integration.mock_action_failed", action.id, id("corr"), "Failed", action.outcome);
    return action;
  }
  const timestamp = new Date(now).toISOString();
  const item = existing ?? updatedItem ?? {
    id: id("mock-work-item"),
    tenantId: context.tenantId,
    connectorId: action.connectorId,
    targetSystem: action.targetSystem,
    targetRecord: `${action.connectorId.toUpperCase()}-${id("record").slice(-8)}`,
    payload: action.payload,
    timestamp,
    updatedAt: timestamp,
    status: (action.payload.status ?? "Open") as State["mockWorkItems"][number]["status"],
    idempotencyKey: action.idempotencyKey,
    verified: false,
  };
  if (!existing && !updatedItem) state.mockWorkItems.push(item);
  else if (!existing && updatedItem) {
    updatedItem.payload = action.payload;
    updatedItem.status = (action.payload.status ?? "Open") as State["mockWorkItems"][number]["status"];
    updatedItem.updatedAt = timestamp;
    updatedItem.idempotencyKey = action.idempotencyKey;
    updatedItem.verified = false;
  }
  const verified = state.mockWorkItems.find(record => record.tenantId === context.tenantId && record.id === item.id && record.idempotencyKey === action.idempotencyKey);
  if (!verified || hashAction(verified.payload) !== hashAction(action.payload) || verified.status !== (action.payload.status ?? "Open")) {
    throw new Error("Mock connector read-back verification failed");
  }
  verified.verified = true;
  action.status = "Executed";
  action.workItemId = verified.id;
  action.attempts++;
  action.nextRetryAt = null;
  action.outcome = `Synthetic ${action.targetSystem} record ${verified.targetRecord} ${action.payload.workItemId ? "updated" : "created"} and read back. No vendor API was called.`;
  event(state, action.connectorId, "mock_action_verified", "Succeeded", action.outcome, id("corr"));
  audit(state, context, existing ? "integration.duplicate_prevented" : "integration.mock_action_verified", action.id, id("corr"), "Succeeded", action.outcome);
  return action;
}

export function integrationRetryDelayMs(attempt: number) {
  return Math.min(30_000, 500 * (2 ** Math.max(0, attempt - 1)));
}

export function verifyWebhookSignature(rawBody: string | Buffer, signature: string, secret: string) {
  if (!/^[a-f0-9]{64}$/i.test(signature) || !secret) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest();
  const provided = Buffer.from(signature, "hex");
  return expected.length === provided.length && timingSafeEqual(expected, provided);
}

