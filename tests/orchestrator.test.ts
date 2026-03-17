import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createOrchestrator } from "../src/orchestrator.js";
import {
  assertArtifactsReleased,
  implementOutput,
  initGitRepo,
  makeRoot,
  mergeOutput,
  pump,
  pumpUntil,
  reviewOutput,
  setFakeWorkerEnv,
  wait,
  writeScenario
} from "./test-helpers.js";
import type { DecisionPointRecord, ExecutionTrancheRecord, PlanRecord, PlanRevisionRecord } from "../src/types.js";

function planView(orchestrator: Awaited<ReturnType<typeof createOrchestrator>>, planId: string): {
  plan: PlanRecord;
  currentRevision: PlanRevisionRecord | null;
  tranches: ExecutionTrancheRecord[];
  decisionPoints: DecisionPointRecord[];
} {
  return orchestrator.getPlan(planId) as {
    plan: PlanRecord;
    currentRevision: PlanRevisionRecord | null;
    tranches: ExecutionTrancheRecord[];
    decisionPoints: DecisionPointRecord[];
  };
}

test("implement task runs in a session, records tokens, and creates a proposal ref handoff", async () => {
  const { root, targetRepo, scenarioDir } = makeRoot();
  const restoreEnv = setFakeWorkerEnv(scenarioDir);
  try {
    const orchestrator = await createOrchestrator(root);
    const task = await orchestrator.createTask({
      type: "implement",
      repoPath: targetRepo,
      goal: "Add feature"
    });
    writeScenario(scenarioDir, task.id, {
      start: {
        writeFile: { path: "feature.txt", content: "new feature\n" },
        usage: { input_tokens: 1200, cached_input_tokens: 300, output_tokens: 80, total_tokens: 1280 },
        finalOutput: implementOutput()
      }
    });

    const finished = await pumpUntil(orchestrator, () => orchestrator.getTask(task.id), (value) => value?.state === "succeeded", "implement task did not finish");
    assert.ok(finished);
    assert.ok(finished.sessionId);
    assert.ok(finished.taskRef);
    assert.ok(finished.headCommit);
    assert.equal(finished.totalTokens, 1280);
    assert.equal(finished.inputTokens, 1200);
    const proposal = orchestrator.getProposal(finished.proposalId!);
    assert.ok(proposal);
    assert.equal(proposal!.repoPath, targetRepo);
    assert.equal(proposal!.taskRef, finished.taskRef);
    await orchestrator.shutdown();
  } finally {
    assertArtifactsReleased(root);
    restoreEnv();
  }
});

test("full happy path runs implement, review, approval, and merge end to end", async () => {
  const { root, targetRepo, scenarioDir } = makeRoot();
  const restoreEnv = setFakeWorkerEnv(scenarioDir, { ORCHESTRATOR_MERGE_WAIT_MS: "0" });
  try {
    const orchestrator = await createOrchestrator(root);
    const implementTask = await orchestrator.createTask({
      type: "implement",
      repoPath: targetRepo,
      goal: "Deliver change"
    });
    writeScenario(scenarioDir, implementTask.id, {
      start: {
        writeFile: { path: "feature.txt", content: "happy path\n" },
        finalOutput: implementOutput("implemented happy path")
      }
    });

    const implemented = await pumpUntil(
      orchestrator,
      () => orchestrator.getTask(implementTask.id),
      (value) => value?.state === "succeeded",
      "implement task did not finish"
    );
    const proposalId = implemented!.proposalId!;
    const reviewTask = await orchestrator.createTask({
      type: "review",
      repoPath: targetRepo,
      goal: "Review proposal",
      proposalId
    });
    writeScenario(scenarioDir, reviewTask.id, {
      start: {
        finalOutput: reviewOutput("approve")
      }
    });

    const reviewed = await pumpUntil(orchestrator, () => orchestrator.getTask(reviewTask.id), (value) => value?.state === "succeeded", "review task did not finish");
    assert.ok(reviewed);
    await orchestrator.approveProposal(proposalId, true);

    const mergeTask = await pumpUntil(
      orchestrator,
      () => orchestrator.listTasks().find((item) => item.type === "merge"),
      (value) => Boolean(value),
      "merge task was not queued"
    );
    writeScenario(scenarioDir, mergeTask!.id, {
      start: {
        finalOutput: mergeOutput("merge succeeded")
      }
    });

    const merged = await pumpUntil(
      orchestrator,
      () => orchestrator.getTask(mergeTask!.id),
      (value) => value?.state === "succeeded",
      "merge task did not finish"
    );
    assert.ok(merged);
    const proposal = orchestrator.getProposal(proposalId);
    assert.equal(proposal?.state, "applied");
    const batch = orchestrator.listMergeBatches()[0];
    assert.equal(batch?.state, "applied");
    await orchestrator.shutdown();
  } finally {
    assertArtifactsReleased(root);
    restoreEnv();
  }
});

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

test("autonomy survives restart while paused on a blocking decision point", async () => {
  const { root, targetRepo, scenarioDir } = makeRoot();
  const restoreEnv = setFakeWorkerEnv(scenarioDir);
  try {
    let orchestrator = await createOrchestrator(root);
    const intake = await orchestrator.createIntake({ repoPath: targetRepo, brief: "Pause and recover" });
    const created = (await orchestrator.createPlan({
      intakeId: intake.id,
      goal: "Pauseable plan",
      summary: "Pauseable summary",
      tranches: [{ title: "Blocked tranche", goal: "Blocked work", fileScope: ["blocked.txt"] }]
    })) as { plan: PlanRecord; currentRevision: PlanRevisionRecord; tranches: ExecutionTrancheRecord[] };
    const decision = await orchestrator.createDecisionPoint(created.plan.id, {
      relatedTrancheId: created.tranches[0]!.id,
      question: "Need a manager choice",
      rationale: "Cannot proceed until the design is chosen",
      recommendation: "Pick the direct path",
      blocking: true
    });
    await orchestrator.makeItSo(created.plan.id, { revisionId: created.currentRevision.id });
    await pumpUntil(orchestrator, () => orchestrator.getAutonomyState(), (value) => value.status === "paused", "autonomy did not pause");
    await orchestrator.shutdown();

    orchestrator = await createOrchestrator(root);
    assert.equal(orchestrator.getAutonomyState().status, "paused");
    assert.equal((orchestrator.getPlan(created.plan.id) as { plan: PlanRecord }).plan.state, "paused");
    await orchestrator.resolveDecisionPoint(decision.id, { disposition: "Use the direct path", reopenAffectedWork: true });
    const resumedTask = await pumpUntil(
      orchestrator,
      () => orchestrator.listTasks().find((task) => task.trancheId === created.tranches[0]!.id),
      (value) => Boolean(value),
      "paused tranche did not resume after restart"
    );
    assert.ok(resumedTask);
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

test("merge waiting state survives restart and can continue to apply", async () => {
  const { root, targetRepo, scenarioDir } = makeRoot();
  const restoreEnv = setFakeWorkerEnv(scenarioDir, { ORCHESTRATOR_MERGE_WAIT_MS: "60000" });
  try {
    let orchestrator = await createOrchestrator(root);
    const intake = await orchestrator.createIntake({ repoPath: targetRepo, brief: "Keep merge waiting across restart" });
    const created = (await orchestrator.createPlan({
      intakeId: intake.id,
      goal: "Merge waiting plan",
      summary: "Waiting merge",
      tranches: [{ title: "Single tranche", goal: "Create one approved proposal", fileScope: ["merge.txt"] }]
    })) as { plan: PlanRecord; currentRevision: PlanRevisionRecord; tranches: ExecutionTrancheRecord[] };

    await orchestrator.makeItSo(created.plan.id, { revisionId: created.currentRevision.id });
    const implementTask = await pumpUntil(
      orchestrator,
      () => orchestrator.listTasks().find((task) => task.type === "implement" && task.trancheId === created.tranches[0]?.id),
      (value) => Boolean(value),
      "merge waiting implement task did not queue"
    );
    writeScenario(scenarioDir, implementTask!.id, {
      start: {
        writeFile: { path: "merge.txt", content: "waiting\n" },
        finalOutput: implementOutput("merge waiting implement")
      }
    });
    const reviewTask = await pumpUntil(
      orchestrator,
      () => orchestrator.listTasks().find((task) => task.type === "review" && task.trancheId === created.tranches[0]?.id),
      (value) => Boolean(value),
      "merge waiting review task did not queue"
    );
    writeScenario(scenarioDir, reviewTask!.id, { start: { finalOutput: reviewOutput("approve") } });

    const waitingBatch = await pumpUntil(
      orchestrator,
      () => orchestrator.listMergeBatches()[0],
      (value) => value?.state === "waiting",
      "merge batch did not remain waiting"
    );
    assert.equal(orchestrator.listTasks().filter((task) => task.type === "merge").length, 0);
    await orchestrator.shutdown();

    orchestrator = await createOrchestrator(root);
    const persistedBatch = orchestrator.getMergeBatch(waitingBatch!.id);
    assert.equal(persistedBatch?.state, "waiting");
    await orchestrator.forceMergeNow(waitingBatch!.id);
    const mergeTask = await pumpUntil(
      orchestrator,
      () => orchestrator.listTasks().find((task) => task.type === "merge" && task.trancheId === created.tranches[0]?.id),
      (value) => Boolean(value),
      "merge task did not queue after restart"
    );
    writeScenario(scenarioDir, mergeTask!.id, { start: { finalOutput: mergeOutput("merge waiting resumed") } });
    const plan = await pumpUntil(
      orchestrator,
      () => planView(orchestrator, created.plan.id),
      (value) => value.plan.state === "completed",
      "plan did not complete after merge waiting restart"
    );
    assert.equal(plan.tranches[0]?.state, "completed");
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

    assert.ok(
      orchestrator
        .listDecisionPoints(created.plan.id)
        .some((decision) => /instruction tension/i.test(decision.question))
    );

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

test("live formal objections pause the task immediately and can be resolved back into resume flow", async () => {
  const { root, targetRepo, scenarioDir } = makeRoot();
  const restoreEnv = setFakeWorkerEnv(scenarioDir);
  try {
    const orchestrator = await createOrchestrator(root);
    const task = await orchestrator.createTask({
      type: "implement",
      repoPath: targetRepo,
      goal: "Do the wrong thing"
    });
    writeScenario(scenarioDir, task.id, {
      start: {
        events: [
          {
            type: "formal_objection",
            payload: {
              summary: "This is bloated",
              rationale: "The requested path adds needless complexity",
              why_current_direction_is_wrong: "It duplicates behavior",
              proposed_alternative: "Keep the existing single-path implementation",
              affected_scope: ["src"],
              related_refs: []
            }
          }
        ],
        holdOpenMs: 1000
      },
      resume: {
        writeFile: { path: "fixed.txt", content: "resumed\n" },
        finalOutput: implementOutput("implemented after objection")
      }
    });

    const paused = await pumpUntil(orchestrator, () => orchestrator.getTask(task.id), (value) => value?.state === "waiting", "formal objection did not pause task");
    assert.ok(paused);
    assert.equal(paused.objectionState, "formal_objection");
    const objection = orchestrator.listObjections()[0];
    assert.ok(objection);
    await orchestrator.resolveObjection(objection!.id, { managerDisposition: "Proceed with the simpler path", reopenTask: true });

    const finished = await pumpUntil(orchestrator, () => orchestrator.getTask(task.id), (value) => value?.state === "succeeded", "task did not resume after objection");
    assert.ok(finished);
    await orchestrator.shutdown();
  } finally {
    assertArtifactsReleased(root);
    restoreEnv();
  }
});

test("disallowed repo roots are rejected during intake creation", async () => {
  const { root, scenarioDir } = makeRoot();
  const disallowedRepo = fs.mkdtempSync(path.join(path.dirname(root), "outside-repo-"));
  initGitRepo(disallowedRepo);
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

test("review tasks inherit the proposal repository", async () => {
  const { root, targetRepo, scenarioDir } = makeRoot();
  const restoreEnv = setFakeWorkerEnv(scenarioDir);
  try {
    const orchestrator = await createOrchestrator(root);
    const implementTask = await orchestrator.createTask({
      type: "implement",
      repoPath: targetRepo,
      goal: "Create reviewable change"
    });
    writeScenario(scenarioDir, implementTask.id, {
      start: {
        writeFile: { path: "review.txt", content: "review me\n" },
        finalOutput: implementOutput()
      }
    });

    const finished = await pumpUntil(
      orchestrator,
      () => orchestrator.getTask(implementTask.id),
      (value) => value?.state === "succeeded",
      "implement task did not finish"
    );
    const reviewTask = await orchestrator.createTask({
      type: "review",
      repoPath: root,
      goal: "Review proposal",
      proposalId: finished!.proposalId!
    });
    assert.equal(reviewTask.repoPath, targetRepo);
    await orchestrator.shutdown();
  } finally {
    assertArtifactsReleased(root);
    restoreEnv();
  }
});

test("restart recovery schedules session resume and completes the task", async () => {
  const { root, targetRepo, scenarioDir } = makeRoot();
  const restoreEnv = setFakeWorkerEnv(scenarioDir);
  try {
    let orchestrator = await createOrchestrator(root);
    const task = await orchestrator.createTask({
      type: "implement",
      repoPath: targetRepo,
      goal: "Survive restart"
    });
    writeScenario(scenarioDir, task.id, {
      start: {
        holdOpenMs: 5000
      },
      resume: {
        writeFile: { path: "resumed.txt", content: "resumed\n" },
        finalOutput: implementOutput("implemented after resume")
      }
    });

    const running = await pumpUntil(
      orchestrator,
      () => orchestrator.getTask(task.id),
      (value) => Boolean(value?.sessionId && value.state === "running"),
      "session did not start"
    );
    process.kill(running!.workerPid!, "SIGTERM");
    await wait(100);
    await orchestrator.shutdown();

    orchestrator = await createOrchestrator(root);
    const recovered = orchestrator.getTask(task.id);
    assert.ok(recovered);
    assert.equal(recovered!.state, "queued");
    assert.equal(recovered!.sessionMode, "resume");
    assert.equal(recovered!.recoveryStatus, "resumed");

    const finished = await pumpUntil(orchestrator, () => orchestrator.getTask(task.id), (value) => value?.state === "succeeded", "resumed task did not finish");
    assert.ok(finished?.headCommit);
    await orchestrator.shutdown();
  } finally {
    assertArtifactsReleased(root);
    restoreEnv();
  }
});

test("bootstrap fallback is scheduled when a running task has worktree state but no session id", async () => {
  const { root, targetRepo, scenarioDir } = makeRoot();
  const restoreEnv = setFakeWorkerEnv(scenarioDir);
  try {
    let orchestrator = await createOrchestrator(root);
    const task = await orchestrator.createTask({
      type: "implement",
      repoPath: targetRepo,
      goal: "Recover from missing session id"
    });
    writeScenario(scenarioDir, task.id, {
      start: {
        holdOpenMs: 5000
      },
      bootstrap: {
        writeFile: { path: "bootstrapped.txt", content: "bootstrapped\n" },
        finalOutput: implementOutput("implemented after bootstrap")
      }
    });

    const running = await pumpUntil(orchestrator, () => orchestrator.getTask(task.id), (value) => value?.state === "running", "task did not start");
    const mutable = orchestrator.getTask(task.id)!;
    mutable.sessionId = null;
    mutable.updatedAt = new Date().toISOString();
    orchestrator.db.updateTask(mutable);
    process.kill(running!.workerPid!, "SIGTERM");
    await wait(100);
    await orchestrator.shutdown();

    orchestrator = await createOrchestrator(root);
    const recovered = orchestrator.getTask(task.id);
    assert.ok(recovered);
    assert.equal(recovered!.state, "queued");
    assert.equal(recovered!.sessionMode, "bootstrap");
    assert.equal(recovered!.recoveryStatus, "bootstrapped");
    const finished = await pumpUntil(orchestrator, () => orchestrator.getTask(task.id), (value) => value?.state === "succeeded", "bootstrapped task did not finish");
    assert.ok(finished);
    await orchestrator.shutdown();
  } finally {
    assertArtifactsReleased(root);
    restoreEnv();
  }
});

test("merge batching groups overlapping approved proposals by count trigger", async () => {
  const { root, targetRepo, scenarioDir } = makeRoot();
  const restoreEnv = setFakeWorkerEnv(scenarioDir, { ORCHESTRATOR_MERGE_WAIT_MS: "100000" });
  try {
    fs.writeFileSync(path.join(targetRepo, "shared.txt"), "alpha\nbeta\ngamma\n");
    execFileSync("git", ["add", "shared.txt"], { cwd: targetRepo });
    execFileSync("git", ["commit", "-m", "add shared file"], { cwd: targetRepo });
    const orchestrator = await createOrchestrator(root);
    for (const [index, content] of ["task-one\nbeta\ngamma\n", "alpha\nbeta\ntask-two\n"].entries()) {
      const task = await orchestrator.createTask({
        type: "implement",
        repoPath: targetRepo,
        goal: `Change ${index + 1}`
      });
      writeScenario(scenarioDir, task.id, {
        start: {
          writeFile: { path: "shared.txt", content },
          finalOutput: implementOutput(`implemented ${index + 1}`)
        }
      });
      const finished = await pumpUntil(orchestrator, () => orchestrator.getTask(task.id), (value) => value?.state === "succeeded", "implement task did not finish");
      await orchestrator.approveProposal(finished!.proposalId!);
    }

    await pump(orchestrator);
    const batch = orchestrator.listMergeBatches()[0];
    assert.ok(batch);
    assert.equal(batch.proposalIds.length, 2);
    const mergeTask = await pumpUntil(
      orchestrator,
      () => orchestrator.listTasks().find((item) => item.type === "merge"),
      (value) => Boolean(value),
      "merge task was not queued for grouped proposals"
    );
    assert.ok(mergeTask);
    await orchestrator.shutdown();
  } finally {
    assertArtifactsReleased(root);
    restoreEnv();
  }
});

test("merge batching queues a single approved proposal by timeout trigger", async () => {
  const { root, targetRepo, scenarioDir } = makeRoot();
  const restoreEnv = setFakeWorkerEnv(scenarioDir, { ORCHESTRATOR_MERGE_WAIT_MS: "0" });
  try {
    const orchestrator = await createOrchestrator(root);
    const task = await orchestrator.createTask({
      type: "implement",
      repoPath: targetRepo,
      goal: "Single proposal timeout"
    });
    writeScenario(scenarioDir, task.id, {
      start: {
        writeFile: { path: "timeout.txt", content: "timeout\n" },
        finalOutput: implementOutput()
      }
    });
    const finished = await pumpUntil(orchestrator, () => orchestrator.getTask(task.id), (value) => value?.state === "succeeded", "implement task did not finish");
    await orchestrator.approveProposal(finished!.proposalId!);

    const mergeTask = await pumpUntil(
      orchestrator,
      () => orchestrator.listTasks().find((item) => item.type === "merge"),
      (value) => Boolean(value),
      "merge task was not queued by timeout"
    );
    assert.ok(mergeTask);
    await orchestrator.shutdown();
  } finally {
    assertArtifactsReleased(root);
    restoreEnv();
  }
});

test("canon refresh events update the task worldview", async () => {
  const { root, targetRepo, scenarioDir } = makeRoot();
  const restoreEnv = setFakeWorkerEnv(scenarioDir);
  try {
    const orchestrator = await createOrchestrator(root);
    const task = await orchestrator.createTask({
      type: "implement",
      repoPath: targetRepo,
      goal: "Observe canon refresh"
    });
    writeScenario(scenarioDir, task.id, {
      start: {
        events: [
          {
            type: "checkpoint",
            payload: { canon_versions: { "MISSION.md": "aaaa" }, stage: "task_start" }
          },
          {
            type: "canon_refresh",
            payload: { canon_versions: { "MISSION.md": "bbbb" }, reason: "updated plan" }
          }
        ],
        writeFile: { path: "canon.txt", content: "canon\n" },
        finalOutput: implementOutput()
      }
    });

    const finished = await pumpUntil(orchestrator, () => orchestrator.getTask(task.id), (value) => value?.state === "succeeded", "task did not finish");
    assert.equal(finished?.canonVersionsSeen["MISSION.md"], "bbbb");
    const events = orchestrator.getTaskEvents(task.id);
    assert.ok(events.some((event) => event.kind === "checkpoint"));
    assert.ok(events.some((event) => event.kind === "canon_refresh"));
    await orchestrator.shutdown();
  } finally {
    assertArtifactsReleased(root);
    restoreEnv();
  }
});

test("dirty main worktree blocks merge apply and marks the batch conflicted", async () => {
  const { root, targetRepo, scenarioDir } = makeRoot();
  const restoreEnv = setFakeWorkerEnv(scenarioDir, { ORCHESTRATOR_MERGE_WAIT_MS: "0" });
  try {
    const orchestrator = await createOrchestrator(root);
    const task = await orchestrator.createTask({
      type: "implement",
      repoPath: targetRepo,
      goal: "Create merge candidate"
    });
    writeScenario(scenarioDir, task.id, {
      start: {
        writeFile: { path: "merge.txt", content: "candidate\n" },
        finalOutput: implementOutput()
      }
    });

    const finished = await pumpUntil(orchestrator, () => orchestrator.getTask(task.id), (value) => value?.state === "succeeded", "implement task did not finish");
    await orchestrator.approveProposal(finished!.proposalId!, true);
    fs.writeFileSync(path.join(targetRepo, "DIRTY.txt"), "dirty\n");

    const mergeTask = await pumpUntil(
      orchestrator,
      () => orchestrator.listTasks().find((item) => item.type === "merge"),
      (value) => Boolean(value),
      "merge task was not queued"
    );
    const failedMerge = await pumpUntil(
      orchestrator,
      () => orchestrator.getTask(mergeTask!.id),
      (value) => value?.state === "failed",
      "merge task did not fail on dirty main worktree"
    );
    assert.ok(failedMerge);
    const batch = orchestrator.listMergeBatches()[0];
    assert.equal(batch?.state, "conflicted");
    assert.equal(orchestrator.listRepoLocks().length, 0);
    await orchestrator.shutdown();
  } finally {
    restoreEnv();
  }
});
