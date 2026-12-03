import { pool } from "@workspace/db";
import { seedState } from "./seed";
import { DomainError, type State, type Context } from "./types";
import { audit } from "./controller";
import { personaIdentity } from "./demo-personas";
import { initialBusinessConfig } from "./integrations";

// All identifiers come from this fixed registry. Values always use bound parameters.
const collections = {
  profiles: "profiles", accounts: "accounts", leads: "leads",
  opportunities: "opportunities", activities: "activities", runs: "agent_runs",
  recommendations: "agent_recommendations", approvals: "approval_requests",
  tools: "tool_executions", audit: "audit_logs", evaluations: "evaluation_cases",
  integrationPreferences: "integration_connections", providerSetups: "integration_provider_setups", integrationEvents: "integration_events",
  integrationActions: "integration_action_requests", mockWorkItems: "mock_connector_records",
  agentConfigurations: "agent_configurations", workflowDefinitions: "workflow_definitions",
  workflowRuns: "workflow_runs", workflowSteps: "workflow_steps",
} as const;
type Collection = keyof typeof collections;
type Document = { id: string; tenantId: string; idempotencyKey?: string; connectorId?: string };

export async function withState<T>(context: Context, operation: (state: State) => Promise<T> | T): Promise<T> {
  const client = await pool.connect();
  let result!: T;
  let domainError: DomainError | undefined;
  try {
    await client.query("BEGIN");
    await client.query("INSERT INTO tenants (id, name, data) VALUES ($1,$2,$3) ON CONFLICT (id) DO NOTHING", [context.tenantId, "Acme Revenue Labs", {}]);
    // Serialises approval decisions, retries and simultaneous recovery requests,
    // including across different Node processes. No in-memory-only idempotency.
    const locked = await client.query("SELECT data FROM tenants WHERE id=$1 FOR UPDATE", [context.tenantId]);
    const metadata = locked.rows[0].data as Partial<State>;
    const state = seedState(context.tenantId);
    const emptyCollections = new Set<Collection>();
    if (metadata.seededAt) {
      state.seededAt = metadata.seededAt;
      state.settings = metadata.settings!;
      state.name = metadata.name!;
      state.businessConfig = (metadata.businessConfig as State["businessConfig"] | undefined) ?? initialBusinessConfig();
      for (const [key, table] of Object.entries(collections)) {
        const orderBy = key === "providerSetups" ? "connector_id" : "created_at,id";
        const rows = await client.query(`SELECT data FROM "${table}" WHERE tenant_id=$1 ORDER BY ${orderBy}`, [context.tenantId]);
        if (rows.rows.length === 0 && (key === "agentConfigurations" || key === "workflowDefinitions")) {
          emptyCollections.add(key);
        } else {
          (state[key as Collection] as Document[]) = rows.rows.map(r => r.data);
        }
      }
    }
    const previous = new Map<string, string>();
    if (metadata.seededAt) for (const key of Object.keys(collections) as Collection[]) {
      if (emptyCollections.has(key)) continue;
      for (const record of state[key]) previous.set(`${key}:${record.id}`, JSON.stringify(record));
    }
    if (context.authSource === "demo-persona" && context.demoPersona) {
      const expected = personaIdentity(context.demoPersona);
      if (context.userId !== expected.userId || context.role !== expected.role) {
        domainError = new DomainError(403, "Demo persona does not match the server-issued role");
      } else {
        const profile = state.profiles.find(p => p.id === context.userId && p.tenantId === context.tenantId);
        if (!profile) {
          state.profiles.push({ id: expected.userId, tenantId: context.tenantId, name: expected.label, role: expected.role });
          audit(state, context, "demo.persona_selected", expected.userId, "demo-persona", "Succeeded", `${expected.label} selected in the shared synthetic demo workspace; this is not production authentication or tenant isolation.`);
        } else if (profile.role !== expected.role) {
          domainError = new DomainError(403, "Stored demo persona role does not match its fixed server mapping");
        }
      }
    } else if (context.userId || context.authSource !== "anonymous") {
      domainError = new DomainError(403, "Clerk identities do not receive demo roles automatically");
    }
    if (!domainError) {
      try { result = await operation(state); }
      catch (e) {
        if (!(e instanceof DomainError)) throw e;
        domainError = e;
        audit(state, context, "request.blocked", "governance", "request-guard", "Blocked", e.message);
      }
    } else {
      audit(state, context, "request.blocked", "governance", "request-guard", "Blocked", domainError.message);
    }
    for (const [key, table] of Object.entries(collections)) {
      for (const record of state[key as Collection] as Document[]) {
        if (record.tenantId !== context.tenantId) throw new Error("Cross-tenant persistence rejected");
        if (previous.get(`${key}:${record.id}`) === JSON.stringify(record)) continue;
        if (key === "activities") {
          await client.query(`INSERT INTO activities (tenant_id,id,data,idempotency_key) VALUES ($1,$2,$3,$4) ON CONFLICT (tenant_id,id) DO UPDATE SET data=EXCLUDED.data,idempotency_key=EXCLUDED.idempotency_key`, [context.tenantId, record.id, JSON.stringify(record), record.idempotencyKey ?? null]);
        } else if (key === "integrationPreferences") {
          await client.query(`INSERT INTO "integration_connections" (tenant_id,id,connector_id,data) VALUES ($1,$2,$3,$4) ON CONFLICT (tenant_id,id) DO UPDATE SET data=EXCLUDED.data`, [context.tenantId, record.id, record.connectorId, JSON.stringify(record)]);
        } else if (key === "providerSetups") {
          await client.query(`INSERT INTO "integration_provider_setups" (tenant_id,connector_id,data) VALUES ($1,$2,$3) ON CONFLICT (tenant_id,connector_id) DO UPDATE SET data=EXCLUDED.data,updated_at=now()`, [context.tenantId, record.connectorId, JSON.stringify(record)]);
        } else if (key === "integrationActions") {
          await client.query(`INSERT INTO "integration_action_requests" (tenant_id,id,idempotency_key,data) VALUES ($1,$2,$3,$4) ON CONFLICT (tenant_id,id) DO UPDATE SET data=EXCLUDED.data,idempotency_key=EXCLUDED.idempotency_key`, [context.tenantId, record.id, record.idempotencyKey, JSON.stringify(record)]);
        } else if (key === "mockWorkItems") {
          await client.query(`INSERT INTO "mock_connector_records" (tenant_id,id,idempotency_key,data) VALUES ($1,$2,$3,$4) ON CONFLICT (tenant_id,id) DO UPDATE SET data=EXCLUDED.data,idempotency_key=EXCLUDED.idempotency_key`, [context.tenantId, record.id, record.idempotencyKey, JSON.stringify(record)]);
        } else if (key === "audit") {
          await client.query(`INSERT INTO audit_logs (tenant_id,id,data) VALUES ($1,$2,$3) ON CONFLICT (tenant_id,id) DO NOTHING`, [context.tenantId, record.id, JSON.stringify(record)]);
        } else {
          await client.query(`INSERT INTO "${table}" (tenant_id,id,data) VALUES ($1,$2,$3) ON CONFLICT (tenant_id,id) DO UPDATE SET data=EXCLUDED.data`, [context.tenantId, record.id, JSON.stringify(record)]);
        }
      }
    }
    await client.query("UPDATE tenants SET data=$2 WHERE id=$1", [context.tenantId, JSON.stringify({ name: state.name, seededAt: state.seededAt, settings: state.settings, businessConfig: state.businessConfig })]);
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally { client.release(); }
  if (domainError) throw domainError;
  return result;
}
