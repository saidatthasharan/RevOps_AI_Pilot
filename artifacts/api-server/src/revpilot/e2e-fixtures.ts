import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { clerkClient } from "@clerk/express";
import { pool } from "@workspace/db";
import { finishRecovery, startRecovery } from "./controller";
import { recommend } from "./intelligence";
import { withState } from "./repository";
import { DEMO_TENANT, type Context } from "./types";

if (process.env.REVPILOT_E2E !== "1") {
  throw new Error("E2E fixtures may only run through the dedicated browser-test command.");
}
if (!process.env.CLERK_PUBLISHABLE_KEY?.startsWith("pk_test_") || !process.env.CLERK_SECRET_KEY?.startsWith("sk_test_")) {
  throw new Error("RevPilot browser tests require Clerk development test keys.");
}

const context: Context = {
  tenantId: DEMO_TENANT,
  userId: "demo-persona:sales-rep",
  role: "sales_rep",
  demoPersona: "sales-rep",
  authSource: "demo-persona",
};

async function removeStaleSyntheticFixtures() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const opportunities = await client.query(
      "SELECT id, data->>'accountId' AS account_id FROM opportunities WHERE tenant_id=$1 AND id LIKE 'e2e-opportunity-%'",
      [DEMO_TENANT],
    );
    const opportunityIds = opportunities.rows.map(row => row.id as string);
    const accountIds = opportunities.rows.map(row => row.account_id as string);
    const runs = await client.query(
      "SELECT data->>'id' AS id, data->>'correlationId' AS correlation_id FROM agent_runs WHERE tenant_id=$1 AND data->>'opportunityId'=ANY($2::text[])",
      [DEMO_TENANT, opportunityIds],
    );
    const runIds = runs.rows.map(row => row.id as string);
    const correlationIds = runs.rows.map(row => row.correlation_id as string);
    const approvals = await client.query(
      "SELECT id FROM approval_requests WHERE tenant_id=$1 AND data->>'runId'=ANY($2::text[])",
      [DEMO_TENANT, runIds],
    );
    const approvalIds = approvals.rows.map(row => row.id as string);
    const activities = await client.query(
      "SELECT id FROM activities WHERE tenant_id=$1 AND data->>'opportunityId'=ANY($2::text[])",
      [DEMO_TENANT, opportunityIds],
    );
    const activityIds = activities.rows.map(row => row.id as string);
    const entityIds = [...opportunityIds, ...runIds, ...approvalIds, ...activityIds];

    await client.query(
      "DELETE FROM audit_logs WHERE tenant_id=$1 AND (data->>'correlationId'=ANY($2::text[]) OR data->>'entityId'=ANY($3::text[]))",
      [DEMO_TENANT, correlationIds, entityIds],
    );
    await client.query("DELETE FROM tool_executions WHERE tenant_id=$1 AND data->>'runId'=ANY($2::text[])", [DEMO_TENANT, runIds]);
    await client.query("DELETE FROM activities WHERE tenant_id=$1 AND data->>'opportunityId'=ANY($2::text[])", [DEMO_TENANT, opportunityIds]);
    await client.query("DELETE FROM approval_requests WHERE tenant_id=$1 AND id=ANY($2::text[])", [DEMO_TENANT, approvalIds]);
    await client.query("DELETE FROM agent_recommendations WHERE tenant_id=$1 AND data->>'runId'=ANY($2::text[])", [DEMO_TENANT, runIds]);
    await client.query("DELETE FROM agent_runs WHERE tenant_id=$1 AND data->>'opportunityId'=ANY($2::text[])", [DEMO_TENANT, opportunityIds]);
    await client.query("DELETE FROM opportunities WHERE tenant_id=$1 AND id=ANY($2::text[])", [DEMO_TENANT, opportunityIds]);
    await client.query("DELETE FROM accounts WHERE tenant_id=$1 AND id=ANY($2::text[])", [DEMO_TENANT, accountIds]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

try {
  if (process.argv[2] === "--cleanup") {
    const fixtureFile = process.argv[3];
    if (!fixtureFile) throw new Error("Provide the generated fixture file for cleanup.");
    const fixtures = JSON.parse(readFileSync(fixtureFile, "utf8")) as Record<string, {
      id: string;
      runId: string;
      recommendationId: string;
      opportunityId: string;
      accountId: string;
      correlationId: string;
      idempotencyKey: string;
    }>;
    const emailFile = process.argv[4];
    let testEmail: string | undefined;
    if (emailFile) {
      try {
        const metadata = JSON.parse(readFileSync(emailFile, "utf8")) as { email?: string };
        if (metadata.email?.startsWith("revpilot-browser+clerk_test_") && metadata.email.endsWith("@example.com")) {
          testEmail = metadata.email;
        }
      } catch {
        // Signup may not have started; there is no test user to remove.
      }
    }

    const clerkUserIds: string[] = [];
    if (testEmail) {
      const result = await clerkClient.users.getUserList({ emailAddress: [testEmail] });
      for (const user of result.data) {
        if (!user.emailAddresses.some(address => address.emailAddress === testEmail)) continue;
        await clerkClient.users.deleteUser(user.id);
        clerkUserIds.push(user.id);
      }
    }

    const values = Object.values(fixtures);
    const runIds = values.map(value => value.runId);
    const approvalIds = values.map(value => value.id);
    const recommendationIds = values.map(value => value.recommendationId);
    const opportunityIds = values.map(value => value.opportunityId);
    const accountIds = values.map(value => value.accountId);
    const correlationIds = values.map(value => value.correlationId);
    const idempotencyKeys = values.map(value => value.idempotencyKey);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const activityRows = await client.query(
        "SELECT id FROM activities WHERE tenant_id=$1 AND idempotency_key=ANY($2::text[])",
        [DEMO_TENANT, idempotencyKeys],
      );
      const entityIds = [...runIds, ...approvalIds, ...opportunityIds, ...activityRows.rows.map(row => row.id as string)];
      await client.query(
        "DELETE FROM audit_logs WHERE tenant_id=$1 AND (data->>'correlationId'=ANY($2::text[]) OR data->>'entityId'=ANY($3::text[]))",
        [DEMO_TENANT, correlationIds, entityIds],
      );
      await client.query("DELETE FROM tool_executions WHERE tenant_id=$1 AND data->>'runId'=ANY($2::text[])", [DEMO_TENANT, runIds]);
      await client.query("DELETE FROM activities WHERE tenant_id=$1 AND idempotency_key=ANY($2::text[])", [DEMO_TENANT, idempotencyKeys]);
      await client.query("DELETE FROM approval_requests WHERE tenant_id=$1 AND id=ANY($2::text[])", [DEMO_TENANT, approvalIds]);
      await client.query("DELETE FROM agent_recommendations WHERE tenant_id=$1 AND id=ANY($2::text[])", [DEMO_TENANT, recommendationIds]);
      await client.query("DELETE FROM agent_runs WHERE tenant_id=$1 AND id=ANY($2::text[])", [DEMO_TENANT, runIds]);
      await client.query("DELETE FROM opportunities WHERE tenant_id=$1 AND id=ANY($2::text[])", [DEMO_TENANT, opportunityIds]);
      await client.query("DELETE FROM accounts WHERE tenant_id=$1 AND id=ANY($2::text[])", [DEMO_TENANT, accountIds]);
      if (clerkUserIds.length) {
        await client.query("DELETE FROM profiles WHERE tenant_id=$1 AND id=ANY($2::text[])", [DEMO_TENANT, clerkUserIds]);
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    process.stdout.write("E2E synthetic fixtures and the disposable Clerk test user were removed.");
  } else {
    const marker = randomUUID();
    await removeStaleSyntheticFixtures();
    const fixtures = await withState(context, state => {
      const cases = [
        { key: "approve", opportunityId: `e2e-opportunity-approve-${marker}`, accountId: `e2e-account-approve-${marker}`, subject: `E2E exact approval ${marker}`, draft: `Synthetic browser-test draft for exact approval ${marker}.` },
        { key: "reject", opportunityId: `e2e-opportunity-reject-${marker}`, accountId: `e2e-account-reject-${marker}`, subject: `E2E rejection ${marker}`, draft: `Synthetic browser-test draft for rejection ${marker}.` },
        { key: "retry", opportunityId: `e2e-opportunity-retry-${marker}`, accountId: `e2e-account-retry-${marker}`, subject: `E2E retry ${marker}`, draft: `Synthetic browser-test draft for retry ${marker}.` },
      ] as const;
      const result: Record<string, {
        id: string;
        runId: string;
        recommendationId: string;
        opportunityId: string;
        accountId: string;
        correlationId: string;
        idempotencyKey: string;
        actionHash: string;
        subject: string;
        draft: string;
      }> = {};
      const template = state.opportunities[0];
      const accountTemplate = state.accounts[0];
      if (!template || !accountTemplate) throw new Error("Synthetic seed records are unavailable.");

      for (const item of cases) {
        const account = { ...accountTemplate, id: item.accountId, name: `E2E Synthetic ${item.key} ${marker}` };
        const opportunity = {
          ...template,
          id: item.opportunityId,
          name: `E2E Synthetic ${item.key} ${marker}`,
          account: account.name,
          accountId: account.id,
          email: `revpilot-e2e-${item.key}-${marker}@example.invalid`,
          activities: [],
        };
        state.accounts.push(account);
        state.opportunities.push(opportunity);

        const { run } = startRecovery(state, context, opportunity.id);
        const recommendation = recommend(opportunity);
        finishRecovery(state, context, run, {
          ...recommendation,
          subject: item.subject,
          draft: item.draft,
          provider: "Deterministic demo",
        });
        const approval = state.approvals.find(candidate => candidate.runId === run.id);
        const storedRecommendation = state.recommendations.find(candidate => candidate.runId === run.id);
        if (!approval || !storedRecommendation) throw new Error(`Failed to create the ${item.key} browser fixture.`);
        result[item.key] = {
          id: approval.id,
          runId: run.id,
          recommendationId: storedRecommendation.id,
          opportunityId: opportunity.id,
          accountId: account.id,
          correlationId: run.correlationId,
          idempotencyKey: approval.idempotencyKey,
          actionHash: approval.actionHash,
          subject: approval.action.subject,
          draft: approval.action.content,
        };
      }
      return result;
    });
    process.stdout.write(JSON.stringify(fixtures));
  }
} finally {
  await pool.end();
}
