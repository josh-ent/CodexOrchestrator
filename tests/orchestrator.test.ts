import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createOrchestrator } from "../src/orchestrator.js";
import {
  assertArtifactsReleased,
  implementOutput,
  makeRoot,
  mergeOutput,
  pump,
  pumpUntil,
  reviewOutput,
  setFakeWorkerEnv,
  wait,
  writeScenario
} from "./test-helpers.js";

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
