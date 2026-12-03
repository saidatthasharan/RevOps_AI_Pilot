import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { setupClerkTestingToken } from "@clerk/testing/playwright";
import { expect, test } from "@playwright/test";

type Fixture = { id: string; actionHash: string; subject: string; draft: string };
const fixtures = JSON.parse(
  readFileSync("/tmp/revpilot-e2e-fixtures.json", "utf8"),
) as Record<"approve" | "reject" | "retry", Fixture>;
let originalSettings: {
  operatingMode: "Observe" | "Approve" | "Autonomous";
  simulateFailure: boolean;
} | undefined;
let settingsChanged = false;

test.afterEach(async ({ page, baseURL }) => {
  if (!settingsChanged || !originalSettings || !baseURL) return;
  if (!(await page.getByTestId("button-signout").isVisible().catch(() => false))) return;
  const origin = new URL(baseURL).origin;
  const response = await page.request.patch(`${origin}/api/revpilot/settings`, {
    headers: { Origin: origin },
    data: originalSettings,
  });
  expect(response.ok()).toBeTruthy();
  settingsChanged = false;
});

async function setFailureInjection(
  page: import("@playwright/test").Page,
  enabled: boolean,
) {
  await page.goto("/settings");
  const failureSwitch = page.getByTestId("switch-failure");
  const currentlyEnabled = (await failureSwitch.getAttribute("aria-checked")) === "true";
  if (currentlyEnabled === enabled) return;
  await failureSwitch.click();
  settingsChanged = true;
  await page.getByTestId("button-save-settings").click();
  await expect(page.getByTestId("button-save-settings")).toBeDisabled();
}

test("Clerk signup, sign-in, approval decisions, retry, persistence, and mobile navigation", async ({ page, baseURL }) => {
  if (!baseURL) throw new Error("Playwright baseURL is required.");
  await setupClerkTestingToken({ page });
  const origin = new URL(baseURL).origin;
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));

  const workspaceResponse = await page.request.get(`${origin}/api/revpilot/workspace`);
  expect(workspaceResponse.ok()).toBeTruthy();
  const originalWorkspace = await workspaceResponse.json() as {
    settings: { operatingMode: "Observe" | "Approve" | "Autonomous"; simulateFailure: boolean };
  };
  originalSettings = {
    operatingMode: originalWorkspace.settings.operatingMode,
    simulateFailure: originalWorkspace.settings.simulateFailure,
  };

  const anonymousDecision = await page.request.post(
    `${origin}/api/revpilot/approvals/${fixtures.approve.id}/decision`,
    {
      headers: { Origin: origin },
      data: { decision: "approve", actionHash: fixtures.approve.actionHash },
    },
  );
  expect(anonymousDecision.status()).toBe(401);

  const email = `revpilot-browser+clerk_test_${randomUUID()}@example.com`;
  const password = `${randomBytes(24).toString("base64url")}A1!`;
  writeFileSync("/tmp/revpilot-e2e-user.json", JSON.stringify({ email }), { mode: 0o600 });

  await test.step("sign up with a real development-only Clerk identity", async () => {
    await page.goto(`/approvals/${fixtures.approve.id}`);
    await expect(page.getByTestId("cta-auth")).toBeVisible();
    await expect(page.getByTestId("button-approve")).toBeDisabled();
    await expect(page.getByTestId("text-draft")).toHaveText(fixtures.approve.draft);
    await page.getByTestId("link-signup-cta").click();
    await expect(page.locator('input[name="emailAddress"]')).toBeVisible();

    const firstName = page.locator('input[name="firstName"]');
    if (await firstName.isVisible().catch(() => false)) await firstName.fill("RevPilot");
    const lastName = page.locator('input[name="lastName"]');
    if (await lastName.isVisible().catch(() => false)) await lastName.fill("Browser Test");
    const username = page.locator('input[name="username"]');
    if (await username.isVisible().catch(() => false)) await username.fill(`revpilot${Date.now()}`);

    await page.locator('input[name="emailAddress"]').fill(email);
    await page.locator('input[name="password"]').fill(password);
    const legal = page.locator('input[name="legalAccepted"]');
    if (await legal.isVisible().catch(() => false)) await legal.check();
    const prepareVerification = page.waitForResponse(
      response => response.url().includes("prepare_verification") && response.ok(),
    );
    await page.getByRole("button", { name: /^continue$/i }).last().click();
    await prepareVerification;

    const verificationCode = page.getByRole("textbox", { name: "Enter verification code" });
    await expect(verificationCode).toBeVisible();
    await verificationCode.pressSequentially("424242");
    await expect(page.getByTestId("button-signout")).toBeVisible();
    await expect(page.getByTestId("button-approve")).toBeDisabled();
    const persona = page.getByTestId("select-demo-persona");
    await expect(persona).toHaveValue("");
    await persona.selectOption("sales-manager");
    await expect(persona).toHaveValue("sales-manager");
    await expect(page.getByTestId("button-approve")).toBeEnabled();
  });

  await test.step("sign in from an approval and return to that approval", async () => {
    const persona = page.getByTestId("select-demo-persona");
    await persona.selectOption("");
    await expect(persona).toHaveValue("");
    await page.getByTestId("button-signout").click();
    await expect(page.getByTestId("link-signin")).toBeVisible();
    await page.goto(`/approvals/${fixtures.approve.id}`);
    await expect(page.getByTestId("cta-auth")).toBeVisible();
    await page.getByTestId("link-signin-cta").click();

    const identifier = page.locator('input[name="identifier"], input[name="emailAddress"]').first();
    await expect(identifier).toBeVisible();
    await identifier.fill(email);
    await page.getByRole("button", { name: /^continue$/i }).last().click();
    const passwordInput = page.locator('input[name="password"]');
    await expect(passwordInput).toBeVisible();
    await passwordInput.fill(password);
    await page.getByRole("button", { name: /^continue$/i }).last().click();

    await expect(page).toHaveURL(new RegExp(`/approvals/${fixtures.approve.id}$`));
    await expect(page.getByTestId("button-approve")).toBeDisabled();
    await persona.selectOption("sales-manager");
    await expect(persona).toHaveValue("sales-manager");
    await expect(page.getByTestId("button-approve")).toBeEnabled();
  });

  await test.step("approve exactly the displayed draft and confirm it survives reload", async () => {
    await setFailureInjection(page, false);
    await page.goto(`/approvals/${fixtures.approve.id}`);
    await expect(page.getByTestId("text-draft")).toHaveText(fixtures.approve.draft);
    await expect(page.getByText(fixtures.approve.subject, { exact: true })).toBeVisible();
    await page.getByTestId("button-approve").click();
    await expect(page.getByTestId("status-Executed").first()).toBeVisible();
    await page.reload();
    await expect(page.getByTestId("text-draft")).toHaveText(fixtures.approve.draft);
    await expect(page.getByTestId("status-Executed").first()).toBeVisible();
    await expect(page.getByText(/Simulated CRM activity created and verified/)).toBeVisible();
  });

  await test.step("reject a synthetic action without executing it", async () => {
    await page.goto(`/approvals/${fixtures.reject.id}`);
    await expect(page.getByTestId("text-draft")).toHaveText(fixtures.reject.draft);
    await page.getByTestId("button-reject").click();
    await expect(page.getByTestId("status-Rejected").first()).toBeVisible();
    await expect(page.getByText(/Nothing executed/)).toBeVisible();
    await page.reload();
    await expect(page.getByTestId("status-Rejected").first()).toBeVisible();
    await expect(page.getByTestId("button-retry")).toHaveCount(0);
  });

  await test.step("inject a simulated failure, retry once, and persist the result", async () => {
    await setFailureInjection(page, true);

    await page.goto(`/approvals/${fixtures.retry.id}`);
    await page.getByTestId("button-approve").click();
    await expect(page.getByTestId("status-Execution failed").first()).toBeVisible();
    await expect(page.getByTestId("button-retry")).toBeEnabled();
    await page.getByTestId("button-retry").click();
    await expect(page.getByTestId("status-Executed").first()).toBeVisible();
    await page.reload();
    await expect(page.getByTestId("status-Executed").first()).toBeVisible();
    await expect(page.getByText(/Simulated CRM activity created and verified/)).toBeVisible();
  });

  await test.step("navigate on a mobile viewport", async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/dashboard");
    await page.getByTestId("button-menu").click();
    const mobileApprovalsLink = page.getByRole("link", { name: /^Approvals/ });
    await expect(mobileApprovalsLink).toBeVisible();
    await mobileApprovalsLink.click();
    await expect(page).toHaveURL(/\/approvals$/);
    await expect(page.getByRole("heading", { name: "Approvals" })).toBeVisible();
  });
  expect(errors).toEqual([]);
});

test("demo persona controls are role-aware and a workflow dry run creates no approval or activity", async ({ page, baseURL }) => {
  if (!baseURL) throw new Error("Playwright baseURL is required.");
  const origin = new URL(baseURL).origin;
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/workflows");
  const persona = page.getByTestId("select-demo-persona");
  await persona.selectOption("sales-rep");
  await expect(persona).toHaveValue("sales-rep");
  await expect(page.getByTestId("button-create-workflow")).toBeDisabled();
  await expect(page.getByTestId("button-edit-workflow-workflow-stalled-recovery")).toBeDisabled();
  await expect(page.getByTestId("button-toggle-workflow-workflow-stalled-recovery")).toBeDisabled();
  await expect(page.getByTestId("button-run-workflow-workflow-stalled-recovery")).toBeEnabled();
  await expect(page.getByTestId("button-test-workflow-workflow-stalled-recovery")).toBeEnabled();

  const beforeResponse = await page.request.get(`${origin}/api/revpilot/workspace`);
  expect(beforeResponse.ok()).toBeTruthy();
  const before = await beforeResponse.json() as {
    approvals: unknown[];
    opportunities: Array<{ id: string; activities: Array<{ simulated?: boolean }> }>;
  };
  await page.getByTestId("button-test-workflow-workflow-stalled-recovery").click();
  await expect(page.getByTestId("text-workflow-success")).toHaveText("Test completed. No approval or activity was created.");
  const afterResponse = await page.request.get(`${origin}/api/revpilot/workspace`);
  expect(afterResponse.ok()).toBeTruthy();
  const after = await afterResponse.json() as typeof before;
  expect(after.approvals.length).toBe(before.approvals.length);
  const previousActivities = before.opportunities.find(opportunity => opportunity.id === "opp-1")?.activities.filter(activity => activity.simulated).length;
  const currentActivities = after.opportunities.find(opportunity => opportunity.id === "opp-1")?.activities.filter(activity => activity.simulated).length;
  expect(currentActivities).toBe(previousActivities);

  await persona.selectOption("sales-manager");
  await expect(persona).toHaveValue("sales-manager");
  await page.getByTestId("input-workflow-name").fill("Browser demo permission check");
  await expect(page.getByTestId("button-create-workflow")).toBeEnabled();
  await expect(page.getByTestId("button-edit-workflow-workflow-stalled-recovery")).toBeEnabled();
  expect(errors).toEqual([]);
});

test("integration setup is clearly unconnected and restricted to the demo approver persona", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/integrations");
  const persona = page.getByTestId("select-demo-persona");
  await persona.selectOption("sales-rep");

  const baseUrl = page.getByTestId("input-mymark-base-url");
  const principal = page.getByTestId("input-mymark-service-principal");
  const save = page.getByTestId("button-save-mymark-setup");
  await expect(baseUrl).toBeDisabled();
  await expect(principal).toBeDisabled();
  await expect(save).toBeDisabled();
  await expect(page.getByTestId("status-mymark-connection")).toHaveText("Scaffolded");
  await expect(page.getByText(/MyMark remains unconnected/i)).toBeVisible();

  await persona.selectOption("sales-manager");
  await expect(baseUrl).toBeEnabled();
  await expect(principal).toBeEnabled();
  await principal.fill(`revpilot-e2e-${randomUUID()}`);
  await expect(save).toBeEnabled();
  await expect(page.getByText(/no network call or handshake is available/i)).toBeVisible();
  expect(errors).toEqual([]);
});
