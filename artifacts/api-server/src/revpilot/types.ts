import { z } from "zod";
import { GetIntegrationsResponse, GetOperationsWorkspaceResponse, GetWorkspaceResponse } from "@workspace/api-zod";

export type Workspace = z.infer<typeof GetWorkspaceResponse>;
export type Lead = Workspace["leads"][number];
export type Opportunity = Workspace["opportunities"][number];
export type Run = Workspace["runs"][number];
export type Approval = Workspace["approvals"][number];
export type Evaluation = Workspace["evaluations"][number];
export type Recommendation = NonNullable<Run["recommendation"]>;
export type IntegrationsWorkspace = z.infer<typeof GetIntegrationsResponse>;
export type OperationsWorkspace = z.infer<typeof GetOperationsWorkspaceResponse>;
export type AgentConfiguration = OperationsWorkspace["agents"][number];
export type WorkflowDefinition = OperationsWorkspace["workflows"][number];
export type WorkflowRunView = OperationsWorkspace["runs"][number];
export type WorkflowRunRecord = Omit<WorkflowRunView, "steps"> & { tenantId: string };
export type WorkflowStepRecord = WorkflowRunView["steps"][number] & { workflowRunId: string; tenantId: string };
export type IntegrationPreference = {
  id: string;
  connectorId: string;
  enabled: boolean;
  mode: "mock";
  readEnabled: boolean;
  writeEnabled: boolean;
  workflows: string[];
  simulateFailure: boolean;
  fieldMappings: IntegrationsWorkspace["connectors"][number]["fieldMappings"];
};
export type IntegrationProviderSetup = IntegrationsWorkspace["providerSetups"][number];
export type IntegrationProviderSetupRecord = IntegrationProviderSetup & { id: string };
export type IntegrationEvent = IntegrationsWorkspace["events"][number];
export type IntegrationAction = IntegrationsWorkspace["actions"][number];
export type MockWorkItem = IntegrationsWorkspace["workItems"][number];
export type BusinessConfig = IntegrationsWorkspace["businessConfig"];
export type Scoped<T> = T & { tenantId: string };
export type DemoPersona = NonNullable<Workspace["demoPersona"]>;
export type DemoRole = "sales_rep" | "sales_manager";
export interface State {
  tenantId: string;
  name: string;
  seededAt: string;
  settings: Workspace["settings"];
  profiles: Scoped<{ id: string; role: DemoRole; name: string }>[];
  accounts: Scoped<{ id: string; name: string; industry: string; requirement: string }>[];
  leads: Scoped<Lead>[];
  opportunities: Scoped<Opportunity>[];
  activities: Scoped<Opportunity["activities"][number] & { idempotencyKey?: string }>[];
  runs: Scoped<Run>[];
  recommendations: Scoped<Recommendation & { id: string; runId: string }>[];
  approvals: Scoped<Approval>[];
  tools: Scoped<Workspace["toolExecutions"][number]>[];
  audit: Scoped<Workspace["audit"][number]>[];
  evaluations: Scoped<Evaluation>[];
  integrationPreferences: Scoped<IntegrationPreference>[];
  providerSetups: Scoped<IntegrationProviderSetupRecord>[];
  integrationEvents: Scoped<IntegrationEvent>[];
  integrationActions: Scoped<IntegrationAction>[];
  mockWorkItems: Scoped<MockWorkItem>[];
  agentConfigurations: Scoped<AgentConfiguration>[];
  workflowDefinitions: Scoped<WorkflowDefinition>[];
  workflowRuns: WorkflowRunRecord[];
  workflowSteps: WorkflowStepRecord[];
  businessConfig: BusinessConfig;
}
export type Context = {
  tenantId: string;
  userId: string | null;
  role: DemoRole;
  demoPersona: DemoPersona | null;
  authSource: "anonymous" | "demo-persona";
};
export class DomainError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export const DEMO_TENANT = process.env.NODE_ENV === "test" ? "revpilot-api-test-demo" : "revpilot-synthetic-demo";
export const DAY = 86_400_000;
