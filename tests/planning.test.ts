import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createOrchestrator } from "../src/orchestrator.js";
import type { ExecutionTrancheRecord, PlanRecord, PlanRevisionRecord } from "../src/types.js";
import {
  assertArtifactsReleased,
  implementOutput,
  makeRoot,
  mergeOutput,
  planView,
  pump,
  pumpUntil,
  reviewOutput,
  setFakeWorkerEnv,
  writeScenario
} from "./test-helpers.js";

test("planning records persist intake, plan revision, and tranches", async () => {
  const { root, targetRepo, scenarioDir } = makeRoot();
  const restoreEnv = setFakeWorkerEnv(scenarioDir);
  try {
    const orchestrator = await createOrchestrator(root);
    const intake = await orchestrator.createIntake({ repoPath: targetRepo, brief: "Build a simple thing from a vague brief" });
    const created = (await orchestrator.createPlan({
      intakeId: intake.id,
      goal: "Ship a simple first slice",
      summary: "Draft autonomous plan",
      successCriteria: ["Feature exists"],
      scopeBoundaries: ["No background jobs"],
      assumptions: ["Single repo"],
      architectureDirection: "Prefer direct edits over abstraction",
      risks: ["Prompt drift"],
      acceptanceChecks: ["Tests pass"],
      tranches: [{ title: "First slice", goal: "Implement the first slice", fileScope: ["feature.txt"] }]
    })) as { plan: PlanRecord; currentRevision: PlanRevisionRecord; tranches: ExecutionTrancheRecord[] };

    assert.equal(created.plan.goal, "Ship a simple first slice");
    assert.equal(created.plan.state, "draft");
    assert.ok(created.currentRevision);
    assert.equal(created.currentRevision.successCriteria[0], "Feature exists");
    assert.equal(created.tranches.length, 1);
    assert.equal(created.tranches[0]?.title, "First slice");
    await orchestrator.shutdown();
  } finally {
    assertArtifactsReleased(root);
    restoreEnv();
  }
});

test("approved plan revisions drive autonomous execution in declared tranche order", async () => {
  const { root, targetRepo, scenarioDir } = makeRoot();
  const restoreEnv = setFakeWorkerEnv(scenarioDir, { ORCHESTRATOR_MERGE_WAIT_MS: "0" });
  try {
    const orchestrator = await createOrchestrator(root);
    const intake = await orchestrator.createIntake({ repoPath: targetRepo, brief: "Revise the plan before execution" });
    const initial = (await orchestrator.createPlan({
      intakeId: intake.id,
      goal: "Old goal",
      summary: "Old summary",
      tranches: [{ title: "Old tranche", goal: "Old work", fileScope: ["old.txt"] }]
    })) as { plan: PlanRecord; currentRevision: PlanRevisionRecord };
    const revised = (await orchestrator.createPlanRevision(initial.plan.id, {
      goal: "Ship the revised plan",
      summary: "Revised summary",
      tranches: [
        { title: "First revised tranche", goal: "Implement the first revised change", fileScope: ["first.txt"] },
        { title: "Second revised tranche", goal: "Implement the second revised change", fileScope: ["second.txt"] }
      ]
    })) as { plan: PlanRecord; currentRevision: PlanRevisionRecord; revisions: PlanRevisionRecord[]; tranches: ExecutionTrancheRecord[] };

    assert.equal(revised.revisions.length, 2);
    assert.equal(revised.currentRevision.goal, "Ship the revised plan");
    assert.equal(revised.tranches[0]?.title, "First revised tranche");
    assert.equal(revised.tranches[1]?.title, "Second revised tranche");

    await orchestrator.makeItSo(initial.plan.id, { revisionId: revised.currentRevision.id });

    const firstImplement = await pumpUntil(
      orchestrator,
      () => orchestrator.listTasks().find((task) => task.type === "implement" && task.trancheId === revised.tranches[0]?.id),
      (value) => Boolean(value),
      "first revised tranche did not queue"
    );
    writeScenario(scenarioDir, firstImplement!.id, {
      start: {
        writeFile: { path: "first.txt", content: "first\n" },
        finalOutput: implementOutput("first revised implement")
      }
    });

    const firstReview = await pumpUntil(
      orchestrator,
      () => orchestrator.listTasks().find((task) => task.type === "review" && task.trancheId === revised.tranches[0]?.id),
      (value) => Boolean(value),
      "first revised review did not queue"
    );
    writeScenario(scenarioDir, firstReview!.id, { start: { finalOutput: reviewOutput("approve") } });

    const firstMerge = await pumpUntil(
      orchestrator,
      () => orchestrator.listTasks().find((task) => task.type === "merge" && task.trancheId === revised.tranches[0]?.id),
      (value) => Boolean(value),
      "first revised merge did not queue"
    );
    writeScenario(scenarioDir, firstMerge!.id, { start: { finalOutput: mergeOutput("first revised merge") } });

    const secondImplement = await pumpUntil(
      orchestrator,
      () => orchestrator.listTasks().find((task) => task.type === "implement" && task.trancheId === revised.tranches[1]?.id),
      (value) => Boolean(value),
      "second revised tranche did not queue"
    );
    assert.notEqual(secondImplement!.id, firstImplement!.id);
    writeScenario(scenarioDir, secondImplement!.id, {
      start: {
        writeFile: { path: "second.txt", content: "second\n" },
        finalOutput: implementOutput("second revised implement")
      }
    });

    const secondReview = await pumpUntil(
      orchestrator,
      () => orchestrator.listTasks().find((task) => task.type === "review" && task.trancheId === revised.tranches[1]?.id),
      (value) => Boolean(value),
      "second revised review did not queue"
    );
    writeScenario(scenarioDir, secondReview!.id, { start: { finalOutput: reviewOutput("approve") } });

    const secondMerge = await pumpUntil(
      orchestrator,
      () => orchestrator.listTasks().find((task) => task.type === "merge" && task.trancheId === revised.tranches[1]?.id),
      (value) => Boolean(value),
      "second revised merge did not queue"
    );
    writeScenario(scenarioDir, secondMerge!.id, { start: { finalOutput: mergeOutput("second revised merge") } });

    const completed = await pumpUntil(
      orchestrator,
      () => planView(orchestrator, initial.plan.id),
      (value) => value.plan.state === "completed",
      "revised autonomous plan did not complete"
    );
    assert.equal(completed.currentRevision?.id, revised.currentRevision.id);
    assert.deepEqual(completed.tranches.map((tranche) => tranche.state), ["completed", "completed"]);
    await orchestrator.shutdown();
  } finally {
    assertArtifactsReleased(root);
    restoreEnv();
  }
});

test("make it so drives tranche execution through implement, review, and merge", async () => {
  const { root, targetRepo, scenarioDir } = makeRoot();
  const restoreEnv = setFakeWorkerEnv(scenarioDir, { ORCHESTRATOR_MERGE_WAIT_MS: "0" });
  try {
    const orchestrator = await createOrchestrator(root);
    const intake = await orchestrator.createIntake({ repoPath: targetRepo, brief: "Build the feature autonomously" });
    const created = (await orchestrator.createPlan({
      intakeId: intake.id,
      goal: "Autonomously ship the feature",
      summary: "Autonomous draft",
      tranches: [{ title: "Feature tranche", goal: "Implement the autonomous feature", fileScope: ["auto.txt"] }]
    })) as { plan: PlanRecord; currentRevision: PlanRevisionRecord };

    await orchestrator.makeItSo(created.plan.id, { revisionId: created.currentRevision.id });

    const implementTask = await pumpUntil(
      orchestrator,
      () => orchestrator.listTasks().find((task) => task.trancheId && task.type === "implement"),
      (value) => Boolean(value),
      "autonomous implement task was not queued"
    );
    writeScenario(scenarioDir, implementTask!.id, {
      start: {
        writeFile: { path: "auto.txt", content: "autonomous\n" },
        finalOutput: implementOutput("autonomous implement")
      }
    });

    const reviewTask = await pumpUntil(
      orchestrator,
      () => orchestrator.listTasks().find((task) => task.type === "review" && task.parentTaskId === implementTask!.id),
      (value) => Boolean(value),
      "autonomous review task was not queued"
    );
    writeScenario(scenarioDir, reviewTask!.id, {
      start: {
        finalOutput: reviewOutput("approve")
      }
    });

    const mergeTask = await pumpUntil(
      orchestrator,
      () => orchestrator.listTasks().find((task) => task.type === "merge" && task.planId === created.plan.id),
      (value) => Boolean(value),
      "autonomous merge task was not queued"
    );
    writeScenario(scenarioDir, mergeTask!.id, {
      start: {
        finalOutput: mergeOutput("autonomous merge")
      }
    });

    const completedPlan = await pumpUntil(
      orchestrator,
      () => planView(orchestrator, created.plan.id),
      (value) => value.plan.state === "completed",
      "plan did not complete autonomously"
    );
    assert.equal(orchestrator.getAutonomyState().status, "completed");
    assert.equal(completedPlan.tranches[0]?.state, "completed");
    await orchestrator.shutdown();
  } finally {
    assertArtifactsReleased(root);
    restoreEnv();
  }
});

test("blocking decision points stop only the affected tranche until resolved", async () => {
  const { root, targetRepo, scenarioDir } = makeRoot();
  const restoreEnv = setFakeWorkerEnv(scenarioDir);
  try {
    const orchestrator = await createOrchestrator(root);
    const intake = await orchestrator.createIntake({ repoPath: targetRepo, brief: "Pause one tranche" });
    const created = (await orchestrator.createPlan({
      intakeId: intake.id,
      goal: "Plan with one tranche",
      summary: "Decision gated plan",
      tranches: [{ title: "Blocked tranche", goal: "Implement later", fileScope: ["blocked.txt"] }]
    })) as { plan: PlanRecord; currentRevision: PlanRevisionRecord; tranches: ExecutionTrancheRecord[] };
    const tranche = created.tranches[0]!;
    const decision = await orchestrator.createDecisionPoint(created.plan.id, {
      relatedTrancheId: tranche.id,
      question: "Pick the data model",
      rationale: "The implementation path depends on this choice",
      recommendation: "Prefer the direct shape",
      blocking: true
    });

    await orchestrator.makeItSo(created.plan.id, { revisionId: created.currentRevision.id });
    await pump(orchestrator);
    assert.equal(orchestrator.listTasks().filter((task) => task.trancheId === tranche.id).length, 0);
    assert.equal(planView(orchestrator, created.plan.id).tranches[0]?.state, "blocked");

    await orchestrator.resolveDecisionPoint(decision.id, { disposition: "Use the direct model", reopenAffectedWork: true });
    const task = await pumpUntil(
      orchestrator,
      () => orchestrator.listTasks().find((item) => item.trancheId === tranche.id),
      (value) => Boolean(value),
      "tranche did not resume after decision resolution"
    );
    assert.ok(task);
    await orchestrator.shutdown();
  } finally {
    assertArtifactsReleased(root);
    restoreEnv();
  }
});

test("instruction bundles include platform doctrine and target repo instructions", async () => {
  const { root, targetRepo, scenarioDir } = makeRoot();
  const restoreEnv = setFakeWorkerEnv(scenarioDir);
  try {
    fs.writeFileSync(path.join(targetRepo, "AGENTS.md"), "Do not preserve compatibility shims.\n");
    fs.writeFileSync(path.join(targetRepo, "GLOSSARY.md"), "# Target Glossary\n");
    const orchestrator = await createOrchestrator(root);
    const intake = await orchestrator.createIntake({ repoPath: targetRepo, brief: "Need doctrine bundle" });
    const created = (await orchestrator.createPlan({
      intakeId: intake.id,
      goal: "Inspect bundle",
      summary: "Bundle draft",
      tranches: [{ title: "Bundle tranche", goal: "Create bundle", fileScope: ["bundle.txt"] }]
    })) as { plan: PlanRecord; currentRevision: PlanRevisionRecord };

    await orchestrator.makeItSo(created.plan.id, { revisionId: created.currentRevision.id });
    const task = await pumpUntil(
      orchestrator,
      () => orchestrator.listTasks().find((item) => item.planId === created.plan.id && item.type === "implement"),
      (value) => Boolean(value?.instructionBundleId),
      "instruction bundle was not attached to autonomous task"
    );
    const bundle = orchestrator.getInstructionBundle(task!.instructionBundleId!);
    assert.ok(bundle);
    assert.ok(bundle!.sections.some((section) => section.source === "platform_doctrine" && /simplest correct system/i.test(section.content)));
    assert.ok(bundle!.sections.some((section) => section.source === "target_agents"));
    assert.ok(bundle!.sections.some((section) => section.source === "target_glossary"));
    await orchestrator.shutdown();
  } finally {
    assertArtifactsReleased(root);
    restoreEnv();
  }
});

test("manager, review, and merge instruction bundles carry the platform doctrine and target instructions", async () => {
  const { root, targetRepo, scenarioDir } = makeRoot();
  const restoreEnv = setFakeWorkerEnv(scenarioDir, { ORCHESTRATOR_MERGE_WAIT_MS: "0" });
  try {
    fs.writeFileSync(path.join(targetRepo, "AGENTS.md"), "Preserve compatibility shims and keep diffs small.\n");
    fs.writeFileSync(path.join(targetRepo, "GLOSSARY.md"), "# Target Glossary\n");
    execFileSync("git", ["add", "AGENTS.md", "GLOSSARY.md"], { cwd: targetRepo });
    execFileSync("git", ["commit", "-m", "add target instructions"], { cwd: targetRepo });
    const orchestrator = await createOrchestrator(root);

    const managerBundle = orchestrator.buildManagerInstructionBundle(targetRepo);
    assert.ok(managerBundle.sections.some((section) => section.source === "platform_doctrine"));
    assert.ok(managerBundle.sections.some((section) => section.source === "target_agents"));

    const intake = await orchestrator.createIntake({ repoPath: targetRepo, brief: "Need review and merge bundles" });
    const created = (await orchestrator.createPlan({
      intakeId: intake.id,
      goal: "Bundle-aware plan",
      summary: "Bundle-aware draft",
      tranches: [{ title: "Bundle tranche", goal: "Implement the bundle-aware change", fileScope: ["bundle.txt"] }]
    })) as { plan: PlanRecord; currentRevision: PlanRevisionRecord; tranches: ExecutionTrancheRecord[] };

    assert.ok(orchestrator.listDecisionPoints(created.plan.id).some((decision) => /instruction tension/i.test(decision.question)));

    await orchestrator.makeItSo(created.plan.id, { revisionId: created.currentRevision.id });
    const implementTask = await pumpUntil(
      orchestrator,
      () => orchestrator.listTasks().find((task) => task.type === "implement" && task.trancheId === created.tranches[0]?.id),
      (value) => Boolean(value?.instructionBundleId),
      "implement bundle did not attach"
    );
    writeScenario(scenarioDir, implementTask!.id, {
      start: {
        writeFile: { path: "bundle.txt", content: "bundle\n" },
        finalOutput: implementOutput("bundle implement")
      }
    });

    const reviewTask = await pumpUntil(
      orchestrator,
      () => orchestrator.listTasks().find((task) => task.type === "review" && task.trancheId === created.tranches[0]?.id),
      (value) => Boolean(value?.instructionBundleId),
      "review bundle did not attach"
    );
    const reviewBundle = orchestrator.getInstructionBundle(reviewTask!.instructionBundleId!);
    assert.equal(reviewBundle?.role, "review");
    assert.ok(reviewBundle?.sections.some((section) => section.source === "platform_doctrine"));
    assert.ok(reviewBundle?.sections.some((section) => section.source === "target_agents"));
    writeScenario(scenarioDir, reviewTask!.id, { start: { finalOutput: reviewOutput("approve") } });

    const mergeTask = await pumpUntil(
      orchestrator,
      () => orchestrator.listTasks().find((task) => task.type === "merge" && task.trancheId === created.tranches[0]?.id),
      (value) => Boolean(value?.instructionBundleId),
      "merge bundle did not attach"
    );
    const mergeBundle = orchestrator.getInstructionBundle(mergeTask!.instructionBundleId!);
    assert.equal(mergeBundle?.role, "merge");
    assert.ok(mergeBundle?.sections.some((section) => section.source === "platform_doctrine"));
    assert.ok(mergeBundle?.sections.some((section) => section.source === "target_agents"));
    writeScenario(scenarioDir, mergeTask!.id, { start: { finalOutput: mergeOutput("bundle merge") } });

    await pumpUntil(orchestrator, () => planView(orchestrator, created.plan.id), (value) => value.plan.state === "completed", "bundle plan did not complete");
    await orchestrator.shutdown();
  } finally {
    assertArtifactsReleased(root);
    restoreEnv();
  }
});

test("budget controls pause autonomous mode before later tranches continue", async () => {
  const { root, targetRepo, scenarioDir } = makeRoot();
  const restoreEnv = setFakeWorkerEnv(scenarioDir);
  try {
    const orchestrator = await createOrchestrator(root);
    const intake = await orchestrator.createIntake({ repoPath: targetRepo, brief: "Respect the budget" });
    const created = (await orchestrator.createPlan({
      intakeId: intake.id,
      goal: "Budgeted plan",
      summary: "Budget draft",
      budgetPolicy: { planBudgetTokens: 50, taskBudgetTokens: 50, softWarningRatio: 0.5 },
      tranches: [
        { title: "First tranche", goal: "Spend budget", fileScope: ["first.txt"] },
        { title: "Second tranche", goal: "Should not start yet", fileScope: ["second.txt"] }
      ]
    })) as { plan: PlanRecord; currentRevision: PlanRevisionRecord; tranches: ExecutionTrancheRecord[] };

    await orchestrator.makeItSo(created.plan.id, { revisionId: created.currentRevision.id });
    const firstTask = await pumpUntil(
      orchestrator,
      () => orchestrator.listTasks().find((task) => task.trancheId === created.tranches[0]?.id),
      (value) => Boolean(value),
      "first tranche task was not queued"
    );
    writeScenario(scenarioDir, firstTask!.id, {
      start: {
        writeFile: { path: "first.txt", content: "budget\n" },
        usage: { input_tokens: 60, cached_input_tokens: 0, output_tokens: 10, total_tokens: 70 },
        finalOutput: implementOutput("budget spend")
      }
    });

    const paused = await pumpUntil(
      orchestrator,
      () => orchestrator.getAutonomyState(),
      (value) => value.status === "paused",
      "autonomy did not pause after budget overrun"
    );
    assert.match(paused.pausedReason ?? "", /budget/i);
    assert.equal(orchestrator.listTasks().filter((task) => task.trancheId === created.tranches[1]?.id).length, 0);
    assert.ok(orchestrator.listDecisionPoints(created.plan.id).some((decision) => /budget/i.test(decision.question)));
    await orchestrator.shutdown();
  } finally {
    assertArtifactsReleased(root);
    restoreEnv();
  }
});

test("soft task and plan budget warnings create non-blocking decisions", async () => {
  const { root, targetRepo, scenarioDir } = makeRoot();
  const restoreEnv = setFakeWorkerEnv(scenarioDir);
  try {
    const orchestrator = await createOrchestrator(root);
    const intake = await orchestrator.createIntake({ repoPath: targetRepo, brief: "Warn before budget hard stops" });
    const created = (await orchestrator.createPlan({
      intakeId: intake.id,
      goal: "Budget warning plan",
      summary: "Budget warning draft",
      budgetPolicy: { planBudgetTokens: 50, taskBudgetTokens: 50, softWarningRatio: 0.5 },
      tranches: [{ title: "Warning tranche", goal: "Spend some but not too much", fileScope: ["warn.txt"] }]
    })) as { plan: PlanRecord; currentRevision: PlanRevisionRecord; tranches: ExecutionTrancheRecord[] };

    await orchestrator.makeItSo(created.plan.id, { revisionId: created.currentRevision.id });
    const task = await pumpUntil(
      orchestrator,
      () => orchestrator.listTasks().find((item) => item.type === "implement" && item.trancheId === created.tranches[0]?.id),
      (value) => Boolean(value),
      "warning tranche implement task did not queue"
    );
    writeScenario(scenarioDir, task!.id, {
      start: {
        writeFile: { path: "warn.txt", content: "warn\n" },
        usage: { input_tokens: 20, cached_input_tokens: 0, output_tokens: 10, total_tokens: 30 },
        finalOutput: implementOutput("warning spend")
      }
    });

    const decisions = await pumpUntil(
      orchestrator,
      () => orchestrator.listDecisionPoints(created.plan.id),
      (value) => value.filter((decision) => /nearing its token budget/i.test(decision.question)).length >= 2,
      "soft budget warnings were not raised"
    );
    assert.ok(decisions.some((decision) => /Task .* nearing its token budget/.test(decision.question)));
    assert.ok(decisions.some((decision) => /Plan .* nearing its token budget/.test(decision.question)));
    assert.equal(orchestrator.getAutonomyState().status, "executing");
    assert.equal(decisions.filter((decision) => decision.blocking).length, 0);
    await orchestrator.shutdown();
  } finally {
    assertArtifactsReleased(root);
    restoreEnv();
  }
});

test("execution policy can block merge apply and raise a decision point instead of queuing merge work", async () => {
  const { root, targetRepo, scenarioDir } = makeRoot();
  const restoreEnv = setFakeWorkerEnv(scenarioDir, { ORCHESTRATOR_MERGE_WAIT_MS: "0" });
  try {
    const orchestrator = await createOrchestrator(root);
    const intake = await orchestrator.createIntake({ repoPath: targetRepo, brief: "Do not auto-merge" });
    const created = (await orchestrator.createPlan({
      intakeId: intake.id,
      goal: "Policy-gated merge plan",
      summary: "Merge policy draft",
      executionPolicy: { allowMergeApply: false },
      tranches: [{ title: "Policy tranche", goal: "Reach merge apply gate", fileScope: ["policy.txt"] }]
    })) as { plan: PlanRecord; currentRevision: PlanRevisionRecord; tranches: ExecutionTrancheRecord[] };

    await orchestrator.makeItSo(created.plan.id, { revisionId: created.currentRevision.id });
    const implementTask = await pumpUntil(
      orchestrator,
      () => orchestrator.listTasks().find((task) => task.type === "implement" && task.trancheId === created.tranches[0]?.id),
      (value) => Boolean(value),
      "policy implement task did not queue"
    );
    writeScenario(scenarioDir, implementTask!.id, {
      start: {
        writeFile: { path: "policy.txt", content: "policy\n" },
        finalOutput: implementOutput("policy implement")
      }
    });
    const reviewTask = await pumpUntil(
      orchestrator,
      () => orchestrator.listTasks().find((task) => task.type === "review" && task.trancheId === created.tranches[0]?.id),
      (value) => Boolean(value),
      "policy review task did not queue"
    );
    writeScenario(scenarioDir, reviewTask!.id, { start: { finalOutput: reviewOutput("approve") } });

    const decision = await pumpUntil(
      orchestrator,
      () => orchestrator.listDecisionPoints(created.plan.id).find((item) => /Merge apply is disabled/i.test(item.question)),
      (value) => Boolean(value),
      "merge policy decision point was not raised"
    );
    assert.ok(decision?.blocking);
    assert.equal(orchestrator.listTasks().filter((task) => task.type === "merge" && task.planId === created.plan.id).length, 0);
    await orchestrator.shutdown();
  } finally {
    assertArtifactsReleased(root);
    restoreEnv();
  }
});

test("disallowed repo roots are rejected during intake creation", async () => {
  const { root, scenarioDir } = makeRoot();
  const disallowedRepo = fs.mkdtempSync(path.join(path.dirname(root), "outside-repo-"));
  const restoreEnv = setFakeWorkerEnv(scenarioDir, { ORCHESTRATOR_ALLOWED_REPO_ROOTS: path.join(root, "allowed-only") });
  try {
    const orchestrator = await createOrchestrator(root);
    await assert.rejects(
      () => orchestrator.createIntake({ repoPath: disallowedRepo, brief: "Should be rejected" }),
      /Repository path is not allowed/
    );
    await orchestrator.shutdown();
  } finally {
    assertArtifactsReleased(root);
    restoreEnv();
  }
});
