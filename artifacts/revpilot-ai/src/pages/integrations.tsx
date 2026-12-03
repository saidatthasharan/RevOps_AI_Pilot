import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@clerk/react";
import {
  getGetJiraConnectionQueryKey,
  getGetIntegrationsQueryKey,
  getGetWorkspaceQueryKey,
  getListJiraActionsQueryKey,
  useApproveJiraAction,
  useCreateJiraAction,
  useCreateIntegrationAction,
  useDecideIntegrationAction,
  useGetIntegrations,
  useGetJiraConnection,
  useListJiraActions,
  useRevokeJiraConnection,
  useRetryJiraAction,
  useRetryIntegrationAction,
  useSaveMyMarkSetup,
  useStartJiraOAuth,
  useTestIntegration,
  useUpdateBusinessConfig,
  useUpdateIntegration,
} from "@workspace/api-client-react";
import type { BusinessConfig, IntegrationActionInput, IntegrationConnector, IntegrationFieldMapping, JiraAction, JiraIssueInput, MockWorkItem, MyMarkSetupInput } from "@workspace/api-client-react";
import { useWorkspace } from "@/lib/api";
import { errMsg, dt } from "@/lib/format";
import { Disclosure, Empty, ErrorState, Field, PageHeader, PageSkeleton, Panel, Pill, btn } from "@/components/kit";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";

type Connector = IntegrationConnector;
type ConfigDraft = { enabled: boolean; readEnabled: boolean; writeEnabled: boolean; workflows: string[]; simulateFailure: boolean; fieldMappings: IntegrationFieldMapping[] };
type MyMarkDraft = MyMarkSetupInput;

const connectorCanWrite = (c: Connector) => c.mockWriteAllowed && c.category !== "erp";
const listValue = (value: string[]) => value.join(", ");
const parseList = (value: string) => value.split(",").map((item) => item.trim()).filter(Boolean);
const myMarkScopes: MyMarkSetupInput["scopes"] = ["projects:read", "tasks:read", "commitments:read", "customers:read", "orders:read", "work_items:create"];
const myMarkEvents: MyMarkSetupInput["eventSubscriptions"] = ["project.updated", "task.updated", "commitment.updated", "customer.updated", "order.status_changed"];

export default function IntegrationsPage() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { isLoaded: authLoaded, isSignedIn, orgId, orgRole } = useAuth();
  const q = useGetIntegrations({ query: { queryKey: getGetIntegrationsQueryKey() } });
  const jiraConnectionQuery = useGetJiraConnection({
    query: { queryKey: [...getGetJiraConnectionQueryKey(), orgId ?? "no-org"], enabled: Boolean(isSignedIn && orgId) },
  });
  const jiraActionsQuery = useListJiraActions({
    query: { queryKey: [...getListJiraActionsQueryKey(), orgId ?? "no-org"], enabled: Boolean(orgId && jiraConnectionQuery.data?.connected), refetchOnWindowFocus: true },
  });
  const workspace = useWorkspace();
  const update = useUpdateIntegration();
  const saveMyMark = useSaveMyMarkSetup();
  const test = useTestIntegration();
  const createAction = useCreateIntegrationAction();
  const decideAction = useDecideIntegrationAction();
  const retryAction = useRetryIntegrationAction();
  const updateBusiness = useUpdateBusinessConfig();
  const startJiraOAuth = useStartJiraOAuth();
  const revokeJiraConnection = useRevokeJiraConnection();
  const createJiraAction = useCreateJiraAction();
  const approveJiraAction = useApproveJiraAction();
  const retryJiraAction = useRetryJiraAction();
  const [drafts, setDrafts] = useState<Record<string, ConfigDraft>>({});
  const [selectedOpportunity, setSelectedOpportunity] = useState("");
  const [selectedConnector, setSelectedConnector] = useState("");
  const [assignee, setAssignee] = useState("");
  const [priority, setPriority] = useState<"Low" | "Normal" | "High" | "Urgent">("High");
  const [dueDate, setDueDate] = useState("");
  const [actionKind, setActionKind] = useState<"create_task" | "create_issue" | "create_epic" | "update_crm_note">("create_task");
  const [decisionReasons, setDecisionReasons] = useState<Record<string, string>>({});
  const [workItemDrafts, setWorkItemDrafts] = useState<Record<string, { status: "Open" | "In progress" | "Blocked" | "Done"; assignee: string; priority: "Low" | "Normal" | "High" | "Urgent"; dueDate: string }>>({});
  const [configDraft, setConfigDraft] = useState<BusinessConfig | null>(null);
  const [testResults, setTestResults] = useState<Record<string, { status: string; message: string; testedAt: string }>>({});
  const [myMarkDraft, setMyMarkDraft] = useState<MyMarkDraft | null>(null);
  const [myMarkDirty, setMyMarkDirty] = useState(false);
  const [myMarkSaved, setMyMarkSaved] = useState(false);
  const [myMarkError, setMyMarkError] = useState("");
  const [jiraScopeMode, setJiraScopeMode] = useState<"read" | "read_write">("read");
  const [jiraIssue, setJiraIssue] = useState<JiraIssueInput>({
    operation: "create",
    projectKey: "",
    issueType: "Task",
    summary: "",
    description: "",
  });
  useEffect(() => {
    setJiraScopeMode("read");
    setJiraIssue({ operation: "create", projectKey: "", issueType: "Task", summary: "", description: "" });
  }, [orgId]);

  const data = q.data;
  const connectors = data?.connectors ?? [];
  const myMarkSetup = data?.providerSetups.find((setup) => setup.connectorId === "mymark-erp-ops");
  useEffect(() => {
    if (data && !myMarkDirty) {
      setMyMarkDraft({
        apiBaseUrl: myMarkSetup?.apiBaseUrl ?? "",
        servicePrincipalId: myMarkSetup?.servicePrincipalId ?? "",
        scopes: (myMarkSetup?.scopes ?? []) as MyMarkDraft["scopes"],
        eventSubscriptions: (myMarkSetup?.eventSubscriptions ?? []) as MyMarkDraft["eventSubscriptions"],
        fieldMappings: myMarkSetup?.fieldMappings ?? [],
      });
    }
  }, [data, myMarkSetup, myMarkDirty]);
  const ws = workspace.data;
  const canApprove = Boolean(ws?.canApprove);
  const isOrganizationAdmin = orgRole === "org:admin";
  const jiraConnection = jiraConnectionQuery.data;
  const jiraActions = jiraActionsQuery.data?.actions ?? [];
  const jiraWriteGranted = Boolean(jiraConnection?.scopes.includes("write:jira-work"));
  const jiraPendingCount = jiraActions.filter((action) => /pending|review/i.test(action.status)).length;
  const opportunityOptions = useMemo(() => ws?.opportunities ?? [], [ws?.opportunities]);

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: getGetIntegrationsQueryKey() });
    void qc.invalidateQueries({ queryKey: getGetWorkspaceQueryKey() });
  };
  const invalidateLiveJira = () => {
    void qc.invalidateQueries({ queryKey: getGetJiraConnectionQueryKey() });
    void qc.invalidateQueries({ queryKey: getListJiraActionsQueryKey() });
  };
  const showMutationError = (title: string, error: unknown) => toast({ title, description: errMsg(error), variant: "destructive" });
  const currentDraft = (connector: Connector): ConfigDraft => drafts[connector.id] ?? {
    enabled: connector.enabled,
    readEnabled: connector.readEnabled,
    writeEnabled: connector.writeEnabled && connectorCanWrite(connector),
    workflows: connector.workflows,
    simulateFailure: false,
    fieldMappings: connector.fieldMappings ?? [],
  };
  const syntheticConnectors = connectors.filter((connector) => connectorCanWrite(connector) && currentDraft(connector).enabled && currentDraft(connector).writeEnabled);
  const canSubmit = Boolean(ws?.demoPersona);
  const actionConnector = connectors.find((connector) => connector.id === selectedConnector);
  const actionKinds = actionConnector?.category === "crm"
    ? [{ value: "update_crm_note" as const, label: "CRM activity note" }]
    : actionConnector?.id === "jira"
      ? [{ value: "create_issue" as const, label: "Issue" }, { value: "create_epic" as const, label: "Epic" }]
      : [{ value: "create_task" as const, label: "Task" }];
  const patchDraft = (connector: Connector, patch: Partial<ConfigDraft>) => {
    setDrafts((prev) => ({ ...prev, [connector.id]: { ...currentDraft(connector), ...patch } }));
  };
  const patchMyMark = (patch: Partial<MyMarkDraft>) => {
    if (!myMarkDraft) return;
    setMyMarkDirty(true);
    setMyMarkSaved(false);
    setMyMarkError("");
    setMyMarkDraft((previous) => previous ? { ...previous, ...patch } : previous);
  };
  const saveMyMarkSetup = () => {
    if (!myMarkDraft) return;
    const normalizedUrl = myMarkDraft.apiBaseUrl?.trim() || null;
    if (normalizedUrl) {
      try {
        const parsed = new URL(normalizedUrl);
        if (parsed.protocol !== "https:") throw new Error("Use an HTTPS URL.");
      } catch {
        setMyMarkError("Enter a valid HTTPS base URL ending in /api/v1.");
        return;
      }
      if (!normalizedUrl.replace(/\/+$/, "").endsWith("/api/v1")) {
        setMyMarkError("The MyMark base URL must end in /api/v1.");
        return;
      }
    }
    saveMyMark.mutate({ data: { ...myMarkDraft, apiBaseUrl: normalizedUrl, servicePrincipalId: myMarkDraft.servicePrincipalId?.trim() || null } }, {
      onSuccess: () => {
        setMyMarkDirty(false);
        setMyMarkSaved(true);
        setMyMarkError("");
        void qc.invalidateQueries({ queryKey: getGetIntegrationsQueryKey() });
        toast({ title: "MyMark setup metadata saved", description: "Only non-secret configuration metadata was persisted." });
      },
      onError: (error) => {
        setMyMarkError(errMsg(error));
        showMutationError("Could not save MyMark setup", error);
      },
    });
  };
  const saveConnector = (connector: Connector) => {
    const draft = currentDraft(connector);
    update.mutate({
      connectorId: connector.id,
      data: {
        enabled: connector.id === "mymark-erp-ops" ? false : draft.enabled,
        mode: "mock",
        readEnabled: draft.readEnabled,
        writeEnabled: connectorCanWrite(connector) && draft.writeEnabled,
        workflows: draft.workflows,
        simulateFailure: draft.simulateFailure,
        fieldMappings: draft.fieldMappings,
      },
    }, {
      onSuccess: () => { invalidate(); toast({ title: "Connector settings saved", description: "Saved to the synthetic practice workspace." }); },
      onError: (error) => showMutationError("Could not save connector", error),
    });
  };
  const saveBusinessConfig = () => {
    if (!configDraft) return;
    const { pricingNote: _pricingNote, ...body } = configDraft;
    updateBusiness.mutate({ data: body }, {
      onSuccess: () => { setConfigDraft(null); invalidate(); toast({ title: "Business setup saved", description: "Illustrative configuration updated." }); },
      onError: (error) => showMutationError("Could not save business setup", error),
    });
  };
  const createPracticeAction = () => {
    if (!selectedOpportunity || !selectedConnector) return;
    createAction.mutate({ data: {
      connectorId: selectedConnector as IntegrationActionInput["connectorId"],
      opportunityId: selectedOpportunity,
      kind: actionKind,
      assignee: assignee.trim() || undefined,
      priority: actionConnector?.category === "work_management" ? priority : undefined,
      dueDate: actionConnector?.category === "work_management" ? dueDate || undefined : undefined,
    } }, {
      onSuccess: () => { invalidate(); toast({ title: "Practice action created", description: "It is pending review; no external system was changed." }); },
      onError: (error) => showMutationError("Could not create practice action", error),
    });
  };
  const requestWorkItemUpdate = (item: MockWorkItem) => {
    const draft = workItemDrafts[item.id] ?? { status: item.status as "Open" | "In progress" | "Blocked" | "Done", assignee: item.payload.assignee, priority: item.payload.priority as "Low" | "Normal" | "High" | "Urgent", dueDate: item.payload.dueDate };
    const kind = item.connectorId === "clickup" ? "update_task" : item.payload.kind === "create_epic" || item.payload.kind === "update_epic" ? "update_epic" : "update_issue";
    createAction.mutate({ data: {
      connectorId: item.connectorId as IntegrationActionInput["connectorId"],
      opportunityId: item.payload.opportunityId,
      kind,
      workItemId: item.id,
      status: draft.status,
      assignee: draft.assignee,
      priority: draft.priority,
      dueDate: draft.dueDate,
    } }, {
      onSuccess: () => { invalidate(); toast({ title: "Status change submitted", description: "The update is waiting for manager approval." }); },
      onError: (error) => showMutationError("Could not submit status change", error),
    });
  };
  const beginJiraOAuth = () => {
    startJiraOAuth.mutate({ data: { scopeMode: jiraScopeMode } }, {
      onSuccess: ({ authorizationUrl }) => window.location.assign(authorizationUrl),
      onError: (error) => showMutationError("Could not start Jira authorization", error),
    });
  };
  const disconnectJira = () => {
    if (!window.confirm("Revoke this organization's Jira connection? Live Jira actions will stop until an admin reconnects.")) return;
    revokeJiraConnection.mutate(undefined, {
      onSuccess: () => {
        invalidateLiveJira();
        toast({ title: "Jira access revoked", description: "The stored Jira credentials were removed from this organization." });
      },
      onError: (error) => showMutationError("Could not revoke Jira access", error),
    });
  };
  const submitLiveJiraAction = () => {
    const body: JiraIssueInput = {
      operation: jiraIssue.operation,
      summary: jiraIssue.summary.trim(),
      description: jiraIssue.description.trim(),
      ...(jiraIssue.operation === "create"
        ? { projectKey: jiraIssue.projectKey?.trim(), issueType: jiraIssue.issueType?.trim() }
        : { issueKey: jiraIssue.issueKey?.trim().toUpperCase() }),
    };
    createJiraAction.mutate({ data: body }, {
      onSuccess: () => {
        invalidateLiveJira();
        setJiraIssue({ operation: "create", projectKey: "", issueType: "Task", summary: "", description: "" });
        toast({ title: "Live Jira action submitted", description: "It is waiting for an organization admin to review and approve it." });
      },
      onError: (error) => showMutationError("Could not submit Jira action", error),
    });
  };
  const approveLiveJiraAction = (action: JiraAction) => {
    approveJiraAction.mutate({ id: action.id, data: { payloadHash: action.payloadHash } }, {
      onSuccess: () => {
        invalidateLiveJira();
        toast({ title: "Live Jira action approved", description: "Jira was updated and the saved issue was verified." });
      },
      onError: (error) => { invalidateLiveJira(); showMutationError("Jira approval did not complete", error); },
    });
  };
  const retryLiveJiraAction = (action: JiraAction) => {
    retryJiraAction.mutate({ id: action.id, data: { payloadHash: action.payloadHash } }, {
      onSuccess: () => {
        invalidateLiveJira();
        toast({ title: "Live Jira action retried", description: "The approved change was checked against Jira again." });
      },
      onError: (error) => { invalidateLiveJira(); showMutationError("Jira retry did not complete", error); },
    });
  };

  if (q.isLoading) return <PageSkeleton />;
  if (q.isError || !data) return <ErrorState error={errMsg(q.error)} onRetry={() => q.refetch()} />;

  const business = configDraft ?? data.businessConfig;
  const myMarkForm: MyMarkDraft = myMarkDraft ?? {
    apiBaseUrl: myMarkSetup?.apiBaseUrl ?? "",
    servicePrincipalId: myMarkSetup?.servicePrincipalId ?? "",
    scopes: (myMarkSetup?.scopes ?? []) as MyMarkDraft["scopes"],
    eventSubscriptions: (myMarkSetup?.eventSubscriptions ?? []) as MyMarkDraft["eventSubscriptions"],
    fieldMappings: myMarkSetup?.fieldMappings ?? [],
  };
  const pendingActions = data.actions.filter((action) => /pending|review/i.test(action.status));
  const changeBusiness = <K extends keyof BusinessConfig>(key: K, value: BusinessConfig[K]) => {
    setConfigDraft((prev) => ({ ...(prev ?? data.businessConfig), [key]: value }));
  };

  return (
    <div className="space-y-8" data-testid="page-integrations">
      <PageHeader
        eyebrow="Workspace / connections"
        title="Integrations"
        sub="A controlled practice layer for connector setup, action review, and account configuration."
        actions={<span data-testid="text-live-connection-status" className="rounded-md border border-border bg-card px-3 py-1.5 text-[13px] font-medium text-muted-foreground">{jiraConnection?.connected ? "Jira connected" : "No live Jira connection"}</span>}
      />

      <div className="rounded-lg border border-primary/20 bg-accent/60 px-4 py-3 text-[14px] leading-relaxed text-accent-foreground" data-testid="notice-integrations">
        {data.notice} <strong>Synthetic practice actions below never change vendor systems. Live Jira access and approvals are managed separately; ERP writes are unavailable.</strong>
      </div>

      <Panel title="Live Jira connection" meta={jiraConnection?.connected ? "Organization connection" : "OAuth authorization"}>
        {!authLoaded ? <p className="text-[13px] text-muted-foreground">Checking organization access…</p> :
          !isSignedIn || !orgId ? <p className="text-[13px] text-muted-foreground" data-testid="notice-jira-org-required">Sign in and select an organization to view or manage its live Jira connection.</p> :
            jiraConnectionQuery.isLoading ? <p className="text-[13px] text-muted-foreground" data-testid="status-jira-connection-loading">Loading Jira connection…</p> :
              jiraConnectionQuery.isError ? <div className="space-y-2" data-testid="status-jira-connection-error">
                <p className="text-[13px] text-destructive">Could not load the live Jira connection: {errMsg(jiraConnectionQuery.error)}</p>
                <button type="button" className={btn.ghost} data-testid="button-retry-jira-connection" onClick={() => jiraConnectionQuery.refetch()}>Retry</button>
              </div> :
                <>
                  {new URLSearchParams(window.location.search).get("jira") === "connected" && <p className="mb-4 rounded-md border border-teal/20 bg-teal/[0.06] px-3 py-2 text-[13px] text-foreground" data-testid="notice-jira-connected">Jira is connected to this organization. Tokens are kept encrypted on the server.</p>}
                  {new URLSearchParams(window.location.search).get("jira") === "denied" && <p className="mb-4 rounded-md border border-amber/20 bg-amber/[0.06] px-3 py-2 text-[13px] text-foreground" data-testid="notice-jira-denied">Jira authorization was cancelled. No connection was added.</p>}
                  {new URLSearchParams(window.location.search).get("jira") === "error" && <p className="mb-4 rounded-md border border-destructive/20 bg-destructive/[0.05] px-3 py-2 text-[13px] text-foreground" data-testid="notice-jira-oauth-error">Jira could not be connected. Check the Jira app setup and try again.</p>}
                  {jiraConnection?.connected ? <div className="space-y-4" data-testid="card-jira-connected">
                    <div className="flex flex-col gap-3 rounded-lg border border-border bg-muted/25 p-4 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[14px] font-semibold" data-testid="text-jira-site-name">{jiraConnection.siteName || "Jira site"}</span>
                          <Pill status={jiraConnection.health} />
                        </div>
                        {jiraConnection.siteUrl && <a href={jiraConnection.siteUrl} target="_blank" rel="noreferrer" className="mt-1 inline-block break-all text-[13px] text-primary underline" data-testid="link-jira-site">{jiraConnection.siteUrl}</a>}
                        <p className="mt-2 text-[12.5px] text-muted-foreground">Connected {jiraConnection.updatedAt ? dt(jiraConnection.updatedAt, "d MMM yyyy, HH:mm") : "—"} · Access tokens are not shown here.</p>
                      </div>
                      {isOrganizationAdmin && <button type="button" className={btn.danger} data-testid="button-revoke-jira" disabled={revokeJiraConnection.isPending} onClick={disconnectJira}>{revokeJiraConnection.isPending ? "Revoking…" : "Revoke access"}</button>}
                    </div>
                    <div>
                      <div className="mb-2 text-[12px] font-semibold">Granted scopes</div>
                      <div className="flex flex-wrap gap-2" data-testid="list-jira-granted-scopes">
                        {jiraConnection.scopes.length ? jiraConnection.scopes.map((scope) => <span key={scope} className="mono rounded border border-border bg-card px-2 py-1 text-[12px]">{scope}</span>) : <span className="text-[12px] text-muted-foreground">No scopes recorded</span>}
                      </div>
                    </div>
                    {jiraConnection.lastError && <p className="text-[12.5px] text-destructive" data-testid="text-jira-health-error">Last Jira error: {jiraConnection.lastError}</p>}
                  </div> : <div className="grid gap-4 rounded-lg border border-border bg-muted/25 p-4 md:grid-cols-[1fr_auto] md:items-end" data-testid="card-jira-disconnected">
                    <div className="space-y-3">
                      <label className="block text-[13px] font-medium" htmlFor="jira-scope-mode">Jira access level</label>
                      <select id="jira-scope-mode" data-testid="select-jira-scope-mode" className="h-10 w-full max-w-sm rounded-md border border-input bg-card px-3 text-[14px]" value={jiraScopeMode} disabled={!isOrganizationAdmin} onChange={(event) => setJiraScopeMode(event.target.value as "read" | "read_write")}>
                        <option value="read">Read only — inspect Jira issues</option>
                        <option value="read_write">Read and write — request approved issue changes</option>
                      </select>
                      <p className="max-w-2xl text-[12.5px] leading-relaxed text-muted-foreground">Read and write access includes Jira issue creation and updates, but every live write remains pending until an organization admin approves it.</p>
                    </div>
                    {isOrganizationAdmin ? <button type="button" className={btn.primary} data-testid="button-connect-jira" disabled={startJiraOAuth.isPending} onClick={beginJiraOAuth}>{startJiraOAuth.isPending ? "Starting authorization…" : "Connect Jira"}</button> :
                      <p className="text-[12.5px] text-muted-foreground" data-testid="notice-jira-admin-required">Only an organization admin can connect or revoke Jira access.</p>}
                  </div>}
                  {jiraConnection?.connected && isOrganizationAdmin && <div className="grid gap-3 rounded-lg border border-border bg-muted/25 p-4 md:grid-cols-[1fr_auto] md:items-end">
                    <div>
                      <label className="mb-1.5 block text-[13px] font-medium" htmlFor="jira-reconnect-scope">Reconnect with different access</label>
                      <select id="jira-reconnect-scope" data-testid="select-jira-reconnect-scope" className="h-10 w-full max-w-sm rounded-md border border-input bg-card px-3 text-[14px]" value={jiraScopeMode} onChange={(event) => setJiraScopeMode(event.target.value as "read" | "read_write")}>
                        <option value="read">Read only</option>
                        <option value="read_write">Read and write</option>
                      </select>
                    </div>
                    <button type="button" className={btn.ghost} data-testid="button-reconnect-jira" disabled={startJiraOAuth.isPending} onClick={beginJiraOAuth}>{startJiraOAuth.isPending ? "Starting…" : "Reconnect Jira"}</button>
                  </div>}
                </>}
      </Panel>

      <Panel title="MyMark ERP Ops setup" meta="Metadata only · not connected">
        <div className="mb-5 grid gap-3 sm:grid-cols-[1fr_auto] sm:items-start">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-md border border-amber/25 bg-amber/[0.08] px-2.5 py-1 text-[12px] font-semibold text-foreground" data-testid="status-mymark-connection">
                {myMarkSetup?.connectionStatus === "credentials_required" ? "Credentials required" : "Scaffolded"}
              </span>
              <span className="text-[12px] text-muted-foreground">Credential status: {myMarkSetup?.credentialStatus ?? "not_provisioned"}</span>
            </div>
            <p className="mt-2 max-w-3xl text-[13px] leading-relaxed text-muted-foreground">
              Save an HTTPS endpoint, service principal identifier, allowlisted scopes, event subscriptions and field mappings. This stores setup metadata only: no credential is accepted or stored, and no network call or handshake is available. MyMark remains unconnected until backend adapter and credential support exists.
            </p>
          </div>
          <div className="grid gap-2 sm:min-w-44">
            <button type="button" className={btn.ghost} disabled title="A MyMark adapter and real credentials are not available." data-testid="button-mymark-handshake">Test handshake</button>
            <button type="button" className={btn.ghost} disabled title="MyMark activation requires a real adapter and credentials." data-testid="button-mymark-enable">Enable connector</button>
            <button type="button" className={btn.ghost} disabled title="There is no MyMark connection or credential to revoke." data-testid="button-mymark-revoke">Revoke access</button>
          </div>
        </div>
        <div className="mb-5 rounded-md border border-border bg-muted/30 px-3.5 py-3 text-[12.5px] leading-relaxed text-muted-foreground" data-testid="notice-mymark-credential-boundary">
          Disabled actions: Test handshake, enable and revoke are unavailable because MyMark has no live adapter or credential. Saving the form below does not connect to MyMark. Next steps depend on MyMark backend support.
        </div>
        {myMarkSetup?.notice && <p className="mb-4 text-[12px] text-muted-foreground" data-testid="text-mymark-setup-notice">{myMarkSetup.notice}</p>}
        <div className="grid gap-4 md:grid-cols-2">
          <label className="block text-[13px] font-medium" htmlFor="mymark-base-url">API base URL
            <input id="mymark-base-url" type="url" placeholder="https://erp.example.com/api/v1" value={myMarkForm.apiBaseUrl ?? ""} disabled={!canApprove} onChange={(event) => patchMyMark({ apiBaseUrl: event.target.value })} className="mt-1.5 h-10 w-full rounded-md border border-input bg-card px-3 text-[13px]" data-testid="input-mymark-base-url" />
            <span className="mt-1 block text-[11.5px] font-normal text-muted-foreground">HTTPS required. Use the versioned /api/v1 base path.</span>
          </label>
          <label className="block text-[13px] font-medium" htmlFor="mymark-principal">Service principal identifier
            <input id="mymark-principal" value={myMarkForm.servicePrincipalId ?? ""} disabled={!canApprove} onChange={(event) => patchMyMark({ servicePrincipalId: event.target.value })} placeholder="svc-revpilot-operations" maxLength={200} className="mono mt-1.5 h-10 w-full rounded-md border border-input bg-card px-3" data-testid="input-mymark-service-principal" />
            <span className="mt-1 block text-[11.5px] font-normal text-muted-foreground">Identifier only. Do not enter a password, token or secret.</span>
          </label>
        </div>
        <div className="mt-5 grid gap-5 md:grid-cols-2">
          <div>
            <h3 className="text-[13px] font-semibold">Allowlisted scopes</h3>
            <p className="mb-2 mt-1 text-[11.5px] text-muted-foreground">Only the listed setup scopes can be selected.</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {myMarkScopes.map((scope) => <label key={scope} className="flex items-center gap-2 text-[12px] text-foreground">
                <input type="checkbox" checked={myMarkForm.scopes.includes(scope)} disabled={!canApprove} data-testid={`checkbox-mymark-scope-${scope.replace(/[^a-z0-9]+/gi, "-")}`} onChange={(event) => patchMyMark({ scopes: event.target.checked ? [...myMarkForm.scopes, scope] : myMarkForm.scopes.filter((item) => item !== scope) })} className="accent-[hsl(var(--primary))]" />
                <span className="mono">{scope}</span>
              </label>)}
            </div>
          </div>
          <div>
            <h3 className="text-[13px] font-semibold">Event subscriptions</h3>
            <p className="mb-2 mt-1 text-[11.5px] text-muted-foreground">Metadata only; event delivery is not active.</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {myMarkEvents.map((subscription) => <label key={subscription} className="flex items-center gap-2 text-[12px] text-foreground">
                <input type="checkbox" checked={myMarkForm.eventSubscriptions.includes(subscription)} disabled={!canApprove} data-testid={`checkbox-mymark-event-${subscription.replace(/[^a-z0-9]+/gi, "-")}`} onChange={(event) => patchMyMark({ eventSubscriptions: event.target.checked ? [...myMarkForm.eventSubscriptions, subscription] : myMarkForm.eventSubscriptions.filter((item) => item !== subscription) })} className="accent-[hsl(var(--primary))]" />
                <span className="mono">{subscription}</span>
              </label>)}
            </div>
          </div>
        </div>
        <FieldMappingEditor
          title="MyMark field mappings"
          mappings={myMarkForm.fieldMappings}
          disabled={!canApprove}
          testId="mymark"
          onChange={(fieldMappings) => patchMyMark({ fieldMappings })}
        />
        {!canApprove && <p className="mt-4 text-[12px] text-muted-foreground" data-testid="notice-mymark-admin-required">Choose the Sales Manager / Approver demo persona to edit setup metadata. This is not production administrator access.</p>}
        {myMarkError && <p role="alert" className="mt-4 rounded-md border border-destructive/25 bg-destructive/[0.05] px-3 py-2 text-[12.5px] text-destructive" data-testid="error-mymark-setup">{myMarkError}</p>}
        {myMarkSaved && <p role="status" className="mt-4 text-[12.5px] text-teal" data-testid="status-mymark-saved">Setup metadata saved. MyMark is still not connected.</p>}
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <button type="button" className={btn.primary} data-testid="button-save-mymark-setup" disabled={!canApprove || !myMarkDirty || saveMyMark.isPending} onClick={saveMyMarkSetup}>{saveMyMark.isPending ? "Saving setup…" : "Save setup metadata"}</button>
          {saveMyMark.isPending && <span className="text-[12px] text-muted-foreground" role="status" data-testid="status-mymark-saving">Saving non-secret setup metadata…</span>}
          {!canApprove && <span className="text-[12px] text-muted-foreground">Save is disabled until the designated demo approver persona is selected.</span>}
          {myMarkSetup?.updatedAt && <span className="text-[11.5px] text-muted-foreground">Updated {dt(myMarkSetup.updatedAt, "d MMM yyyy, HH:mm")}</span>}
        </div>
      </Panel>

      {!canApprove && <div className="rounded-lg border border-border bg-muted/50 px-4 py-3 text-[13px] leading-relaxed text-muted-foreground" data-testid="notice-approval-permission">
        Current workspace permissions do not allow connector changes or approvals. The demo persona picker can simulate Sales Rep or Sales Manager / Approver; it is not production sign-in or customer authorization.
      </div>}

      <section aria-labelledby="connector-heading">
        <div className="mb-4 flex items-end justify-between gap-4">
          <div>
            <h2 id="connector-heading" className="text-[18px] font-semibold tracking-tight">Connector directory</h2>
            <p className="mt-1 max-w-3xl text-[14px] text-muted-foreground">Connection status distinguishes live connections from demo adapters and setup-only scaffolds. A passing synthetic test is never a live sync or credential check.</p>
          </div>
          <span className="num hidden text-[13px] text-muted-foreground sm:block" data-testid="text-connector-count">{connectors.length} connectors</span>
        </div>
        {connectors.length === 0 ? <Panel><Empty title="No connectors listed" body="Connector availability will appear here when provided by the workspace." /></Panel> : (
          <div className="space-y-3">
            {connectors.map((connector) => {
              const draft = currentDraft(connector);
              const canWrite = connectorCanWrite(connector);
              const isMockReady = connector.mockAvailable;
              const saving = update.isPending && update.variables?.connectorId === connector.id;
              const testing = test.isPending && test.variables?.connectorId === connector.id;
              const displayedTest = testResults[connector.id];
              return (
                <article key={connector.id} className="panel overflow-hidden" data-testid={`card-connector-${connector.id}`}>
                  <div className="flex flex-col gap-4 p-5 md:flex-row md:items-start md:justify-between md:p-6">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-[16px] font-semibold" data-testid={`text-connector-name-${connector.id}`}>{connector.name}</h3>
                        <Pill status={connector.readiness} />
                        <span className="rounded border border-border px-2 py-0.5 text-[11px] uppercase tracking-wide text-muted-foreground">{connector.category.replace("_", " ")}</span>
                      </div>
                      <p className="mt-1.5 max-w-3xl text-[14px] text-muted-foreground">{connector.description}</p>
                      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[12.5px] text-muted-foreground" data-testid={`status-connector-health-${connector.id}`}>
                        <span>Connection: <strong className="font-medium text-foreground" data-testid={`text-connection-status-${connector.id}`}>{connector.connectionStatus.replaceAll("_", " ")}</strong></span>
                        <span>Health: <strong className="font-medium text-foreground">{connector.health}</strong></span>
                        <span>Demo config: {connector.enabled ? "Enabled" : "Disabled"}</span>
                        <span>Sync: {connector.syncDirection || "Not configured"}</span>
                        <span>Freshness: {connector.dataFreshness || "Not available"}</span>
                        <span>Live verified: <strong className="font-medium">{connector.liveVerified ? "Yes" : "No"}</strong></span>
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                       <button type="button" className={btn.ghost} title={!isMockReady ? "No synthetic adapter is available for this connector." : !canSubmit ? "Choose a demo persona before running a synthetic test." : "Runs the synthetic adapter only; this is not a live connection check."} data-testid={`button-test-${connector.id}`} disabled={!isMockReady || !canSubmit || testing} onClick={() => test.mutate({ connectorId: connector.id }, {
                        onSuccess: (result) => {
                          setTestResults((prev) => ({ ...prev, [connector.id]: { status: result.status, message: result.message, testedAt: result.testedAt } }));
                          invalidate();
                        },
                        onError: (error) => showMutationError("Synthetic test failed", error),
                      })}>{testing ? "Testing…" : "Run synthetic test"}</button>
                      <button type="button" className={btn.primary} title={connector.id === "mymark-erp-ops" ? "Use the MyMark setup form above; generic mock settings do not configure a live connector." : undefined} data-testid={`button-save-connector-${connector.id}`} disabled={!canApprove || saving || connector.id === "mymark-erp-ops"} onClick={() => saveConnector(connector)}>{saving ? "Saving…" : connector.id === "mymark-erp-ops" ? "Use setup above" : "Save settings"}</button>
                    </div>
                  </div>
                  {connector.id === "mymark-erp-ops" && <p className="px-5 pb-3 text-[11.5px] text-muted-foreground md:px-6" data-testid="notice-mymark-synthetic-test">Any test here exercises a synthetic adapter only; it cannot test MyMark credentials or perform a handshake.</p>}
                  <div className="grid gap-5 border-t border-border bg-muted/25 px-5 py-4 md:grid-cols-[1fr_1.4fr] md:px-6">
                    <div className="space-y-3">
                      <ControlRow label="Enabled" detail={connector.id === "mymark-erp-ops" ? "Unavailable: MyMark has no live adapter or credentials." : "Enable this connector in the practice workspace."} checked={connector.id !== "mymark-erp-ops" && draft.enabled} disabled={!canApprove || connector.id === "mymark-erp-ops"} testId={`switch-enabled-${connector.id}`} onChange={(enabled) => patchDraft(connector, { enabled })} />
                       <ControlRow label="Read access" detail="Enable synthetic reads only; this does not create a live sync." checked={draft.readEnabled} disabled={!canApprove || !isMockReady} testId={`switch-read-${connector.id}`} onChange={(readEnabled) => patchDraft(connector, { readEnabled })} />
                       <ControlRow label="Write access" detail={connector.category === "erp" ? "ERP writes remain disabled." : canWrite ? "Synthetic ClickUp, Jira or CRM records only; approval is still required." : "No mock write adapter is available."} checked={canWrite && draft.writeEnabled} disabled={!canApprove || !canWrite} testId={`switch-write-${connector.id}`} onChange={(writeEnabled) => patchDraft(connector, { writeEnabled })} />
                      <ControlRow label="Simulate failure" detail="Exercise a failed synthetic test path." checked={draft.simulateFailure} disabled={!canApprove || !isMockReady} testId={`switch-failure-${connector.id}`} onChange={(simulateFailure) => patchDraft(connector, { simulateFailure })} />
                    </div>
                    <div>
                      <div className="mb-2 text-[13px] font-medium">Available workflows</div>
                      {data.workflows.length === 0 ? <p className="text-[13px] text-muted-foreground">No workflow choices are available.</p> : (
                        <div className="flex flex-wrap gap-2">
                          {data.workflows.map((workflow) => {
                            const checked = draft.workflows.includes(workflow.id);
                            return <label key={workflow.id} className={cn("inline-flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 text-[12.5px] transition-colors", checked ? "border-primary/35 bg-accent text-accent-foreground" : "border-border bg-card text-muted-foreground", !canApprove && "cursor-not-allowed opacity-60")} data-testid={`workflow-choice-${connector.id}-${workflow.id}`}>
                              <input type="checkbox" checked={checked} disabled={!canApprove} onChange={(event) => patchDraft(connector, { workflows: event.target.checked ? [...draft.workflows, workflow.id] : draft.workflows.filter((id) => id !== workflow.id) })} className="accent-[hsl(var(--primary))]" />
                              {workflow.name}
                            </label>;
                          })}
                        </div>
                      )}
                      {isMockReady && connector.id !== "mymark-erp-ops" && <FieldMappingEditor
                        title="Mock field mappings"
                        mappings={draft.fieldMappings}
                        disabled={!canApprove}
                        testId={`connector-${connector.id}`}
                        onChange={(fieldMappings) => patchDraft(connector, { fieldMappings })}
                      />}
                      <details className="disclose mt-3">
                        <summary className="text-[12.5px] text-muted-foreground" data-testid={`details-connector-${connector.id}`}>Setup and permissions</summary>
                        <div className="mt-3 grid gap-4 sm:grid-cols-2">
                          <InfoList title="Setup requirements" items={connector.setupRequirements} />
                          <InfoList title="Requested scopes" items={connector.requiredScopes} />
                          <InfoList title="Capabilities" items={connector.capabilities} />
                          <InfoList title="Operation availability" items={connector.operations.map((operation) => `${operation.label} · ${operation.access} · ${operation.availability.replaceAll("_", " ")}${operation.requiresApproval ? " · approval required" : ""}`)} />
                          <div className="text-[12.5px] text-muted-foreground">Mock adapter available: {connector.mockAvailable ? "Yes" : "No"}<br />Mock writes allowed: {canWrite ? "Yes, practice records only" : "No"}<br />Live verified: No</div>
                        </div>
                      </details>
                    </div>
                  </div>
                  {(displayedTest || connector.lastTestAt || connector.lastError) && (
                    <div className="border-t border-border px-5 py-3 text-[13px]" data-testid={`test-result-${connector.id}`}>
                      {displayedTest ? <><strong>Synthetic test · {displayedTest.status}</strong><span className="text-muted-foreground"> — {displayedTest.message} · {dt(displayedTest.testedAt, "d MMM, HH:mm")}</span></> :
                        <span className="text-muted-foreground">Last synthetic test: {connector.lastTestStatus || "Not run"} · {connector.lastTestAt ? dt(connector.lastTestAt, "d MMM, HH:mm") : "No timestamp"}{connector.lastError ? ` · ${connector.lastError}` : ""}</span>}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      <Panel title="Live Jira actions and approvals" meta={`${jiraPendingCount} pending approval`}>
        <p className="mb-4 text-[13px] leading-relaxed text-muted-foreground">
          These requests use the connected Jira site and are separate from the synthetic practice actions below. Nothing is written to Jira until an organization admin approves a request.
        </p>
        {!orgId ? <Empty title="Select an organization" body="Sign in and select an active organization to view its Jira approval queue." /> :
          jiraConnectionQuery.isError ? <p className="text-[13px] text-muted-foreground">The live Jira approval queue is unavailable until the organization connection can be loaded.</p> :
            !jiraConnection?.connected ? <Empty title="Jira is not connected" body="Connect an organization Jira site above to submit or review live Jira actions." /> :
              <>
                {jiraWriteGranted ? <div className="mb-5 rounded-lg border border-border bg-muted/25 p-4">
                  <div className="mb-3">
                    <h3 className="text-[14px] font-semibold">Request a Jira issue change</h3>
                    <p className="mt-1 text-[12.5px] text-muted-foreground">Submitting creates a pending request only. The Jira site is changed only after an admin approves it.</p>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block text-[12.5px] font-medium">Change
                      <select data-testid="select-live-jira-operation" className="mt-1.5 h-9 w-full rounded-md border border-input bg-card px-2.5 text-[13px]" value={jiraIssue.operation} onChange={(event) => setJiraIssue((previous) => ({ ...previous, operation: event.target.value as "create" | "update" }))}>
                        <option value="create">Create issue</option>
                        <option value="update">Update existing issue</option>
                      </select>
                    </label>
                    {jiraIssue.operation === "create" ? <>
                      <label className="block text-[12.5px] font-medium">Project key
                        <input data-testid="input-live-jira-project" className="mt-1.5 h-9 w-full rounded-md border border-input bg-card px-2.5 text-[13px]" value={jiraIssue.projectKey ?? ""} onChange={(event) => setJiraIssue((previous) => ({ ...previous, projectKey: event.target.value.toUpperCase() }))} placeholder="Example: REV" maxLength={20} />
                      </label>
                      <label className="block text-[12.5px] font-medium">Issue type
                        <input data-testid="input-live-jira-issue-type" className="mt-1.5 h-9 w-full rounded-md border border-input bg-card px-2.5 text-[13px]" value={jiraIssue.issueType ?? "Task"} onChange={(event) => setJiraIssue((previous) => ({ ...previous, issueType: event.target.value }))} placeholder="Task" maxLength={80} />
                      </label>
                    </> : <label className="block text-[12.5px] font-medium">Existing Jira issue key
                      <input data-testid="input-live-jira-issue-key" className="mt-1.5 h-9 w-full rounded-md border border-input bg-card px-2.5 text-[13px]" value={jiraIssue.issueKey ?? ""} onChange={(event) => setJiraIssue((previous) => ({ ...previous, issueKey: event.target.value.toUpperCase() }))} placeholder="Example: REV-42" />
                    </label>}
                    <label className="block text-[12.5px] font-medium sm:col-span-2">Summary
                      <input data-testid="input-live-jira-summary" className="mt-1.5 h-9 w-full rounded-md border border-input bg-card px-2.5 text-[13px]" value={jiraIssue.summary} onChange={(event) => setJiraIssue((previous) => ({ ...previous, summary: event.target.value }))} placeholder="Short issue summary" maxLength={255} />
                    </label>
                    <label className="block text-[12.5px] font-medium sm:col-span-2">Description
                      <textarea data-testid="input-live-jira-description" className="mt-1.5 min-h-20 w-full rounded-md border border-input bg-card px-2.5 py-2 text-[13px]" value={jiraIssue.description} onChange={(event) => setJiraIssue((previous) => ({ ...previous, description: event.target.value }))} placeholder="Details for the proposed Jira issue" maxLength={10000} />
                    </label>
                  </div>
                  <button type="button" className={`${btn.primary} mt-3`} data-testid="button-submit-live-jira-action" disabled={!jiraIssue.summary.trim() || (jiraIssue.operation === "create" ? !jiraIssue.projectKey?.trim() || !jiraIssue.issueType?.trim() : !jiraIssue.issueKey?.trim()) || createJiraAction.isPending} onClick={submitLiveJiraAction}>
                    {createJiraAction.isPending ? "Submitting request…" : "Submit for admin approval"}
                  </button>
                </div> : <p className="mb-5 rounded-md border border-amber/20 bg-amber/[0.06] px-3 py-2 text-[12.5px] text-foreground" data-testid="notice-jira-read-only">This Jira connection is read-only. Reconnect with read-and-write access to submit live issue changes.</p>}
                {jiraActionsQuery.isLoading ? <p className="text-[13px] text-muted-foreground" data-testid="status-jira-actions-loading">Loading live Jira requests…</p> :
                  jiraActionsQuery.isError ? <div className="space-y-2" data-testid="status-jira-actions-error">
                    <p className="text-[13px] text-destructive">Could not load Jira requests: {errMsg(jiraActionsQuery.error)}</p>
                    <button type="button" className={btn.ghost} data-testid="button-retry-jira-actions" onClick={() => jiraActionsQuery.refetch()}>Retry</button>
                  </div> :
                    jiraActions.length === 0 ? <Empty title="No live Jira requests" body="New Jira changes will appear here for review before anything is written to the connected site." /> :
                      <div className="divide-y divide-border" data-testid="list-live-jira-actions">
                        {jiraActions.map((action) => {
                          const pending = /pending|review/i.test(action.status);
                          const failed = /fail/i.test(action.status);
                          const retryAvailable = failed && action.errorCode === "jira_rate_limited";
                          const retryNotBefore = action.retryAfterAt ? new Date(action.retryAfterAt).getTime() : 0;
                          const retryWaiting = retryNotBefore > Date.now();
                          return <article key={action.id} className="py-4 first:pt-0 last:pb-0" data-testid={`live-jira-action-${action.id}`}>
                            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-[14px] font-semibold">{action.payload.summary}</span>
                                  <Pill status={action.status} />
                                  <span className="rounded border border-primary/25 bg-primary/[0.04] px-2 py-0.5 text-[11px] font-medium text-primary">Live Jira · external change</span>
                                </div>
                                <p className="mt-1 text-[12.5px] text-muted-foreground">{action.operation === "create" ? `${action.payload.projectKey} · ${action.payload.issueType}` : action.payload.issueKey} · Requested {dt(action.createdAt, "d MMM, HH:mm")}</p>
                                <p className="mt-1 text-[12.5px] text-muted-foreground">{action.result && typeof action.result === "object" && "summary" in action.result ? String(action.result.summary) : action.lastError || action.errorCode || "No execution result yet"} · {action.attempts} attempt{action.attempts === 1 ? "" : "s"}</p>
                              </div>
                              {pending && isOrganizationAdmin && jiraWriteGranted && <button type="button" className={btn.primary} data-testid={`button-approve-live-jira-${action.id}`} disabled={approveJiraAction.isPending} onClick={() => approveLiveJiraAction(action)}>{approveJiraAction.isPending ? "Approving…" : "Approve and write to Jira"}</button>}
                              {retryAvailable && isOrganizationAdmin && <button type="button" className={btn.ghost} data-testid={`button-retry-live-jira-${action.id}`} disabled={retryJiraAction.isPending || retryWaiting} onClick={() => retryLiveJiraAction(action)}>{retryWaiting ? `Retry after ${dt(action.retryAfterAt ?? undefined, "HH:mm")}` : retryJiraAction.isPending ? "Retrying…" : "Retry approved write"}</button>}
                            </div>
                            {pending && !isOrganizationAdmin && <p className="mt-2 text-[12px] text-muted-foreground" data-testid={`text-jira-admin-approval-${action.id}`}>An organization admin must approve this before Jira is changed.</p>}
                            {pending && isOrganizationAdmin && !jiraWriteGranted && <p className="mt-2 text-[12px] text-muted-foreground" data-testid={`text-jira-write-scope-required-${action.id}`}>Reconnect Jira with read-and-write access before approving live changes.</p>}
                            <Disclosure label="Review Jira change details" className="mt-2" testId={`details-live-jira-${action.id}`}>
                              <div className="grid gap-x-8 sm:grid-cols-2">
                                <Field k="Operation" v={action.operation} />
                                <Field k="Jira issue" v={action.issueKey || action.payload.issueKey || "Not created yet"} />
                                <Field k="Created" v={dt(action.createdAt, "d MMM, HH:mm")} />
                                <Field k="Expires" v={dt(action.expiresAt, "d MMM, HH:mm")} />
                                <Field k="Approved by" v={action.approvedBy || "Not approved"} />
                                <Field k="Correlation ID" v={<span className="mono break-all">{action.correlationId || "—"}</span>} />
                              </div>
                              <pre className="mono mt-3 overflow-x-auto rounded-md bg-muted p-3 text-foreground">{JSON.stringify(action.payload, null, 2)}</pre>
                            </Disclosure>
                          </article>;
                        })}
                      </div>}
              </>}
      </Panel>

      <Panel title="Cross-system action approvals" meta={`${pendingActions.length} awaiting review`}>
        <p className="mb-5 text-[14px] text-muted-foreground">Synthetic demo actions only. Create a proposed practice work item from an opportunity; it remains local and does not contact Jira or any other vendor.</p>
        <div className="grid gap-3 rounded-lg border border-border bg-muted/25 p-4 md:grid-cols-[1.2fr_1fr_1fr_auto] md:items-end">
          <label className="block text-[13px] font-medium">Opportunity
            <select data-testid="select-action-opportunity" className="mt-1.5 h-10 w-full rounded-md border border-input bg-card px-3 text-[14px]" value={selectedOpportunity} onChange={(e) => setSelectedOpportunity(e.target.value)}>
              <option value="">Choose an opportunity</option>
              {opportunityOptions.map((opportunity) => <option key={opportunity.id} value={opportunity.id}>{opportunity.name} · {opportunity.account}</option>)}
            </select>
          </label>
          <label className="block text-[13px] font-medium">Synthetic practice destination
              <select data-testid="select-action-connector" className="mt-1.5 h-10 w-full rounded-md border border-input bg-card px-3 text-[14px]" value={selectedConnector} onChange={(e) => {
                const nextConnector = connectors.find((connector) => connector.id === e.target.value);
                setSelectedConnector(e.target.value);
                setActionKind(nextConnector?.category === "crm" ? "update_crm_note" : nextConnector?.id === "jira" ? "create_issue" : "create_task");
              }}>
              <option value="">Choose connector</option>
              {syntheticConnectors.map((connector) => <option key={connector.id} value={connector.id}>{connector.name} · synthetic</option>)}
            </select>
          </label>
          <label className="block text-[13px] font-medium">Record type
            <select data-testid="select-action-kind" className="mt-1.5 h-10 w-full rounded-md border border-input bg-card px-3 text-[14px]" value={actionKind} onChange={(e) => setActionKind(e.target.value as typeof actionKind)}>
                {actionKinds.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </label>
          <button type="button" className={btn.primary} data-testid="button-create-practice-action" disabled={!canSubmit || !selectedOpportunity || !selectedConnector || createAction.isPending} onClick={createPracticeAction}>{createAction.isPending ? "Preparing…" : "Submit for approval"}</button>
        </div>
        {actionConnector?.category === "work_management" && (
          <details className="disclose mt-3">
            <summary className="text-[13px] text-muted-foreground">Optional owner, priority and due date</summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <label className="text-[12px] font-medium">Assigned owner
                <input data-testid="input-action-assignee" className="mt-1 h-9 w-full rounded-md border border-input bg-card px-3 text-[13px]" value={assignee} onChange={(e) => setAssignee(e.target.value)} placeholder="Use opportunity owner" />
              </label>
              <label className="text-[12px] font-medium">Priority
                <select data-testid="select-action-priority" className="mt-1 h-9 w-full rounded-md border border-input bg-card px-3 text-[13px]" value={priority} onChange={(e) => setPriority(e.target.value as typeof priority)}>
                  {(["Low", "Normal", "High", "Urgent"] as const).map((item) => <option key={item} value={item}>{item}</option>)}
                </select>
              </label>
              <label className="text-[12px] font-medium">Due date
                <input type="date" data-testid="input-action-due-date" className="mt-1 h-9 w-full rounded-md border border-input bg-card px-3 text-[13px]" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
              </label>
            </div>
          </details>
        )}
        {ws?.demoPersona === "sales-rep" && <p className="mt-3 text-[13px] text-muted-foreground" data-testid="text-rep-cannot-approve">Sales Rep can submit a request. Only the designated Sales Manager / Approver can approve or reject it.</p>}
        {!canSubmit && <p className="mt-3 text-[13px] text-muted-foreground" data-testid="text-persona-required">Choose a demo persona before submitting a practice action.</p>}
        {data.actions.length === 0 ? <Empty title="No cross-system actions" body="Proposed synthetic connector actions will be listed here for review." /> : (
          <div className="mt-5 divide-y divide-border">
            {data.actions.map((action) => {
              const connector = connectors.find((item) => item.id === action.connectorId);
              const pending = /pending|review/i.test(action.status);
              const deciding = decideAction.isPending && decideAction.variables?.id === action.id;
              return <article key={action.id} className="py-4 first:pt-0 last:pb-0" data-testid={`action-${action.id}`}>
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[14px] font-semibold">{action.payload.title || action.payload.opportunityName}</span>
                      <Pill status={action.status} />
                      <span className="text-[12px] text-muted-foreground">{connector?.name ?? action.targetSystem} · synthetic</span>
                    </div>
                    <p className="mt-1 text-[13px] text-muted-foreground">{action.payload.account} · {action.payload.opportunityName} · {action.payload.kind.replaceAll("_", " ")}</p>
                    <p className="mt-1 text-[13px] text-muted-foreground">{action.outcome || "No outcome recorded"} · {action.attempts} attempt{action.attempts === 1 ? "" : "s"}{action.workItemId ? ` · work item ${action.workItemId}` : ""}</p>
                  </div>
                  {pending && <div className="flex flex-wrap gap-2">
                    <button type="button" className={btn.primary} data-testid={`button-approve-action-${action.id}`} disabled={!canApprove || deciding} onClick={() => decideAction.mutate({ id: action.id, data: { decision: "approve", payloadHash: action.payloadHash } }, { onSuccess: () => { invalidate(); toast({ title: "Practice action approved", description: "The synthetic adapter will process this record." }); }, onError: (error) => showMutationError("Approval failed", error) })}>{deciding ? "Saving…" : "Approve"}</button>
                    <button type="button" className={btn.ghost} data-testid={`button-reject-action-${action.id}`} disabled={!canApprove || deciding} onClick={() => decideAction.mutate({ id: action.id, data: { decision: "reject", payloadHash: action.payloadHash, reason: decisionReasons[action.id] || undefined } }, { onSuccess: invalidate, onError: (error) => showMutationError("Rejection failed", error) })}>Reject</button>
                  </div>}
                  {!pending && /fail|retry/i.test(`${action.status} ${action.outcome}`) && <button type="button" className={btn.ghost} data-testid={`button-retry-action-${action.id}`} disabled={!canApprove || retryAction.isPending} onClick={() => retryAction.mutate({ id: action.id }, { onSuccess: invalidate, onError: (error) => showMutationError("Retry failed", error) })}>{retryAction.isPending ? "Retrying…" : "Retry practice action"}</button>}
                </div>
                {pending && <label className="mt-3 block max-w-lg text-[12px] text-muted-foreground">Optional rejection reason
                  <input data-testid={`input-reason-${action.id}`} className="mt-1 h-9 w-full rounded-md border border-input bg-card px-3 text-[13px] text-foreground" value={decisionReasons[action.id] ?? ""} onChange={(e) => setDecisionReasons((prev) => ({ ...prev, [action.id]: e.target.value.slice(0, 500) }))} placeholder="Add a short reason" />
                </label>}
                <Disclosure label="Payload and approval record" className="mt-2" testId={`details-action-${action.id}`}>
                  <div className="grid gap-x-8 sm:grid-cols-2">
                    <Field k="Target" v={`${action.targetSystem} · ${action.targetRecord || "pending"}`} />
                    <Field k="Created" v={dt(action.createdAt, "d MMM, HH:mm")} />
                    <Field k="Expires" v={dt(action.expiresAt, "d MMM, HH:mm")} />
                    <Field k="Approved by" v={action.approvedBy || "Not approved"} />
                    <Field k="Payload hash" v={<span className="mono break-all">{action.payloadHash}</span>} />
                    <Field k="Idempotency key" v={<span className="mono break-all">{action.idempotencyKey}</span>} />
                  </div>
                  <pre className="mono mt-3 overflow-x-auto rounded-md bg-muted p-3 text-foreground">{JSON.stringify(action.payload, null, 2)}</pre>
                </Disclosure>
              </article>;
            })}
          </div>
        )}
      </Panel>

      <div className="grid gap-6 lg:grid-cols-[1.1fr_.9fr]">
        <Panel title="Workflow choices" meta="Workspace catalog">
          {data.workflows.length ? <div className="divide-y divide-border">
            {data.workflows.map((workflow) => <div key={workflow.id} className="py-3 first:pt-0 last:pb-0" data-testid={`workflow-${workflow.id}`}>
              <div className="flex flex-wrap items-center gap-2"><span className="text-[14px] font-medium">{workflow.name}</span><Pill status={workflow.status} /></div>
              <p className="mt-1 text-[13px] text-muted-foreground">{workflow.description}</p>
              <div className="mt-2 flex flex-wrap gap-1.5">{workflow.categories.map((category) => <span key={category} className="rounded bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">{category}</span>)}</div>
            </div>)}
          </div> : <Empty title="No workflows available" body="Workflow choices are supplied by the current workspace." />}
        </Panel>
        <Panel title="Connector activity" meta={`${data.events.length} recorded events`}>
          {data.events.length ? <ol className="max-h-[430px] divide-y divide-border overflow-y-auto">
            {data.events.map((event) => {
              const connector = connectors.find((item) => item.id === event.connectorId);
              return <li key={event.id} className="py-3 first:pt-0 last:pb-0" data-testid={`event-${event.id}`}>
                <div className="flex flex-wrap items-center gap-2"><span className="text-[13.5px] font-medium">{connector?.name ?? event.connectorId}</span><Pill status={event.status} /><span className="ml-auto text-[11.5px] text-muted-foreground">{dt(event.timestamp, "d MMM, HH:mm")}</span></div>
                <p className="mt-1 text-[12.5px] text-muted-foreground">{event.detail}</p>
                <div className="mono mt-1 break-all text-muted-foreground">{event.kind} · {event.correlationId}</div>
              </li>;
            })}
          </ol> : <Empty title="No connector activity yet" body="Synthetic tests and approved practice actions will be recorded here." />}
        </Panel>
      </div>

      <Panel title="Verified synthetic work items" meta={`${data.workItems.length} records`}>
        <p className="mb-4 text-[13px] text-muted-foreground">These are local adapter records only; they do not represent vendor data or live system writes.</p>
        {data.workItems.length ? <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-[13px]">
            <thead className="border-b border-border text-[11px] uppercase tracking-wide text-muted-foreground"><tr><th className="pb-2 font-medium">Record</th><th className="pb-2 font-medium">Connector</th><th className="pb-2 font-medium">Opportunity</th><th className="pb-2 font-medium">Status</th><th className="pb-2 font-medium">Owner / due</th><th className="pb-2 font-medium">Update</th></tr></thead>
            <tbody className="divide-y divide-border">{data.workItems.map((item) => {
              const draft = workItemDrafts[item.id] ?? { status: item.status as "Open" | "In progress" | "Blocked" | "Done", assignee: item.payload.assignee, priority: item.payload.priority as "Low" | "Normal" | "High" | "Urgent", dueDate: item.payload.dueDate };
              return <tr key={item.id} data-testid={`work-item-${item.id}`}>
                <td className="py-3"><div className="font-medium">{item.targetRecord}</div><div className="mono text-muted-foreground">{item.id}</div><div className="text-[11px] text-muted-foreground">{item.verified ? "Verified local record" : "Not verified"}</div></td>
                <td className="py-3">{item.targetSystem} · synthetic</td>
                <td className="py-3">{item.payload.opportunityName}<div className="text-muted-foreground">{item.payload.account}</div></td>
                <td className="py-3"><span className="font-medium">{item.status}</span><div className="text-muted-foreground">{item.payload.priority}</div></td>
                <td className="py-3">{item.payload.assignee}<div className="text-muted-foreground">Due {item.payload.dueDate}</div></td>
                <td className="py-3">
                  <details className="disclose">
                    <summary data-testid={`summary-work-update-${item.id}`} className="cursor-pointer text-primary">Request update</summary>
                    <div className="mt-2 min-w-48 space-y-2">
                      <select aria-label={`New status for ${item.targetRecord}`} data-testid={`select-work-status-${item.id}`} className="h-9 w-full rounded-md border border-input bg-card px-2 text-[12px]" value={draft.status} disabled={!canSubmit} onChange={(e) => setWorkItemDrafts((prev) => ({ ...prev, [item.id]: { ...draft, status: e.target.value as typeof draft.status } }))}>
                        {(["Open", "In progress", "Blocked", "Done"] as const).map((status) => <option key={status} value={status}>{status}</option>)}
                      </select>
                      <input aria-label={`Owner for ${item.targetRecord}`} data-testid={`input-work-owner-${item.id}`} className="h-9 w-full rounded-md border border-input bg-card px-2 text-[12px]" value={draft.assignee} disabled={!canSubmit} onChange={(e) => setWorkItemDrafts((prev) => ({ ...prev, [item.id]: { ...draft, assignee: e.target.value } }))} />
                      <select aria-label={`Priority for ${item.targetRecord}`} data-testid={`select-work-priority-${item.id}`} className="h-9 w-full rounded-md border border-input bg-card px-2 text-[12px]" value={draft.priority} disabled={!canSubmit} onChange={(e) => setWorkItemDrafts((prev) => ({ ...prev, [item.id]: { ...draft, priority: e.target.value as typeof draft.priority } }))}>
                        {(["Low", "Normal", "High", "Urgent"] as const).map((value) => <option key={value} value={value}>{value} priority</option>)}
                      </select>
                      <input type="date" aria-label={`Due date for ${item.targetRecord}`} data-testid={`input-work-due-date-${item.id}`} className="h-9 w-full rounded-md border border-input bg-card px-2 text-[12px]" value={draft.dueDate} disabled={!canSubmit} onChange={(e) => setWorkItemDrafts((prev) => ({ ...prev, [item.id]: { ...draft, dueDate: e.target.value } }))} />
                      <button type="button" className={btn.ghost} data-testid={`button-submit-work-update-${item.id}`} disabled={!canSubmit || createAction.isPending || (draft.status === item.status && draft.assignee === item.payload.assignee && draft.priority === item.payload.priority && draft.dueDate === item.payload.dueDate)} onClick={() => requestWorkItemUpdate(item)}>Submit update for approval</button>
                    </div>
                  </details>
                </td>
              </tr>;
            })}</tbody>
          </table>
        </div> : <Empty title="No verified records" body="A record appears after an approved synthetic ClickUp, Jira or CRM practice action completes." />}
      </Panel>

      <Panel title="Illustrative business setup" meta="Demo configuration">
        <p className="mb-5 text-[13px] leading-relaxed text-muted-foreground">These choices are illustrative placeholders only. They do not provision integrations, seats, permissions, usage metering, or paid services.</p>
        <div className="grid gap-4 md:grid-cols-2">
          <label className="block text-[13px] font-medium">Industry
            <input data-testid="input-business-industry" className="mt-1.5 h-10 w-full rounded-md border border-input bg-card px-3 text-[14px]" value={business.industry} disabled={!canApprove} onChange={(e) => changeBusiness("industry", e.target.value)} />
          </label>
          <label className="block text-[13px] font-medium">Plan name
            <input data-testid="input-business-plan" className="mt-1.5 h-10 w-full rounded-md border border-input bg-card px-3 text-[14px]" value={business.planName} disabled={!canApprove} onChange={(e) => changeBusiness("planName", e.target.value)} />
          </label>
          <TagField title="Modules" testId="input-business-modules" value={business.modules} disabled={!canApprove} onChange={(v) => changeBusiness("modules", v)} />
          <TagField title="Illustrative plan entitlements" testId="input-business-entitlements" value={business.planEntitlements} disabled={!canApprove} onChange={(v) => changeBusiness("planEntitlements", v)} />
          <TagField title="Workflow set" testId="input-business-workflows" value={business.workflows} disabled={!canApprove} onChange={(v) => changeBusiness("workflows", v)} />
          <TagField title="User roles" testId="input-business-roles" value={business.userRoles} disabled={!canApprove} onChange={(v) => changeBusiness("userRoles", v)} />
          <TagField title="Packaging dimensions" testId="input-business-packaging" value={business.packagingDimensions} disabled={!canApprove} onChange={(v) => changeBusiness("packagingDimensions", v)} />
        </div>
        <div className="mt-5 grid gap-3 sm:grid-cols-3">
          <NumberField label="Active users" testId="input-limit-users" value={business.usageLimits.activeUsers} disabled={!canApprove} onChange={(v) => changeBusiness("usageLimits", { ...business.usageLimits, activeUsers: v })} />
          <NumberField label="Active workflows" testId="input-limit-workflows" value={business.usageLimits.activeWorkflows} disabled={!canApprove} onChange={(v) => changeBusiness("usageLimits", { ...business.usageLimits, activeWorkflows: v })} />
          <NumberField label="Monthly runs" testId="input-limit-runs" value={business.usageLimits.monthlyRuns} disabled={!canApprove} onChange={(v) => changeBusiness("usageLimits", { ...business.usageLimits, monthlyRuns: v })} />
        </div>
        <div className="mt-4 rounded-md bg-muted/60 px-4 py-3 text-[13px] text-muted-foreground" data-testid="text-pricing-note">{business.pricingNote}</div>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" className={btn.primary} data-testid="button-save-business-config" disabled={!canApprove || !configDraft || updateBusiness.isPending} onClick={saveBusinessConfig}>{updateBusiness.isPending ? "Saving…" : "Save illustrative setup"}</button>
          {configDraft && <button type="button" className={btn.ghost} data-testid="button-discard-business-config" onClick={() => setConfigDraft(null)}>Discard changes</button>}
        </div>
      </Panel>
    </div>
  );
}

function ControlRow({ label, detail, checked, disabled, testId, onChange }: { label: string; detail: string; checked: boolean; disabled: boolean; testId: string; onChange: (value: boolean) => void }) {
  return <div className="flex items-center justify-between gap-4">
    <div><div className="text-[13px] font-medium">{label}</div><div className="text-[11.5px] leading-snug text-muted-foreground">{detail}</div></div>
    <Switch data-testid={testId} checked={checked} disabled={disabled} onCheckedChange={onChange} aria-label={label} />
  </div>;
}

function InfoList({ title, items }: { title: string; items: string[] }) {
  return <div><div className="mb-1 text-[12px] font-semibold">{title}</div>{items.length ? <ul className="list-disc space-y-1 pl-4 text-[12px] text-muted-foreground">{items.map((item, index) => <li key={`${item}-${index}`}>{item}</li>)}</ul> : <p className="text-[12px] text-muted-foreground">None listed</p>}</div>;
}

function FieldMappingEditor({ title, mappings, disabled, testId, onChange }: { title: string; mappings: IntegrationFieldMapping[]; disabled: boolean; testId: string; onChange: (mappings: IntegrationFieldMapping[]) => void }) {
  const updateMapping = (index: number, key: keyof IntegrationFieldMapping, value: string) => {
    onChange(mappings.map((mapping, row) => row === index ? { ...mapping, [key]: value } : mapping));
  };
  return <div className="mt-4 border-t border-border pt-3" data-testid={`field-mappings-${testId}`}>
    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
      <div>
        <h3 className="text-[12.5px] font-semibold">{title}</h3>
        <p className="text-[11.5px] text-muted-foreground">Saved as setup metadata only; no field transformation is applied to demo records or a provider.</p>
      </div>
      <button type="button" className={btn.ghost} disabled={disabled || mappings.length >= 40} data-testid={`button-add-mapping-${testId}`} onClick={() => onChange([...mappings, { sourceField: "", targetField: "" }])}>Add mapping</button>
    </div>
    {mappings.length ? <div className="space-y-2">
      {mappings.map((mapping, index) => <div key={`${testId}-${index}`} className="grid grid-cols-[1fr_1fr_auto] items-center gap-2">
        <input aria-label={`${title} source field ${index + 1}`} data-testid={`input-mapping-source-${testId}-${index}`} className="h-9 min-w-0 rounded-md border border-input bg-card px-2.5 text-[12px]" placeholder="Source field" value={mapping.sourceField} disabled={disabled} onChange={(event) => updateMapping(index, "sourceField", event.target.value)} />
        <input aria-label={`${title} target field ${index + 1}`} data-testid={`input-mapping-target-${testId}-${index}`} className="h-9 min-w-0 rounded-md border border-input bg-card px-2.5 text-[12px]" placeholder="Target field" value={mapping.targetField} disabled={disabled} onChange={(event) => updateMapping(index, "targetField", event.target.value)} />
        <button type="button" className={btn.ghost} aria-label={`Remove mapping ${index + 1}`} data-testid={`button-remove-mapping-${testId}-${index}`} disabled={disabled} onClick={() => onChange(mappings.filter((_, row) => row !== index))}>Remove</button>
      </div>)}
    </div> : <p className="text-[11.5px] text-muted-foreground" data-testid={`empty-mappings-${testId}`}>No field mappings configured.</p>}
  </div>;
}

function TagField({ title, value, disabled, testId, onChange }: { title: string; value: string[]; disabled: boolean; testId: string; onChange: (value: string[]) => void }) {
  return <label className="block text-[13px] font-medium">{title}
    <input data-testid={testId} className="mt-1.5 h-10 w-full rounded-md border border-input bg-card px-3 text-[14px]" value={listValue(value)} disabled={disabled} onChange={(e) => onChange(parseList(e.target.value))} />
    <span className="mt-1 block text-[11.5px] font-normal text-muted-foreground">Separate items with commas.</span>
  </label>;
}

function NumberField({ label, value, disabled, testId, onChange }: { label: string; value: number; disabled: boolean; testId: string; onChange: (value: number) => void }) {
  return <label className="block text-[13px] font-medium">{label}
    <input type="number" min={1} data-testid={testId} className="mt-1.5 h-10 w-full rounded-md border border-input bg-card px-3 text-[14px]" value={value} disabled={disabled} onChange={(e) => onChange(Math.max(1, Number(e.target.value) || 1))} />
  </label>;
}
