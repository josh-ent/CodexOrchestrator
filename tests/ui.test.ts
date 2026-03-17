import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import {
  assertArtifactsReleased,
  implementOutput,
  makeRoot,
  pump,
  pumpUntil,
  reviewOutput,
  setFakeWorkerEnv,
  startServerHarness,
  writeScenario
} from "./test-helpers.js";
import type { ExecutionTrancheRecord, PlanRecord, PlanRevisionRecord } from "../src/types.js";

type UiHarness = {
  browser: Browser;
  context: BrowserContext;
  page: Page;
};

async function openUi(root: string, baseUrl: string): Promise<UiHarness> {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  await context.tracing.start({ screenshots: true, snapshots: true });
  const page = await context.newPage();
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  return { browser, context, page };
}

async function closeUi(root: string, harness: UiHarness, error: unknown): Promise<void> {
  const artifactDir = path.join(root, ".orchestrator", "playwright");
  fs.mkdirSync(artifactDir, { recursive: true });
  if (error) {
    await harness.page.screenshot({ path: path.join(artifactDir, `failure-${Date.now()}.png`), fullPage: true });
    await harness.context.tracing.stop({ path: path.join(artifactDir, `trace-${Date.now()}.zip`) });
  } else {
    await harness.context.tracing.stop();
  }
  await harness.context.close();
  await harness.browser.close();
}

function planView(details: Record<string, unknown>): {
  plan: PlanRecord;
  currentRevision: PlanRevisionRecord | null;
  tranches: ExecutionTrancheRecord[];
} {
  return details as {
    plan: PlanRecord;
    currentRevision: PlanRevisionRecord | null;
    tranches: ExecutionTrancheRecord[];
  };
}

test("control room renders planning state and inspectable instruction bundles", async () => {
  const { root, targetRepo, scenarioDir } = makeRoot();
  const restoreEnv = setFakeWorkerEnv(scenarioDir);
  let harness: UiHarness | null = null;
  try {
    fs.writeFileSync(path.join(targetRepo, "AGENTS.md"), "Do not preserve compatibility shims.\n");
    fs.writeFileSync(path.join(targetRepo, "GLOSSARY.md"), "# Target Glossary\n");
    const { orchestrator, server, baseUrl } = await startServerHarness(root);
    const intake = await orchestrator.createIntake({ repoPath: targetRepo, brief: "Render the control room" });
    const created = (await orchestrator.createPlan({
      intakeId: intake.id,
      goal: "Render bundle-aware control room",
      summary: "UI plan",
      tranches: [{ title: "Bundle tranche", goal: "Attach a bundle", fileScope: ["ui.txt"] }]
    })) as Record<string, unknown>;
    const details = planView(created);
    await orchestrator.makeItSo(details.plan.id, { revisionId: details.currentRevision!.id });
    const task = await pumpUntil(
      orchestrator,
      () => orchestrator.listTasks().find((item) => item.trancheId === details.tranches[0]?.id),
      (value) => Boolean(value?.instructionBundleId),
      "UI bundle task did not appear"
    );

    harness = await openUi(root, baseUrl);
    const html = await harness.page.content();
    assert.match(html, /Codex Orchestrator Control Room/);
    assert.match(html, /Render the control room/);
    assert.match(html, new RegExp(details.plan.goal));
    assert.match(html, new RegExp(task!.instructionBundleId!));
    assert.match(html, /Platform Doctrine \[platform_doctrine\]/);
    assert.match(html, /simplest correct system/i);

    await closeUi(root, harness, null);
    harness = null;
    await server.stop();
    await orchestrator.shutdown();
  } catch (error) {
    if (harness) {
      await closeUi(root, harness, error);
    }
    throw error;
  } finally {
    assertArtifactsReleased(root);
    restoreEnv();
  }
});

test("control room can make it so and pause or resume autonomous mode", async () => {
  const { root, targetRepo, scenarioDir } = makeRoot();
  const restoreEnv = setFakeWorkerEnv(scenarioDir);
  let harness: UiHarness | null = null;
  try {
    const { orchestrator, server, baseUrl } = await startServerHarness(root);
    const intake = await orchestrator.createIntake({ repoPath: targetRepo, brief: "Drive autonomy from the UI" });
    const created = (await orchestrator.createPlan({
      intakeId: intake.id,
      goal: "UI autonomy plan",
      summary: "UI autonomy summary",
      tranches: [{ title: "UI tranche", goal: "UI tranche goal", fileScope: ["ui-autonomy.txt"] }]
    })) as Record<string, unknown>;
    const details = planView(created);

    harness = await openUi(root, baseUrl);
    await harness.page.getByRole("button", { name: "Make It So" }).click();
    await harness.page.getByText("autonomous/executing").waitFor();

    await pump(orchestrator);
    await harness.page.reload({ waitUntil: "networkidle" });
    await harness.page.getByRole("button", { name: "Pause Autonomous Mode" }).click();
    await harness.page.getByText("autonomous/paused").waitFor();
    assert.equal(orchestrator.getAutonomyState().status, "paused");

    await harness.page.getByRole("button", { name: "Resume Autonomous Mode" }).click();
    await harness.page.getByText("autonomous/executing").waitFor();
    assert.equal(orchestrator.getAutonomyState().status, "executing");

    await closeUi(root, harness, null);
    harness = null;
    await server.stop();
    await orchestrator.shutdown();
  } catch (error) {
    if (harness) {
      await closeUi(root, harness, error);
    }
    throw error;
  } finally {
    assertArtifactsReleased(root);
    restoreEnv();
  }
});

test("control room can resolve blocking decision points", async () => {
  const { root, targetRepo, scenarioDir } = makeRoot();
  const restoreEnv = setFakeWorkerEnv(scenarioDir);
  let harness: UiHarness | null = null;
  try {
    const { orchestrator, server, baseUrl } = await startServerHarness(root);
    const intake = await orchestrator.createIntake({ repoPath: targetRepo, brief: "Resolve UI decisions and objections" });
    const created = (await orchestrator.createPlan({
      intakeId: intake.id,
      goal: "UI resolution plan",
      summary: "UI resolution summary",
      tranches: [{ title: "Blocked UI tranche", goal: "Blocked UI work", fileScope: ["blocked-ui.txt"] }]
    })) as Record<string, unknown>;
    const details = planView(created);
    const decision = await orchestrator.createDecisionPoint(details.plan.id, {
      relatedTrancheId: details.tranches[0]!.id,
      question: "Choose the direct design",
      rationale: "The work should not proceed without a manager decision",
      recommendation: "Use the direct design",
      blocking: true
    });
    await orchestrator.makeItSo(details.plan.id, { revisionId: details.currentRevision!.id });
    await pumpUntil(orchestrator, () => orchestrator.getAutonomyState(), (value) => value.status === "paused", "UI decision did not pause autonomy");

    harness = await openUi(root, baseUrl);
    await harness.page.getByText(decision.question).waitFor();
    await harness.page.locator(`form[action="/api/decision-points/${decision.id}/resolve-decision"] button`).click();
    await pumpUntil(
      orchestrator,
      () => orchestrator.listTasks().find((task) => task.trancheId === details.tranches[0]!.id),
      (value) => Boolean(value),
      "UI decision resolution did not reopen the tranche"
    );
    await harness.page.reload({ waitUntil: "networkidle" });
    await harness.page.getByText("autonomous/executing").waitFor();

    await closeUi(root, harness, null);
    harness = null;
    await server.stop();
    await orchestrator.shutdown();
  } catch (error) {
    if (harness) {
      await closeUi(root, harness, error);
    }
    throw error;
  } finally {
    assertArtifactsReleased(root);
    restoreEnv();
  }
});

test("control room can resolve objections", async () => {
  const { root, targetRepo, scenarioDir } = makeRoot();
  const restoreEnv = setFakeWorkerEnv(scenarioDir);
  let harness: UiHarness | null = null;
  try {
    const { orchestrator, server, baseUrl } = await startServerHarness(root);
    const objectionTask = await orchestrator.createTask({
      type: "implement",
      repoPath: targetRepo,
      goal: "Raise a formal objection from the UI"
    });
    writeScenario(scenarioDir, objectionTask.id, {
      start: {
        events: [
          {
            type: "formal_objection",
            payload: {
              summary: "This is bloated",
              rationale: "The requested path adds needless complexity",
              why_current_direction_is_wrong: "It duplicates behavior",
              proposed_alternative: "Keep the existing direct implementation",
              affected_scope: ["src"],
              related_refs: []
            }
          }
        ],
        holdOpenMs: 1000
      },
      resume: {
        finalOutput: implementOutput("resumed after objection")
      }
    });
    const objection = await pumpUntil(orchestrator, () => orchestrator.listObjections()[0], (value) => Boolean(value), "UI objection did not appear");

    harness = await openUi(root, baseUrl);
    await harness.page.getByText("This is bloated").waitFor();
    await harness.page.locator(`form[action="/api/objections/${objection!.id}/resolve"] button`).click();
    await pumpUntil(
      orchestrator,
      () => orchestrator.getTask(objectionTask.id),
      (value) => value?.state === "queued" || value?.state === "running",
      "UI objection resolution did not reopen the task"
    );
    await harness.page.reload({ waitUntil: "networkidle" });
    await harness.page.getByText(/resolved/i).waitFor();

    await closeUi(root, harness, null);
    harness = null;
    await server.stop();
    await orchestrator.shutdown();
  } catch (error) {
    if (harness) {
      await closeUi(root, harness, error);
    }
    throw error;
  } finally {
    assertArtifactsReleased(root);
    restoreEnv();
  }
});

test("control room shows budget hard-stop state and paused reason", async () => {
  const { root, targetRepo, scenarioDir } = makeRoot();
  const restoreEnv = setFakeWorkerEnv(scenarioDir);
  let harness: UiHarness | null = null;
  try {
    const { orchestrator, server, baseUrl } = await startServerHarness(root);
    const intake = await orchestrator.createIntake({ repoPath: targetRepo, brief: "Show budget stop in the UI" });
    const created = (await orchestrator.createPlan({
      intakeId: intake.id,
      goal: "Budget stop plan",
      summary: "Budget stop summary",
      budgetPolicy: { planBudgetTokens: 50, taskBudgetTokens: 50, softWarningRatio: 0.5 },
      tranches: [{ title: "Budget tranche", goal: "Spend too much", fileScope: ["budget-ui.txt"] }]
    })) as Record<string, unknown>;
    const details = planView(created);
    await orchestrator.makeItSo(details.plan.id, { revisionId: details.currentRevision!.id });
    const task = await pumpUntil(
      orchestrator,
      () => orchestrator.listTasks().find((item) => item.trancheId === details.tranches[0]?.id),
      (value) => Boolean(value),
      "budget UI task did not queue"
    );
    writeScenario(scenarioDir, task!.id, {
      start: {
        writeFile: { path: "budget-ui.txt", content: "budget\n" },
        usage: { input_tokens: 60, cached_input_tokens: 0, output_tokens: 10, total_tokens: 70 },
        finalOutput: implementOutput("budget stop")
      }
    });
    await pumpUntil(orchestrator, () => orchestrator.getAutonomyState(), (value) => value.status === "paused", "budget UI autonomy did not pause");

    harness = await openUi(root, baseUrl);
    await harness.page.getByText("autonomous/paused").waitFor();
    await harness.page.getByText(/Task budget exceeded|Plan budget exceeded/).waitFor();
    await harness.page.getByText(/exceeded its token budget/i).waitFor();

    await closeUi(root, harness, null);
    harness = null;
    await server.stop();
    await orchestrator.shutdown();
  } catch (error) {
    if (harness) {
      await closeUi(root, harness, error);
    }
    throw error;
  } finally {
    assertArtifactsReleased(root);
    restoreEnv();
  }
});
