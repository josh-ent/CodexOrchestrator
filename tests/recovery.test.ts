import test from "node:test";
import assert from "node:assert/strict";
import process from "node:process";
import { createOrchestrator } from "../src/orchestrator.js";
import type { ExecutionTrancheRecord, PlanRecord, PlanRevisionRecord } from "../src/types.js";
import {
  assertArtifactsReleased,
  implementOutput,
  makeRoot,
  mergeOutput,
  planView,
  pumpUntil,
  reviewOutput,
  setFakeWorkerEnv,
  wait,
  writeScenario
} from "./test-helpers.js";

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
